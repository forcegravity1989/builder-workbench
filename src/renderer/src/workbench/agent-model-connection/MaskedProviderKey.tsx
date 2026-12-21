import type { ProviderKeyHint } from '../../../../shared/workbench/provider-key-mask'

export function MaskedProviderKey({ hint }: { hint: ProviderKeyHint }): React.JSX.Element {
  const { prefix, head, tail, hiddenCount } = hint
  return (
    <bdi
      dir="ltr"
      role="img"
      aria-label={`脱敏密钥 ${prefix}${head}，已隐藏 ${hiddenCount} 个字符${tail ? `，末尾 ${tail}` : ''}`}
      className="amc-key-mask"
    >
      <span className="amc-key-prefix">
        {prefix}
        {head}
      </span>
      <span
        className="amc-key-mosaic"
        data-hidden-count={hiddenCount}
        style={{ inlineSize: `${hiddenCount}ch` }}
        aria-hidden="true"
      />
      <span className="amc-key-tail">{tail}</span>
    </bdi>
  )
}
