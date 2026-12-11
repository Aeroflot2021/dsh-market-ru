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
    const TRANSLATE_URL = '/market-ru/translate'
    const BATCH_SIZE = 20
    const AUTO_LOCALE_KEY = 'dsh-market-ru:auto-locale-v1'

    return {
      inject: [],
      apply(ctx) {
        const cache = new Map()
        const pending = new Set()
        let pumping = false
        let cacheLoaded = false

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
            cacheLoaded = true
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
          const description = entry && entry.description
          if (!description || typeof description !== 'object') return
          const translated = localize(description.en)
          if (translated) description.en = translated
        }

        const translateCategories = (categories) => {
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
          const descriptions = payload.descriptions
          if (descriptions && typeof descriptions === 'object') {
            for (const [name, source] of Object.entries(descriptions)) {
              const translated = localize(source)
              if (translated) descriptions[name] = translated
            }
          }
          const bundles = payload.bundles
          if (bundles && typeof bundles === 'object' && !Array.isArray(bundles)) {
            for (const value of Object.values(bundles)) {
              if (value && typeof value === 'object') translateEntry(value)
            }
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

        switchLocaleOnce()
      },
    }
  },
})
