import type { ZodType } from 'zod'
import { defineMethod, type RpcTypedMethod } from '../runtime/rpc/core'
import { withSpan } from '../observability/tracer'
import { isAbortError, recordWorkbenchFailure } from './workbench-trace-details'

type EnvelopeFailure = { error: { code?: unknown; message?: unknown } }

function asEnvelopeFailure(result: unknown): EnvelopeFailure | null {
  if (typeof result !== 'object' || result === null) {
    return null
  }
  const candidate = result as { ok?: unknown; error?: unknown }
  if (candidate.ok !== false || typeof candidate.error !== 'object' || candidate.error === null) {
    return null
  }
  return candidate as EnvelopeFailure
}

/** Trace domain failures that are returned to the caller as values. */
export function defineWorkbenchMethod<
  TName extends string,
  TSchema extends ZodType | null,
  TResult
>(
  spec: Omit<RpcTypedMethod<TName, TSchema, TResult>, 'share'>,
  failureCode?: (result: NoInfer<Awaited<TResult>>) => string | undefined
): RpcTypedMethod<TName, TSchema, Promise<Awaited<TResult>>> {
  const method = defineMethod({ ...spec, share: 'not-shared' })
  return {
    ...method,
    handler: (params, ctx) =>
      withSpan<Awaited<TResult>>(
        method.name,
        (span) => {
          const onError = (error: unknown): never => {
            if (isAbortError(error)) {
              span.interrupt('workbench-rpc-cancelled')
            }
            throw error
          }
          try {
            return Promise.resolve(method.handler(params, ctx)).then<Awaited<TResult>>((result) => {
              const failure = asEnvelopeFailure(result)
              if (failure) {
                const { code, message } = failure.error
                recordWorkbenchFailure(
                  span,
                  typeof code === 'string' ? code : 'workbench-error',
                  typeof message === 'string' ? message : undefined
                )
              } else {
                const code = failureCode?.(result)
                if (code !== undefined) {
                  recordWorkbenchFailure(span, code)
                }
              }
              return result
            }, onError)
          } catch (error) {
            return onError(error)
          }
        },
        { kind: 'server' }
      )
  }
}
