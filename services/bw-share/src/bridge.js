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

  function uniqueTarget(selector) {
    try {
      var matches = selector && document.querySelectorAll(selector)
      return matches && matches.length === 1 ? matches[0] : null
    } catch {
      return null
    }
  }

  function locate(selector) {
    clearHighlight()
    var el = uniqueTarget(selector)
    if (!el) {
      return { found: false }
    }
    // Like a fragment link, reveal the target inside native disclosure widgets.
    for (var ancestor = el.parentElement; ancestor; ancestor = ancestor.parentElement) {
      if (ancestor instanceof HTMLDetailsElement && !ancestor.open) {
        var summary = ancestor.querySelector(':scope > summary')
        if (!summary || !summary.contains(el)) {
          ancestor.open = true
        }
      }
    }
    injectStyles()
    el.classList.add(HIGHLIGHT_CLASS)
    highlighted = el
    // The viewer needs post-scroll bounds to avoid covering the highlighted target.
    el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
    var rect = el.getBoundingClientRect()
    return { found: true, rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height } }
  }

  // Mirror Orca's viewport markers without exposing annotation text to the shared page.
  var markers = []
  var markerHost
  var layoutObserver = new MutationObserver(scheduleMarkers)
  var markerFrame
  var resizeObserver
  var intersectionObserver

  function scheduleMarkers() {
    if (!markers.length || markerFrame) {
      return
    }
    markerFrame = requestAnimationFrame(function () {
      markerFrame = null
      var positions = markers.map(function (marker) {
        var el = marker.target
        if (
          !el.isConnected ||
          !el.getClientRects().length ||
          getComputedStyle(el).visibility !== 'visible'
        ) {
          return null
        }
        var rect = el.getBoundingClientRect()
        if (rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth) {
          return null
        }
        return `translate3d(${rect.left + rect.width / 2 - 12}px,${rect.bottom - 12}px,0)`
      })
      markers.forEach(function (marker, index) {
        marker.node.style.display = positions[index] && !marker.clipped ? 'flex' : 'none'
        if (positions[index]) {
          marker.node.style.transform = positions[index]
        }
      })
    })
  }

  function syncMarkers(next) {
    if (
      next.length === markers.length &&
      next.every(function (item, i) {
        return item.target === markers[i].target && item.number === markers[i].number
      })
    ) {
      scheduleMarkers()
      return
    }
    if (markerHost) {
      layoutObserver.disconnect()
      markerHost.remove()
      markerHost = null
      if (resizeObserver) {
        resizeObserver.disconnect()
      }
      if (intersectionObserver) {
        intersectionObserver.disconnect()
      }
      window.removeEventListener('scroll', scheduleMarkers, true)
      window.removeEventListener('resize', scheduleMarkers)
    }
    markers = next
    if (!markers.length) {
      return
    }

    markerHost = document.createElement('div')
    markerHost.setAttribute('aria-hidden', 'true')
    markerHost.style.cssText =
      'all:initial;position:fixed;inset:0;z-index:2147483646;pointer-events:none;contain:layout style paint;overflow:hidden'
    var root = markerHost.attachShadow({ mode: 'closed' })
    var style = document.createElement('style')
    style.textContent =
      '.marker{box-sizing:border-box;position:absolute;left:0;top:0;width:24px;height:24px;display:flex;align-items:center;justify-content:center;border-radius:9999px;border:1px solid rgba(255,255,255,0.95);background:#2563eb;color:#fff;font:600 11px/1 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;box-shadow:0 10px 24px rgba(0,0,0,.18);will-change:transform;pointer-events:none;user-select:none;}'
    root.appendChild(style)
    document.documentElement.appendChild(markerHost)
    // Sibling changes can move a target without resizing it. Shadow writes stay outside this observer.
    layoutObserver.observe(document.documentElement, {
      subtree: true,
      childList: true,
      attributes: true,
      characterData: true
    })
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(scheduleMarkers)
      resizeObserver.observe(document.documentElement)
    }
    if (typeof IntersectionObserver === 'function') {
      intersectionObserver = new IntersectionObserver(function (entries) {
        var clipped = new Map()
        entries.forEach(function (entry) {
          clipped.set(entry.target, !entry.isIntersecting)
        })
        markers.forEach(function (marker) {
          if (clipped.has(marker.target)) {
            marker.clipped = clipped.get(marker.target)
          }
        })
        scheduleMarkers()
      })
    }
    markers.forEach(function (marker) {
      marker.node = document.createElement('div')
      marker.node.className = 'marker'
      marker.node.textContent = String(marker.number)
      marker.node.style.display = 'none'
      root.appendChild(marker.node)
      if (resizeObserver) {
        resizeObserver.observe(marker.target)
      }
      if (intersectionObserver) {
        intersectionObserver.observe(marker.target)
      }
    })
    window.addEventListener('scroll', scheduleMarkers, true)
    window.addEventListener('resize', scheduleMarkers)
    scheduleMarkers()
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
        startSelecting()
        break
      case 'bw-anno-stop-select':
        stopSelecting()
        clearHighlight()
        break
      case 'bw-anno-highlight': {
        post({
          type: 'bw-anno-highlight-result',
          id: data.id,
          ...locate(data.selector)
        })
        break
      }
      case 'bw-anno-probe': {
        // Existence check without highlighting or scrolling, so the viewer can mark stale
        // targets as soon as the list loads instead of waiting for a click.
        var entries = Array.isArray(data.selectors) ? data.selectors : []
        var next = []
        var results = entries.map(function (entry) {
          var target = uniqueTarget(entry && entry.selector)
          if (target && Number.isInteger(entry.number)) {
            next.push({ target: target, number: entry.number })
          }
          return { id: entry && entry.id, found: Boolean(target) }
        })
        post({ type: 'bw-anno-probe-result', results: results })
        syncMarkers(next)
        break
      }
      case 'bw-anno-clear':
        clearHighlight()
        break
      default:
        break
    }
  })

  document.addEventListener('keydown', onKeyDown, true)

  post({ type: READY_TYPE })
})()
