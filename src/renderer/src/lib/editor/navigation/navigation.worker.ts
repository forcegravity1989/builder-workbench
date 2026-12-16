import { queries, type NavigationRequest } from './navigation-queries'
import { enableTreeReuse } from './tree-sitter-runtime'

enableTreeReuse()
globalThis.onmessage = async ({ data }: MessageEvent<NavigationRequest>) => {
  const { id, name, args } = data
  try {
    // oxlint-disable-next-line anti-slop/no-reflect-apply -- The worker client pairs each query name with the corresponding argument tuple.
    const result: unknown = await Reflect.apply(queries[name], undefined, args)
    globalThis.postMessage({ id, result })
  } catch {
    globalThis.postMessage({ id, failed: true })
  }
}
