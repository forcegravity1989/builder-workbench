// Injected by the share viewer at the end of /s/:id/content. Runs inside the opaque sandbox with
// the (untrusted) shared document; it only ever talks to its parent via postMessage and only
// reacts to messages whose source is window.parent. Keep it dependency-free and defensive: an
// error here must degrade element picking, never break the shared page itself.
;(function () {
  'use strict'

  var READY_TYPE = 'bw-anno-ready'
  var parent = window.parent
  if (parent === window) {
    return // Loaded as a top document (e.g. someone fetched /content directly); nothing to bridge.
  }

  var HIGHLIGHT_CLASS = 'bw-anno-highlight'
  var HOVER_CLASS = 'bw-anno-hover'
  var SELECTING_CLASS = 'bw-anno-selecting'
  var selecting = false
  var hovered = null
  var highlighted = null

  function post(message) {
    try {
      parent.postMessage(message, '*')
    } catch {
      // The parent went away (tab closed mid-selection); dropping the message is fine.
    }
  }

  function injectStyles() {
    if (document.getElementById('bw-anno-styles')) {
      return
    }
    var style = document.createElement('style')
    style.id = 'bw-anno-styles'
    style.textContent =
      `.${HIGHLIGHT_CLASS} { outline: 2px solid #0284c7 !important; outline-offset: 2px !important; box-shadow: 0 0 0 5px rgba(56,189,248,.3) !important; }` +
      `.${HOVER_CLASS} { outline: 2px dashed #0284c7 !important; outline-offset: 2px !important; box-shadow: inset 0 0 0 100vmax rgba(56,189,248,.12) !important; }` +
      // The viewer's own crosshair never shows because this iframe covers it; the selection
      // cursor has to be set inside the shared document. It outranks page rules (inline cursor,
      // links) and the hover rule above.
      `html.${SELECTING_CLASS}, html.${SELECTING_CLASS} body, html.${SELECTING_CLASS} body * { cursor: crosshair !important; }`
    var mount = document.head || document.documentElement
    if (mount) {
      mount.appendChild(style)
    }
  }

  function clearHover() {
    if (hovered) {
      hovered.classList.remove(HOVER_CLASS)
      hovered = null
    }
  }

  function clearHighlight() {
    if (highlighted) {
      highlighted.classList.remove(HIGHLIGHT_CLASS)
      highlighted = null
    }
  }

  function selectorFor(el) {
    if (el === document.body || el === document.documentElement) {
      return 'body'
    }
    try {
      if (el.id) {
        return `#${CSS.escape(el.id)}`
      }
      var parts = []
      var cur = el
      while (cur && cur !== document.body && cur !== document.documentElement) {
        var parentElement = cur.parentElement
        if (!parentElement) {
          break
        }
        var sameTag = Array.prototype.filter.call(parentElement.children, function (child) {
          return child.tagName === cur.tagName
        })
        var tag = cur.tagName.toLowerCase()
        parts.unshift(
          sameTag.length === 1 ? tag : `${tag}:nth-of-type(${sameTag.indexOf(cur) + 1})`
        )
        cur = parentElement
      }
      return parts.length ? `body > ${parts.join(' > ')}` : 'body'
    } catch {
      return 'body'
    }
  }

  function textFor(el) {
    var text = (el.textContent || '').trim().replace(/\s+/g, ' ')
    if (!text && el.getAttribute) {
      // No visible text (icon button, image, svg, input): fall back to an accessible label, then
      // the tag name, so the summary stays meaningful when the selector later goes stale.
      var label =
        el.getAttribute('aria-label') ||
        el.getAttribute('alt') ||
        el.getAttribute('title') ||
        el.getAttribute('placeholder') ||
        ''
      text = label.trim().replace(/\s+/g, ' ')
      if (!text && el.tagName) {
        text = el.tagName.toLowerCase()
      }
    }
    return text.slice(0, 200)
  }

  function onSelectionClick(event) {
    if (activatingTab) {
      return
    }
    if (!selecting) {
      return
    }
    event.preventDefault()
    event.stopPropagation()
    var el = event.target
    clearHover()
    clearHighlight()
    el.classList.add(HIGHLIGHT_CLASS)
    highlighted = el
    post({
      type: 'bw-anno-select',
      context: captureContext(),
      selector: selectorFor(el),
      tagName: el.localName.slice(0, 64),
      text: textFor(el),
      rect: {
        x: Math.round(el.getBoundingClientRect().left),
        y: Math.round(el.getBoundingClientRect().top),
        width: Math.round(el.getBoundingClientRect().width),
        height: Math.round(el.getBoundingClientRect().height)
      }
    })
  }

  function onSelectionOver(event) {
    if (!selecting) {
      return
    }
    event.preventDefault()
    clearHover()
    hovered = /** @type {Element} */ (event.target)
    if (hovered && hovered !== highlighted && hovered.classList) {
      hovered.classList.add(HOVER_CLASS)
    }
  }

  function onKeyDown(event) {
    if (selecting && !event.isComposing && event.keyCode !== 229 && event.key === 'Escape') {
      event.preventDefault()
      post({ type: 'bw-anno-cancel' })
    }
  }

  // Layout and scrolling stay inside the opaque-origin document.
  function reportBounds() {
    if (!selecting || !highlighted) {
      return
    }
    const { x, y, width, height } = highlighted.getBoundingClientRect()
    post({ type: 'bw-anno-bounds', rect: { x, y, width, height } })
  }

  function startSelecting() {
    window.addEventListener('resize', reportBounds)
    document.addEventListener('scroll', reportBounds, true)
    selecting = true
    clearHighlight()
    injectStyles()
    document.documentElement.classList.add(SELECTING_CLASS)
    document.addEventListener('click', onSelectionClick, true)
    document.addEventListener('mouseover', onSelectionOver, true)
  }

  function stopSelecting() {
    window.removeEventListener('resize', reportBounds)
    document.removeEventListener('scroll', reportBounds, true)
    selecting = false
    document.removeEventListener('click', onSelectionClick, true)
    document.removeEventListener('mouseover', onSelectionOver, true)
    document.documentElement.classList.remove(SELECTING_CLASS)
    clearHover()
  }

  // Only pass primitive identifiers across the sandbox. The parent and API validate them.
  function captureContext(requireRestore = true) {
    try {
      const api = window.monicaReview
      if (!api || (requireRestore && typeof api.restoreState !== 'function')) {
        return
      }
      const state = api.getState()
      if (state instanceof Promise) {
        state.catch(() => {})
        return
      }
      const result = {}
      for (const key of ['page', 'tab', 'modal', 'drawer', 'step']) {
        if (!Object.hasOwn(state, key)) {
          continue
        }
        const id = state[key]
        if (id !== null && typeof id !== 'string') {
          return
        }
        result[key] = id
      }
      return result
    } catch {
      return undefined
    }
  }

  let active
  function cancelLocate() {
    active?.abort()
    active = undefined
  }
  let queue = Promise.resolve()
  let activatingTab = false
  const opened = new Set()
  const unavailable = { found: false, unavailable: true }
  const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

  async function revealAncestors(el, attempted) {
    const ancestors = []
    for (let node = el; node; node = node.parentElement) {
      ancestors.unshift(node)
    }
    for (const node of ancestors) {
      if (node !== el && node instanceof HTMLDetailsElement && !node.open) {
        if (!node.querySelector(':scope > summary')?.contains(el)) {
          node.open = true
        }
      } else if (node instanceof HTMLDialogElement && !node.open) {
        node.showModal()
        opened.add(node)
      } else if (node.id && node.matches('[role="tabpanel"]') && !node.getClientRects().length) {
        // Only activate an unambiguous tab. Never replay arbitrary buttons or form submissions.
        const panelId = node.id
        const tabs = Array.from(
          document.querySelectorAll('button[role="tab"][aria-controls]')
        ).filter((tab) => tab.getAttribute('aria-controls') === panelId)
        const tab = tabs[0]
        if (
          tabs.length !== 1 ||
          attempted.has(panelId) ||
          !tab.closest('[role="tablist"]') ||
          (tab.form && tab.type !== 'button') ||
          tab.matches(':disabled,[aria-disabled="true"],[popovertarget],[command]') ||
          !tab.getClientRects().length
        ) {
          return
        }
        attempted.add(panelId)
        activatingTab = true
        try {
          tab.click()
        } finally {
          activatingTab = false
        }
        // A legacy click has no abort signal. Keep the queue until its panel appears,
        // even when another annotation has already cancelled this lookup.
        const deadline = performance.now() + 2500
        while (
          !document.getElementById(panelId)?.getClientRects().length &&
          performance.now() < deadline
        ) {
          await delay(40)
        }
        return true
      }
    }
  }

  function exposed(el, rect) {
    // Sample the clipped area so a sticky header covering one edge is harmless.
    for (const x of [0.5, 0.1, 0.9]) {
      for (const y of [0.5, 0.1, 0.9]) {
        const hit = document.elementFromPoint(
          rect.left + rect.width * x,
          rect.top + rect.height * y
        )
        if (
          el.contains(hit) ||
          // An unfilled SVG path may only be hittable on its stroke.
          (hit?.contains(el) &&
            (el instanceof SVGGraphicsElement || getComputedStyle(el).pointerEvents === 'none'))
        ) {
          return true
        }
      }
    }
    return false
  }

  // An application-managed <dialog> stays empty until the app fills it, so revealing one may still
  // fail to expose the target. Keep the reveal only when it worked: a failed attempt must not leave
  // a popup covering the content while the viewer reports that it could not locate the target.
  function closeRevealed() {
    for (const dialog of opened) {
      if (dialog.open) {
        dialog.close()
      }
    }
    opened.clear()
  }

  async function locate(data, token) {
    closeRevealed()
    let result
    try {
      result = await attemptLocate(data, token)
    } finally {
      if (!result?.found) {
        closeRevealed()
      }
    }
    return result
  }

  async function attemptLocate(data, token) {
    if (token.signal.aborted) {
      return
    }
    const matches = () => {
      if (!data.context) {
        return true
      }
      const current = captureContext(false)
      return current && Object.keys(data.context).every((key) => current[key] === data.context[key])
    }
    if (!matches()) {
      if (typeof window.monicaReview?.getState !== 'function') {
        return { ...unavailable, contextUnavailable: true }
      }
      if (typeof window.monicaReview.restoreState !== 'function') {
        return unavailable
      }
      const timeout = AbortSignal.timeout(2500)
      const signal = AbortSignal.any([token.signal, timeout])
      await Promise.race([
        window.monicaReview.restoreState({ ...data.context }, { signal }),
        new Promise((resolve) => timeout.addEventListener('abort', resolve, { once: true }))
      ])
      if (signal.aborted || !matches()) {
        return unavailable
      }
    }
    const attempted = new Set()
    let covered = false
    for (let i = 0; i < 24 && !token.signal.aborted; i++) {
      covered = false
      const el = document.querySelector(data.selector)
      if (!el && !data.context && !attempted.size) {
        return { found: false }
      }
      if (el && (!data.tagName || data.tagName === el.localName)) {
        if (await revealAncestors(el, attempted)) {
          continue // The tab may have replaced the target.
        }
        const rect = el.getBoundingClientRect()
        if (
          el.isConnected &&
          rect.width &&
          rect.height &&
          getComputedStyle(el).visibility === 'visible' &&
          (!el.checkVisibility || el.checkVisibility({ opacityProperty: true })) &&
          !Array.from(document.querySelectorAll('dialog:modal')).some(
            (dialog) => !dialog.contains(el)
          )
        ) {
          if (!matches()) {
            return unavailable
          }
          el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
          // Account for clipping by scroll containers as well as the iframe viewport.
          const intersection = await new Promise((resolve) => {
            const timer = setTimeout(() => {
              observer.disconnect()
              resolve(null)
            }, 300)
            const observer = new IntersectionObserver(([entry]) => {
              clearTimeout(timer)
              observer.disconnect()
              resolve(entry.intersectionRatio > 0 ? entry.intersectionRect : null)
            })
            observer.observe(el)
          })
          if (token.signal.aborted || !matches()) {
            return unavailable
          }
          if (!intersection && document.hidden) {
            return unavailable
          }
          if (intersection && el.isConnected) {
            if (exposed(el, intersection)) {
              return highlight(el)
            }
            covered = true
          }
        }
      }
      await delay(40)
    }
    if (token.signal.aborted || !matches()) {
      return unavailable
    }
    const target = document.querySelector(data.selector)
    if (!target || (data.tagName && data.tagName !== target.localName)) {
      return { found: false }
    }
    return { ...unavailable, covered }
  }

  function highlight(el) {
    injectStyles()
    el.classList.add(HIGHLIGHT_CLASS)
    highlighted = el
    // The viewer needs post-scroll bounds to avoid covering the highlighted target.
    var rect = el.getBoundingClientRect()
    return { found: true, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }
  }

  window.addEventListener('message', function (event) {
    if (event.source !== parent) {
      return
    }
    var data = event.data
    if (!data || typeof data !== 'object') {
      return
    }
    switch (data.type) {
      case 'bw-anno-start-select':
        cancelLocate()
        startSelecting()
        break
      case 'bw-anno-stop-select':
        cancelLocate()
        stopSelecting()
        clearHighlight()
        break
      case 'bw-anno-highlight': {
        clearHighlight()
        cancelLocate()
        active = new AbortController()
        const token = active
        // Serialize application renders so a slow restore cannot overwrite the next one.
        queue = queue
          .then(() => locate(data, token))
          .catch(() => unavailable)
          .then((result) => {
            if (!token.signal.aborted && result) {
              post({ type: 'bw-anno-highlight-result', id: data.id, ...result })
            }
          })
        break
      }
      case 'bw-anno-probe': {
        // Existence check without highlighting or scrolling, so the viewer can mark stale
        // targets as soon as the list loads instead of waiting for a click.
        var entries = Array.isArray(data.selectors) ? data.selectors : []
        var results = entries.map(function (entry) {
          var exists = false
          try {
            const target = entry && entry.selector && document.querySelector(entry.selector)
            exists = Boolean(target && (!entry.tagName || entry.tagName === target.localName))
          } catch {
            exists = false
          }
          return { id: entry && entry.id, found: exists }
        })
        post({ type: 'bw-anno-probe-result', results: results })
        break
      }
      case 'bw-anno-clear':
        cancelLocate()
        clearHighlight()
        break
      default:
        break
    }
  })

  document.addEventListener('keydown', onKeyDown, true)

  post({ type: READY_TYPE })
})()
