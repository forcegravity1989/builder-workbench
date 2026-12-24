import { NativeChatDiffView } from '@/components/native-chat/tools/diffs/NativeChatDiffView'
import { diffFromText } from '../../../../shared/native-chat/tools/native-chat-diff'
import type { ModelConnectionDiff } from '../../../../shared/workbench/agent-model-connection'

export function ModelConnectionDiffView({
  diffs
}: {
  diffs: ModelConnectionDiff[]
}): React.JSX.Element {
  const files = diffs.filter((diff) => !diff.private)
  return (
    <>
      {files.length === 0 && <p className="text-sm text-muted-foreground">没有配置变更</p>}
      {files.map(({ path, text }) => (
        <section key={path} className="amc-stack">
          <h4 className="amc-literal">{path}</h4>
          <div
            className="amc-native-diff amc-preview-diff scrollbar-sleek"
            tabIndex={0}
            role="region"
            aria-label="原生配置差异"
            data-connection-diff-path={path}
          >
            <NativeChatDiffView
              lines={(
                diffFromText(text.replace(/^Index:[^\n]*\r?\n=+\r?\n/u, ''), 2000) ?? []
              ).filter(({ kind, text }) => kind !== 'meta' || !/^(?:--- |\+\+\+ )/u.test(text))}
            />
          </div>
        </section>
      ))}
    </>
  )
}
