/**
 * market-ru client side.
 *
 * dshmarket renders plugin descriptions as `description[lang] || description.en`
 * (`lang` is "zh" for a Chinese locale and "en" otherwise), so swapping
 * `description.en` for its Russian translation localizes the whole market for
 * every non-Chinese locale without touching the market's own bundle.
 *
 * The browser intercepts the market's responses, substitutes texts it already
 * knows from the host dictionary, and asks the host to translate the rest in
 * the background (results land on the next market open).
 *
 * What exactly gets translated is chosen in the «Русификация» row in the left
 * sidebar (right under «Плагины»): descriptions, categories, capability lines,
 * UI strings, plugin names, plus the translation engine (Google or a custom LLM).
 *
 * Covered responses:
 *   /dsh-market/registry    - catalog cards, categories and capability red lines
 *   /dsh-market/installed   - descriptions of installed plugins
 *
 * Also switches the UI language to Russian once for Russian browsers.
 */
window.__ModuleLoader__.load({
  id: 'dsh-market-ru',
  factory() {
    const CACHE_URL = '/market-ru/cache'
    const SETTINGS_URL = '/market-ru/settings'
    const STATS_URL = '/market-ru/stats'
    const TRANSLATE_URL = '/market-ru/translate'
    const BATCH_SIZE = 20
    const AUTO_LOCALE_KEY = 'dsh-market-ru:auto-locale-v1'

    const FALLBACK_SETTINGS = {
      descriptions: true,
      categories: true,
      capabilities: true,
      ui: true,
      names: false,
      autoTranslate: true,
      polish: true,
      engine: 'google',
    }

    return {
      inject: [],
      apply(ctx) {
        const cache = new Map()
        const pending = new Set()
        let pumping = false
        let cacheLoaded = false
        let settings = { ...FALLBACK_SETTINGS }
        let labels = {}
        let hints = {}
        let engines = {}

        const originalFetch = typeof window !== 'undefined' ? window.fetch : null
        if (!originalFetch) return
        const nativeFetch = (input, init) => originalFetch.call(window, input, init)

        const loadCache = nativeFetch(CACHE_URL)
          .then((response) => (response.ok ? response.json() : null))
          .then((data) => {
            const descriptions = data && data.descriptions
            if (descriptions) {
              for (const [source, target] of Object.entries(descriptions)) {
                if (typeof target === 'string' && target.trim()) cache.set(source, target)
              }
            }
            if (data && data.settings) settings = { ...FALLBACK_SETTINGS, ...data.settings }
            if (data && data.labels) labels = data.labels
            if (data && data.hints) hints = data.hints
            if (data && data.engines) engines = data.engines
            cacheLoaded = true
            ensureSidebarEntry()
          })
          .catch(() => {
            cacheLoaded = true
          })

        const pump = async () => {
          if (pumping) return
          pumping = true
          try {
            while (pending.size) {
              const batch = [...pending].slice(0, BATCH_SIZE)
              batch.forEach((text) => pending.delete(text))
              try {
                const response = await nativeFetch(TRANSLATE_URL, {
                  method: 'POST',
                  headers: { 'content-type': 'application/json' },
                  body: JSON.stringify({ texts: batch }),
                })
                if (!response.ok) break
                const data = await response.json()
                for (const item of data.items || []) {
                  if (item && typeof item.dst === 'string' && item.dst.trim() && item.src) {
                    cache.set(item.src, item.dst)
                  }
                }
              } catch {
                break
              }
            }
          } finally {
            pumping = false
          }
        }

        const queue = (text) => {
          if (!text || cache.has(text) || pending.has(text)) return
          if (!settings.autoTranslate) return
          pending.add(text)
        }

        const localize = (source) => {
          if (typeof source !== 'string' || !source.trim()) return null
          const translated = cache.get(source)
          if (translated) return translated
          if (cacheLoaded) queue(source)
          return null
        }

        const translateEntry = (entry) => {
          if (!entry || typeof entry !== 'object') return
          if (settings.descriptions) {
            const description = entry.description
            if (description && typeof description === 'object') {
              const translated = localize(description.en)
              if (translated) description.en = translated
            }
          }
          if (settings.names) {
            for (const key of ['title', 'displayName']) {
              if (typeof entry[key] === 'string') {
                const translated = localize(entry[key])
                if (translated) entry[key] = translated
              }
            }
          }
          if (settings.capabilities) {
            if (Array.isArray(entry.capabilityRedLines)) {
              entry.capabilityRedLines = entry.capabilityRedLines.map((line) => localize(line) ?? line)
            }
            if (Array.isArray(entry.capabilities)) {
              entry.capabilities = entry.capabilities.map((line) =>
                typeof line === 'string' ? localize(line) ?? line : line,
              )
            }
          }
        }

        const translateCategories = (categories) => {
          if (!settings.categories) return
          if (!categories || typeof categories !== 'object') return
          for (const label of Object.values(categories)) {
            if (!label || typeof label !== 'object' || typeof label.en !== 'string') continue
            const translated = localize(label.en)
            if (translated) label.en = translated
          }
        }

        const translateRegistry = (payload) => {
          const registry = payload && payload.registry
          if (!registry) return payload
          if (Array.isArray(registry.plugins)) {
            for (const plugin of registry.plugins) translateEntry(plugin)
          }
          translateCategories(registry.categories)
          return payload
        }

        const translateInstalled = (payload) => {
          if (!payload || typeof payload !== 'object') return payload
          if (settings.descriptions) {
            const descriptions = payload.descriptions
            if (descriptions && typeof descriptions === 'object') {
              for (const [name, source] of Object.entries(descriptions)) {
                const translated = localize(source)
                if (translated) descriptions[name] = translated
              }
            }
          }
          const bundles = payload.bundles
          if (bundles && typeof bundles === 'object' && !Array.isArray(bundles)) {
            for (const value of Object.values(bundles)) translateEntry(value)
          }
          return payload
        }

        const routeOf = (url) => {
          try {
            return new URL(url, location.href).pathname
          } catch {
            return ''
          }
        }

        const switchLocaleOnce = () => {
          try {
            const languages = navigator.languages && navigator.languages.length
              ? navigator.languages[0]
              : navigator.language
            if (!languages || !/^ru([-_]|$)/i.test(languages)) return
            if (window.localStorage.getItem(AUTO_LOCALE_KEY)) return
            const locale = ctx.locale
            if (!locale || typeof locale.setLocale !== 'function') return
            const snapshot =
              typeof locale.getSnapshot === 'function'
                ? locale.getSnapshot()
                : typeof locale.getLocale === 'function'
                  ? locale.getLocale()
                  : null
            window.localStorage.setItem(AUTO_LOCALE_KEY, 'checked')
            // Only upgrade the default English UI: a deliberate zh/en choice stays.
            const active = snapshot && snapshot.active ? String(snapshot.active) : 'en'
            if (active === 'en') locale.setLocale('ru')
          } catch {
            /* locale API shape changed - skip auto-switch */
          }
        }

        const disposePatch = ctx.effect(() => {
          if (window.__marketRuPatched) return () => {}
          window.__marketRuPatched = true
          const patchedFetch = async (input, init) => {
            const rawUrl =
              typeof input === 'string' ? input : input && input.url ? input.url : String(input)
            const path = routeOf(rawUrl)
            const isRegistry = path === '/dsh-market/registry'
            const isInstalled = path === '/dsh-market/installed'
            if (!isRegistry && !isInstalled) return nativeFetch(input, init)

            const response = await nativeFetch(input, init)
            if (!response || !response.ok) return response
            try {
              await loadCache
              const payload = await response.clone().json()
              if (isRegistry) translateRegistry(payload)
              else translateInstalled(payload)
              const body = JSON.stringify(payload)
              const headers = new Headers(response.headers)
              headers.set('content-type', 'application/json; charset=utf-8')
              headers.delete('content-length')
              if (pending.size) setTimeout(pump, 1200)
              return new Response(body, {
                status: response.status,
                statusText: response.statusText,
                headers,
              })
            } catch {
              return response
            }
          }
          window.fetch = patchedFetch
          return () => {
            window.fetch = originalFetch
            window.__marketRuPatched = false
          }
        })

        // --- окно настроек ---------------------------------------------------

        const styleId = 'dsh-market-ru-style'
        const ensureStyles = () => {
          if (document.getElementById(styleId)) return
          const style = document.createElement('style')
          style.id = styleId
          style.textContent = [
            '.mr-fallback{position:fixed;left:14px;bottom:96px;z-index:9000;width:34px;height:34px;display:grid;place-items:center;',
            'border-radius:8px;border:1px solid rgba(148,163,184,.35);background:rgba(15,23,42,.86);color:#e2e8f0;cursor:pointer;backdrop-filter:blur(6px)}',
            '.mr-fallback:hover{border-color:#8b5cf6;color:#fff}',
            '.mr-modal-backdrop{position:fixed;inset:0;z-index:9500;background:rgba(2,6,23,.55);display:flex;align-items:center;justify-content:center}',
            '.mr-modal{width:min(560px,92vw);max-height:86vh;overflow:auto;border-radius:14px;padding:18px 20px;',
            'background:#0f172a;color:#e2e8f0;border:1px solid rgba(148,163,184,.3);',
            'box-shadow:0 24px 64px rgba(0,0,0,.55);font:13px/1.45 system-ui,sans-serif}',
            '.mr-modal h2{margin:0 0 4px;font-size:16px}',
            '.mr-modal p.mr-sub{margin:0 0 14px;color:#94a3b8;font-size:12px}',
            '.mr-row{display:flex;gap:10px;align-items:flex-start;padding:9px 0;border-top:1px solid rgba(148,163,184,.14)}',
            '.mr-row input{margin-top:2px;accent-color:#8b5cf6}',
            '.mr-row b{display:block;font-weight:600}',
            '.mr-row span{color:#94a3b8;font-size:12px}',
            '.mr-select{padding:6px 8px;border-radius:8px;border:1px solid rgba(148,163,184,.35);background:#1e293b;color:#e2e8f0;font:12px system-ui,sans-serif;max-width:320px}',
            '.mr-actions{display:flex;gap:8px;align-items:center;margin-top:16px;flex-wrap:wrap}',
            '.mr-btn{padding:7px 13px;border-radius:8px;border:1px solid rgba(148,163,184,.35);background:#1e293b;color:#e2e8f0;cursor:pointer;font:600 12px system-ui,sans-serif}',
            '.mr-btn-primary{background:#7c3aed;border-color:#7c3aed;color:#fff}',
            '.mr-btn:hover{filter:brightness(1.12)}',
            '.mr-meta{color:#94a3b8;font-size:11px;margin-left:auto}',
            '.mr-note{margin-top:10px;color:#94a3b8;font-size:11px;line-height:1.5}',
          ].join('')
          document.head.appendChild(style)
        }

        const LABEL = 'Русификация'
        const ROW_SELECTOR = 'button[data-market-ru="1"]'
        const ICON =
          '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" ' +
          'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
          '<path d="M3 5h10"/><path d="M8 5v2c0 3.4-2.2 6.1-5 7.4"/><path d="M14 3v2"/>' +
          '<path d="M5 12l4 4"/><path d="M13 15l3-7 3 7"/><path d="M14.2 10.4h3.6"/></svg>'

        const HINT = 'Русификация Plugin Market — выбрать, что переводить'
        const isPluginsLabel = (text) => /^(плагины|plugins|插件|플러그인)$/i.test(String(text || '').trim())

        const buildRow = (templateButton) => {
          const entry = templateButton.closest('div') || templateButton
          const clone = entry.cloneNode(true)
          const nav = templateButton.closest('nav')
          const reference = nav
            ? [...nav.querySelectorAll('button[aria-label]')]
                .filter((button) => button !== templateButton)
                .map((button) => button.closest('div'))
                .find((node) => node && node !== entry)
            : null
          if (reference) {
            for (const name of [...clone.classList]) {
              if (!reference.classList.contains(name)) clone.classList.remove(name)
            }
          }
          const buttons = [...clone.querySelectorAll('button')]
          const main = buttons.length ? buttons[0] : clone
          buttons.slice(1).forEach((button) => button.remove())
          main.setAttribute('data-market-ru', '1')
          main.setAttribute('aria-label', LABEL)
          main.setAttribute('title', HINT)
          for (const name of ['aria-current', 'aria-haspopup', 'aria-expanded', 'aria-controls', 'data-selected']) {
            main.removeAttribute(name)
          }
          const svg = main.querySelector('svg')
          if (svg) svg.outerHTML = ICON
          else main.insertAdjacentHTML('afterbegin', ICON)
          const spans = [...main.querySelectorAll('span')]
          const labelSpan = spans.length > 1 ? spans[spans.length - 1] : null
          if (labelSpan) labelSpan.textContent = LABEL
          main.addEventListener(
            'click',
            (event) => {
              event.preventDefault()
              event.stopPropagation()
              void openSettings()
            },
            true,
          )
          return clone
        }

        const findRow = () => {
          for (const nav of document.querySelectorAll('nav[aria-label]')) {
            const buttons = [...nav.querySelectorAll('button[aria-label]')]
            const plugin = buttons.find((button) => isPluginsLabel(button.getAttribute('aria-label')))
            if (plugin) return { nav, plugin, entry: plugin.closest('div') || plugin }
          }
          return null
        }

        const watchNav = (nav) => {
          if (nav.__marketRuWatched) return
          nav.__marketRuWatched = true
          const observer = new MutationObserver(() => {
            if (nav.querySelector(ROW_SELECTOR)) return
            const found = findRow()
            if (found && found.nav === nav) {
              found.entry.after(buildRow(found.plugin))
              dropFallback()
            }
          })
          observer.observe(nav, { childList: true })
        }

        let fallback = null
        const ensureFallback = () => {
          if (fallback || document.querySelector(ROW_SELECTOR)) return
          ensureStyles()
          fallback = document.createElement('button')
          fallback.type = 'button'
          fallback.className = 'mr-fallback'
          fallback.title = HINT
          fallback.setAttribute('aria-label', HINT)
          fallback.innerHTML = ICON
          fallback.addEventListener('click', () => void openSettings())
          document.body.appendChild(fallback)
        }
        const dropFallback = () => {
          if (!fallback) return
          fallback.remove()
          fallback = null
        }

        const ensureSidebarEntry = () => {
          if (typeof document === 'undefined' || !document.body) return
          ensureStyles()
          const found = findRow()
          if (found) {
            if (!found.nav.querySelector(ROW_SELECTOR)) found.entry.after(buildRow(found.plugin))
            watchNav(found.nav)
            dropFallback()
            return
          }
          const timer = setInterval(() => {
            const again = findRow()
            if (!again) return
            clearInterval(timer)
            ensureSidebarEntry()
          }, 700)
          setTimeout(() => {
            clearInterval(timer)
            if (!findRow() && !document.querySelector(ROW_SELECTOR)) ensureFallback()
          }, 12000)
        }

        const row = (key, checked) => {
          const wrap = document.createElement('label')
          wrap.className = 'mr-row'
          const input = document.createElement('input')
          input.type = 'checkbox'
          input.checked = Boolean(checked)
          input.dataset.key = key
          const text = document.createElement('div')
          const title = document.createElement('b')
          title.textContent = labels[key] || key
          const hint = document.createElement('span')
          hint.textContent = hints[key] || ''
          text.append(title, hint)
          wrap.append(input, text)
          return wrap
        }

        const engineRow = (current) => {
          const wrap = document.createElement('label')
          wrap.className = 'mr-row'
          const select = document.createElement('select')
          select.className = 'mr-select'
          select.dataset.key = 'engine'
          const options = Object.keys(engines).length
            ? engines
            : { google: 'Google Translate', llm: 'Своя модель (OpenAI-совместимый API)' }
          for (const [value, label] of Object.entries(options)) {
            const option = document.createElement('option')
            option.value = value
            option.textContent = label
            if ((current.engine || 'google') === value) option.selected = true
            select.append(option)
          }
          const text = document.createElement('div')
          const title = document.createElement('b')
          title.textContent = labels.engine || 'Движок перевода'
          const hint = document.createElement('span')
          hint.textContent = hints.engine || ''
          text.append(title, hint)
          wrap.append(select, text)
          return wrap
        }

        const openSettings = async () => {
          if (typeof document === 'undefined') return
          if (document.querySelector('.mr-modal-backdrop')) return
          ensureStyles()
          let data = null
          let stats = null
          try {
            const [settingsResponse, statsResponse] = await Promise.all([
              nativeFetch(SETTINGS_URL),
              nativeFetch(STATS_URL),
            ])
            if (settingsResponse.ok) data = await settingsResponse.json()
            if (statsResponse.ok) stats = await statsResponse.json()
          } catch {
            data = null
          }
          const current = (data && data.settings) || settings
          if (data && data.labels) labels = data.labels
          if (data && data.hints) hints = data.hints
          if (data && data.engines) engines = data.engines

          const backdrop = document.createElement('div')
          backdrop.className = 'mr-modal-backdrop'
          const modal = document.createElement('div')
          modal.className = 'mr-modal'

          const heading = document.createElement('h2')
          heading.textContent = 'Русификация Plugin Market'
          const sub = document.createElement('p')
          sub.className = 'mr-sub'
          sub.textContent =
            'По умолчанию переводится всё. Снимите галочку с того, что хотите видеть по-английски.'

          modal.append(heading, sub)
          for (const key of Object.keys(FALLBACK_SETTINGS)) {
            if (key === 'engine') continue
            modal.append(row(key, current[key]))
          }
          modal.append(engineRow(current))

          const actions = document.createElement('div')
          actions.className = 'mr-actions'
          const save = document.createElement('button')
          save.className = 'mr-btn mr-btn-primary'
          save.textContent = 'Сохранить и применить'
          const cancel = document.createElement('button')
          cancel.className = 'mr-btn'
          cancel.textContent = 'Закрыть'
          const meta = document.createElement('span')
          meta.className = 'mr-meta'
          if (stats) meta.textContent = `словарь: ${stats.bundled} фраз, выучено: ${stats.learned}`
          actions.append(save, cancel, meta)

          const note = document.createElement('div')
          note.className = 'mr-note'
          note.textContent =
            'Иконки и картинки плагинов — это файлы, а не текст: они не переводятся. ' +
            'Если выключить «Технические метки», в карточках останутся английские строки ' +
            'про доступ к файлам и сети. Для «своей модели» задайте MARKET_RU_LLM_BASE_URL, ' +
            'MARKET_RU_LLM_API_KEY и MARKET_RU_LLM_MODEL — подойдёт локальный шлюз GigaChat.'

          modal.append(actions, note)
          backdrop.append(modal)
          document.body.append(backdrop)

          const close = () => {
            document.removeEventListener('keydown', onKey, true)
            backdrop.remove()
          }
          const onKey = (event) => {
            if (event.key === 'Escape') {
              event.stopPropagation()
              close()
            }
          }
          document.addEventListener('keydown', onKey, true)
          cancel.addEventListener('click', close)
          backdrop.addEventListener('click', (event) => {
            if (event.target === backdrop) close()
          })
          save.addEventListener('click', async () => {
            const patch = {}
            for (const input of modal.querySelectorAll('input[data-key]')) {
              patch[input.dataset.key] = input.checked
            }
            const picked = modal.querySelector('select[data-key="engine"]')
            if (picked) patch.engine = picked.value
            save.disabled = true
            try {
              const response = await nativeFetch(SETTINGS_URL, {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                body: JSON.stringify(patch),
              })
              if (response.ok) {
                settings = { ...settings, ...patch }
                close()
                location.reload()
                return
              }
            } catch {
              /* оставляем окно открытым */
            }
            save.disabled = false
            meta.textContent = 'не удалось сохранить настройки'
          })
        }

        switchLocaleOnce()
        if (typeof document !== 'undefined' && document.readyState !== 'loading') ensureSidebarEntry()
        else if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', ensureSidebarEntry)
        void disposePatch
      },
    }
  },
})
