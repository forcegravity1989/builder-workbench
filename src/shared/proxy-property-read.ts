// Preserve accessor receivers and nested proxy traps. Unlike Reflect.get's dynamic
// overload, every caller must narrow the returned value before using it.
export const readThroughReceiver: <Target extends object>(
  target: Target,
  key: PropertyKey,
  receiver: unknown
) => unknown = Reflect.get
