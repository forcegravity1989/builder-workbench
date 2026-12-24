import { AgentIcon } from '@/components/agent/icons/AgentIcon'
import ccSwitch from '../../../../shared/agent-icons/cc-switch.svg?url'
import magpie from '../../../../shared/agent-icons/magpie.svg?url'
import type { ProviderImportSource } from '../../../../shared/workbench/provider-import'

export function ProviderImportSourceIcon({ source }: { source: ProviderImportSource }) {
  if (source === 'cc-switch' || source === 'magpie') {
    return (
      <img
        src={source === 'cc-switch' ? ccSwitch : magpie}
        width={14}
        height={14}
        alt=""
        aria-hidden
      />
    )
  }
  return <AgentIcon agent={source} size={14} />
}
