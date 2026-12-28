import { queries, type NavigationRequest, type QueryName } from './navigation-queries'
import { enableTreeReuse } from './tree-sitter-runtime'

const handlers: { [Name in QueryName]: (...args: NavigationRequest<Name>['args']) => unknown } =
  queries

function invokeQuery<Name extends QueryName>({ name, args }: NavigationRequest<Name>): unknown {
  const handler = handlers[name]
  return handler(...args)
}

enableTreeReuse()
globalThis.onmessage = async ({ data }: MessageEvent<NavigationRequest>) => {
  const { id } = data
  try {
    const result = await invokeQuery(data)
    globalThis.postMessage({ id, result })
  } catch {
    globalThis.postMessage({ id, failed: true })
  }
}
