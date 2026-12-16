'use strict'

window.amcPreview = (() => {
  const claudeFields = ['HAIKU', 'SONNET', 'OPUS', 'FABLE'].map((name) => ({
    id: name.toLowerCase(),
    label: `${name} 模型映射`,
    path: `env.ANTHROPIC_DEFAULT_${name}_MODEL`
  }))
  const openCodeFields = [{ id: 'small', label: '小模型', path: 'small_model' }]

  function fields(agentId) {
    return agentId === 'claude'
      ? claudeFields
      : agentId === 'oc1' || agentId === 'oc2'
        ? openCodeFields
        : []
  }

  function original(agentId) {
    if (agentId === 'claude') {
      return {
        model: 'claude-original',
        env: {
          ANTHROPIC_BASE_URL: 'https://original.example.test',
          ANTHROPIC_AUTH_TOKEN: '<用户原有凭据，已隐藏>',
          ANTHROPIC_DEFAULT_HAIKU_MODEL: 'claude-original-haiku',
          ANTHROPIC_DEFAULT_SONNET_MODEL: 'claude-original-sonnet',
          ANTHROPIC_DEFAULT_OPUS_MODEL: 'claude-original-opus',
          ANTHROPIC_DEFAULT_FABLE_MODEL: 'claude-original-fable'
        },
        permissions: { allow: ['Read'] }
      }
    }
    if (agentId === 'dsh') {
      return {
        'agent-default-model': { provider: 'original', model: 'original-coder' },
        'llm-pi-ai': { providers: { original: { baseURL: 'https://original.example.test/v1' } } }
      }
    }
    return {
      model: 'original/standard',
      small_model: 'original/small',
      instructions: ['AGENTS.md']
    }
  }

  function setField(document, field, value) {
    const parts = field.split('.')
    let current = document
    for (const name of parts.slice(0, -1)) {
      if (current[name] === undefined && value === undefined) {
        return
      }
      current = current[name] ??= {}
    }
    if (value === undefined) {
      delete current[parts.at(-1)]
    } else {
      current[parts.at(-1)] = value
    }
  }

  function getField(document, field) {
    return field.split('.').reduce((value, name) => value?.[name], document)
  }

  function apply(before, agentId, provider, choice, mappings, restore = before) {
    const after = structuredClone(before)
    const nativeId = `monica-${provider.id}`
    if (agentId === 'claude') {
      after.model = choice.model
      after.env = {
        ...after.env,
        ANTHROPIC_BASE_URL: choice.url,
        ...(provider.keyVersion
          ? { ANTHROPIC_API_KEY: `<Monica 凭据版本 ${provider.keyVersion}，已隐藏>` }
          : {})
      }
    } else if (agentId === 'dsh') {
      after['agent-default-model'] = { provider: nativeId, model: choice.model }
      after['llm-pi-ai'].providers[nativeId] = {
        baseURL: choice.url,
        ...(provider.keyVersion ? { apiKeyEnv: '<Monica 私有凭据引用>' } : {}),
        models: [choice.model]
      }
    } else {
      after.model = `${nativeId}/${choice.model}`
      after.provider ??= {}
      after.provider[nativeId] = {
        name: 'Monica',
        npm: '@ai-sdk/openai-compatible',
        options: {
          baseURL: choice.url,
          ...(provider.keyVersion ? { apiKey: '<Monica 私有凭据文件引用>' } : {})
        },
        models: {}
      }
      const ids = new Set([
        choice.model,
        ...Object.values(mappings).filter((value) => value && value !== '$default')
      ])
      ids.forEach((id) => {
        after.provider[nativeId].models[id] = { name: id }
      })
    }
    for (const field of fields(agentId)) {
      const value = mappings[field.id]
      if (!value) {
        setField(after, field.path, getField(restore, field.path))
        continue
      }
      const model = value === '$default' ? choice.model : value
      setField(after, field.path, agentId === 'claude' ? model : `${nativeId}/${model}`)
    }
    return after
  }

  function restoreConnection(before, originalDocument, agentId, connection) {
    const after = structuredClone(before)
    const paths =
      agentId === 'claude'
        ? [
            'model',
            'env.ANTHROPIC_BASE_URL',
            ...(connection.keyVersion ? ['env.ANTHROPIC_API_KEY'] : [])
          ]
        : agentId === 'dsh'
          ? ['agent-default-model']
          : ['model']
    for (const field of fields(agentId)) {
      if (connection.mappings?.[field.id]) {
        paths.push(field.path)
      }
    }
    paths.forEach((field) => setField(after, field, getField(originalDocument, field)))
    if (agentId === 'oc1' || agentId === 'oc2') {
      const id = `monica-${connection.providerId}`
      if (originalDocument.provider?.[id]) {
        after.provider[id] = structuredClone(originalDocument.provider[id])
      } else {
        delete after.provider?.[id]
        if (after.provider && !Object.keys(after.provider).length && !originalDocument.provider) {
          delete after.provider
        }
      }
    } else if (agentId === 'dsh') {
      delete after['llm-pi-ai'].providers[`monica-${connection.providerId}`]
    }
    return after
  }

  function diff(before, after) {
    const left = JSON.stringify(before, null, 2).split('\n')
    const right = JSON.stringify(after, null, 2).split('\n')
    const lengths = Array.from({ length: left.length + 1 }, () => new Uint32Array(right.length + 1))
    for (let i = left.length - 1; i >= 0; i--) {
      for (let j = right.length - 1; j >= 0; j--) {
        lengths[i][j] =
          left[i] === right[j]
            ? lengths[i + 1][j + 1] + 1
            : Math.max(lengths[i + 1][j], lengths[i][j + 1])
      }
    }
    const rows = []
    let i = 0
    let j = 0
    while (i < left.length || j < right.length) {
      if (i < left.length && j < right.length && left[i] === right[j]) {
        rows.push({ kind: 'context', text: left[i++], old: i, next: ++j })
      } else if (
        i < left.length &&
        (j === right.length || lengths[i + 1][j] >= lengths[i][j + 1])
      ) {
        rows.push({ kind: 'del', text: left[i++], old: i })
      } else {
        rows.push({ kind: 'add', text: right[j++], next: j })
      }
    }
    return rows
  }

  return { fields, original, apply, diff, restoreConnection }
})()
