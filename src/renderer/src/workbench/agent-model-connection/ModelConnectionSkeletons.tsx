export function ProviderListSkeleton(): React.JSX.Element {
  return (
    <div role="status" aria-label="正在读取本机模型提供商" aria-busy="true">
      {[0, 1].map((row) => (
        <div
          key={row}
          aria-hidden="true"
          className="amc-provider-row border-b border-border last:border-b-0"
        >
          <div className="amc-provider-identity">
            <span className="amc-skeleton size-6" />
            <div className="grid flex-1 gap-2">
              <span className="amc-skeleton h-3.5 w-32 max-w-full" />
              <span className="amc-skeleton h-2.5 w-48 max-w-full" />
            </div>
          </div>
          <span className="amc-skeleton size-4" />
        </div>
      ))}
    </div>
  )
}

export function ModelConnectionSkeleton(): React.JSX.Element {
  return (
    <div role="status" aria-label="正在读取模型接入" aria-busy="true">
      <div aria-hidden="true" className="grid gap-3">
        <span className="amc-skeleton h-2.5 w-48 max-w-full" />
        {[0, 1].map((field) => (
          <div key={field} className="grid gap-1.5">
            <span className="amc-skeleton h-2.5 w-14" />
            <span className="amc-skeleton h-8 w-full" />
          </div>
        ))}
      </div>
    </div>
  )
}
