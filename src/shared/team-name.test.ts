import { describe, expect, it } from 'vitest'
import {
  parseTeamGroupId,
  parseTeamSpacePage
} from '../main/workbench/team-collaboration/onebox-group-space-client'
import {
  backfillStoredTeamBindingName,
  decodeTeamNameEntities,
  formatTeamDisplayName,
  isPlaceholderTeamName,
  normalizeTeamName,
  parseRecentConversationGroupNames,
  readStoredTeamBindings,
  TEAM_BINDINGS_STORAGE_KEY,
  TEAM_GROUP_STORAGE_KEY,
  TEAM_NAME_STORAGE_KEY,
  TEAM_SPACE_STORAGE_KEY
} from './team-name'

function memoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial))
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value)
    }
  }
}

describe('team-name', () => {
  it('treats empty, raw group id, and fallback labels as placeholder names', () => {
    const groupId = '938583054774198541'
    expect(isPlaceholderTeamName('', groupId)).toBe(true)
    expect(isPlaceholderTeamName('   ', groupId)).toBe(true)
    expect(isPlaceholderTeamName(null, groupId)).toBe(true)
    expect(isPlaceholderTeamName(undefined, groupId)).toBe(true)
    expect(isPlaceholderTeamName(groupId, groupId)).toBe(true)
    expect(isPlaceholderTeamName(`群 ${groupId}`, groupId)).toBe(true)
    expect(isPlaceholderTeamName(`群${groupId}`, groupId)).toBe(true)
    expect(isPlaceholderTeamName('神盾局（大模型应用优化组）', groupId)).toBe(false)
    expect(isPlaceholderTeamName('保密项目：复读鸡', groupId)).toBe(false)
  })

  it('normalizes real names and formats consistent display labels', () => {
    const groupId = '938583054774198541'
    expect(normalizeTeamName('  神盾局（大模型应用优化组）  ', groupId)).toBe(
      '神盾局（大模型应用优化组）'
    )
    expect(normalizeTeamName(`群 ${groupId}`, groupId)).toBe('')
    expect(formatTeamDisplayName({ groupId, name: '' })).toBe(`群 ${groupId}`)
    expect(formatTeamDisplayName({ groupId, name: `群 ${groupId}` })).toBe(`群 ${groupId}`)
    expect(formatTeamDisplayName({ groupId, name: '神盾局（大模型应用优化组）' })).toBe(
      '神盾局（大模型应用优化组）'
    )
  })

  it('parses recent WeLink conversation group names and skips placeholders', () => {
    const stdout = `warning: cached token
${JSON.stringify({
  app_service_id: '1',
  conversation_info: [
    {
      group_id: '938583054774198541',
      group_name: '神盾局（大模型应用优化组）',
      recent_conversation_type: 'CHAT_TYPE_GROUP_MSG'
    },
    {
      group_id: 123456789012,
      group_name: '  MonicaPMC成员群  '
    },
    {
      group_id: '111222333',
      group_name: '群 111222333'
    },
    {
      group_id: '',
      group_name: 'ignored'
    }
  ]
})}`
    const parsed = parseRecentConversationGroupNames(stdout)
    expect(parsed.get('938583054774198541')).toBe('神盾局（大模型应用优化组）')
    expect(parsed.get('123456789012')).toBe('MonicaPMC成员群')
    expect(parsed.has('111222333')).toBe(false)
    expect(parseRecentConversationGroupNames('not json')).toEqual(new Map())
  })

  it('backfills missing or placeholder team names for both legacy primary and additional bindings', () => {
    const storage = memoryStorage({
      [TEAM_GROUP_STORAGE_KEY]: '938583054774198541',
      [TEAM_SPACE_STORAGE_KEY]: '10001',
      [TEAM_NAME_STORAGE_KEY]: '群 938583054774198541',
      [TEAM_BINDINGS_STORAGE_KEY]: JSON.stringify([
        { groupId: '20002', spaceId: '30003' },
        { groupId: '40004', spaceId: '50005', name: '保密项目：复读鸡' }
      ])
    })

    expect(readStoredTeamBindings(storage)).toEqual([
      { groupId: '938583054774198541', spaceId: '10001', name: '' },
      { groupId: '20002', spaceId: '30003', name: '' },
      { groupId: '40004', spaceId: '50005', name: '保密项目：复读鸡' }
    ])

    // Placeholder backfill is ignored.
    expect(
      backfillStoredTeamBindingName(storage, '938583054774198541', '10001', '群 938583054774198541')
    ).toBe(false)

    // Real name backfills both legacy primary and additional bindings and persists.
    expect(
      backfillStoredTeamBindingName(
        storage,
        '938583054774198541',
        '10001',
        '神盾局（大模型应用优化组）'
      )
    ).toBe(true)
    expect(backfillStoredTeamBindingName(storage, '20002', '30003', '研发二组')).toBe(true)
    expect(backfillStoredTeamBindingName(storage, '20002', '30003', '研发二组')).toBe(false)

    expect(readStoredTeamBindings(storage)).toEqual([
      { groupId: '938583054774198541', spaceId: '10001', name: '神盾局（大模型应用优化组）' },
      { groupId: '20002', spaceId: '30003', name: '研发二组' },
      { groupId: '40004', spaceId: '50005', name: '保密项目：复读鸡' }
    ])
  })

  it('extracts optional group name from OneBox openGetTeamInfo payload', () => {
    const parsed = parseTeamGroupId(
      JSON.stringify({
        data: {
          name: '神盾局（大模型应用优化组）',
          extendedAttributes: [{ name: 'customId', value: '938583054774198541' }]
        }
      })
    )
    expect(parsed).toEqual({
      kind: 'group',
      groupId: '938583054774198541',
      name: '神盾局（大模型应用优化组）'
    })
  })

  it('decodes HTML entities in team names across OneBox payloads, recent conversations, and legacy cached bindings', () => {
    expect(decodeTeamNameEntities('示例协作组（Alpha&amp;Beta）')).toBe('示例协作组（Alpha&Beta）')
    expect(
      decodeTeamNameEntities('&lt;R&amp;D&gt; &quot;Core&quot; &#39;A&#x27;&#x2f;B&#47;C&nbsp;组')
    ).toBe('<R&D> "Core" \'A\'/B/C 组')
    // Single-pass decoding must not double-unescape `&amp;lt;` into `<`.
    expect(decodeTeamNameEntities('A&amp;lt;B')).toBe('A&lt;B')

    const large = '9786543012345678912'
    expect(
      parseTeamSpacePage(`{"data":{"content":[{"id":${large},"name":"A"}]}}`)?.options[0]?.spaceId
    ).toBe(large)
    const binding = (id: string) =>
      parseTeamGroupId(`{"data":{"extendedAttributes":[{"name":"customId","value":${id}}]}}`)
    expect(binding(large)).toEqual({ kind: 'group', groupId: large })
    expect(binding('1.01e24')).toEqual({ kind: 'no-group' })
    const page = parseTeamSpacePage(
      JSON.stringify({
        data: {
          content: [
            {
              id: '5001',
              name: '协同示例小队（Alpha&amp;Beta）',
              curNumbers: 8,
              ownedByUserName: 'Alice &amp; Co'
            }
          ]
        }
      })
    )
    expect(page?.options).toEqual([
      {
        spaceId: '5001',
        name: '协同示例小队（Alpha&Beta）',
        memberCount: 8,
        ownerName: 'Alice & Co'
      }
    ])

    const info = parseTeamGroupId(
      JSON.stringify({
        data: {
          name: '协同示例小队（Alpha&amp;Beta）',
          extendedAttributes: [{ name: 'customId', value: '6001' }]
        }
      })
    )
    expect(info).toEqual({
      kind: 'group',
      groupId: '6001',
      name: '协同示例小队（Alpha&Beta）'
    })

    const recent = parseRecentConversationGroupNames(
      JSON.stringify({
        conversation_info: [{ group_id: '6001', group_name: '协同示例小队（Alpha&amp;Beta）' }]
      })
    )
    expect(recent.get('6001')).toBe('协同示例小队（Alpha&Beta）')

    const legacyStorage = memoryStorage({
      [TEAM_GROUP_STORAGE_KEY]: '6001',
      [TEAM_SPACE_STORAGE_KEY]: '5001',
      [TEAM_NAME_STORAGE_KEY]: '协同示例小队（Alpha&amp;Beta）',
      [TEAM_BINDINGS_STORAGE_KEY]: JSON.stringify([
        { groupId: '6002', spaceId: '5002', name: '云网&#x2f;研发&amp;测试组' }
      ])
    })
    expect(readStoredTeamBindings(legacyStorage)).toEqual([
      { groupId: '6001', spaceId: '5001', name: '协同示例小队（Alpha&Beta）' },
      { groupId: '6002', spaceId: '5002', name: '云网/研发&测试组' }
    ])
  })
})
