/**
 * market-ru client — русификация Plugin Market, русский поиск, безопасность и релизы.
 *
 * v2.0.0: интерфейс переписан целиком. Никаких внешних зависимостей — только
 * DOM и нативный fetch, чтобы плагин не тянул React ради собственной панели.
 * Модуль, который рынок импортирует, и кнопка в сайдбаре — единственные точки
 * входа; всё остальное живёт в закрытом замыкании и убирается при выгрузке.
 */
window.__ModuleLoader__.load({
  id: 'dsh-market-ru',
  factory(require) {
    const nodeRequire = typeof require === 'function' ? require : null
    const API = {
      cache: '/market-ru/cache',
      settings: '/market-ru/settings',
      stats: '/market-ru/stats',
      translate: '/market-ru/translate',
      engineTest: '/market-ru/engine-test',
      clearCache: '/market-ru/cache/clear',
      searchData: '/market-ru/data/search.json',
      security: '/market-ru/security',
      changelog: '/market-ru/changelog',
      releases: '/market-ru/releases',
      update: '/market-ru/update-check',
    }

    const FALLBACK_SETTINGS = {
      descriptions: true,
      categories: true,
      capabilities: true,
      ui: true,
      names: false,
      autoTranslate: true,
      polish: true,
      engine: 'google',
      fallbacks: [],
      providers: {},
      searchRu: true,
      searchSynonyms: true,
      searchHighlight: true,
      security: true,
      securityBadges: true,
      animations: true,
    }

    const PREFS_KEY = 'dsh-market-ru:prefs-v2'
    const AUTO_LOCALE_KEY = 'dsh-market-ru:auto-locale-v1'
    const BATCH = 20

    const SVG_NS = 'http://www.w3.org/2000/svg'
    const ICON_SVG = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" width="18" height="18"><path d="M4 5h9M8.5 5c0 6-2 9-4.5 11"/><path d="M6.5 10.5c1.5 2.6 3.4 4.3 5.5 5.2"/><path d="M13 20l4-10 4 10"/><path d="M14.6 16.4h4.8"/></svg>`

    /* ------------------------------------------------------------------ */
    /* Утилиты                                                            */
    /* ------------------------------------------------------------------ */

    const el = (tag, props, ...children) => {
      const node = document.createElement(tag)
      if (props && typeof props === 'object') {
        for (const [key, value] of Object.entries(props)) {
          if (value === undefined || value === null || value === false) continue
          if (key === 'class') node.className = value
          else if (key === 'text') node.textContent = String(value)
          else if (key === 'html') node.innerHTML = String(value)
          else if (key === 'dataset' && typeof value === 'object') Object.assign(node.dataset, value)
          else if (key === 'style' && typeof value === 'object') Object.assign(node.style, value)
          else if (key.startsWith('on') && typeof value === 'function')
            node.addEventListener(key.slice(2).toLowerCase(), value)
          else if (value === true) node.setAttribute(key, '')
          else node.setAttribute(key, String(value))
        }
      }
      const append = (kid) => {
        if (kid === undefined || kid === null || kid === false) return
        if (Array.isArray(kid)) return kid.forEach(append)
        node.appendChild(typeof kid === 'string' || typeof kid === 'number' ? document.createTextNode(String(kid)) : kid)
      }
      children.forEach(append)
      return node
    }

    const svgIcon = (size = 18) => {
      const wrap = document.createElement('span')
      wrap.className = 'mr-icon'
      wrap.innerHTML = ICON_SVG.replace(/width="18" height="18"/, `width="${size}" height="${size}"`)
      return wrap.firstElementChild ?? wrap
    }

    // Шестерёнка для отдельной строки «Настройки» в боковой панели.
    const gearIcon = (size = 18) => {
      const ns = 'http://www.w3.org/2000/svg'
      const svg = document.createElementNS(ns, 'svg')
      svg.setAttribute('viewBox', '0 0 24 24')
      svg.setAttribute('width', String(size))
      svg.setAttribute('height', String(size))
      svg.setAttribute('fill', 'none')
      svg.setAttribute('stroke', 'currentColor')
      svg.setAttribute('stroke-width', '1.8')
      svg.setAttribute('stroke-linecap', 'round')
      svg.setAttribute('stroke-linejoin', 'round')
      svg.setAttribute('aria-hidden', 'true')
      const path = document.createElementNS(ns, 'path')
      path.setAttribute('d', 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Z')
      const ring = document.createElementNS(ns, 'path')
      ring.setAttribute('d', 'M19.4 12c0-.5-.06-1-.17-1.47l1.7-1.32-1.9-3.3-2.02.81c-.72-.68-1.6-1.2-2.56-1.5L14.1 3h-4.2l-.35 2.22c-.96.3-1.84.82-2.56 1.5L4.97 5.9 3.07 9.2l1.7 1.32a6.4 6.4 0 0 0 0 2.94l-1.7 1.32 1.9 3.3 2.02-.81c.72.68 1.6 1.2 2.56 1.5l.35 2.22h4.2l.35-2.22c.96-.3 1.84-.82 2.56-1.5l2.02.81 1.9-3.3-1.7-1.32c.11-.47.17-.97.17-1.47Z')
      svg.append(path, ring)
      return svg
    }

    const fmtNumber = (value) => {
      const number = Number(value)
      if (!Number.isFinite(number)) return '—'
      if (number >= 1000) return `${(number / 1000).toFixed(number >= 10000 ? 0 : 1)}k`
      return String(number)
    }

    const normalize = (value) =>
      String(value ?? '')
        .toLowerCase()
        .replace(/ё/g, 'е')
        .replace(/[^\p{L}\p{N}\s+#.-]+/gu, ' ')
        .replace(/\s+/g, ' ')
        .trim()

    const STOPWORDS = new Set(['по', 'на', 'в', 'во', 'для', 'и', 'с', 'со', 'из', 'от', 'до', 'к', 'ко', 'о', 'об', 'обо', 'при', 'без', 'под', 'над', 'за', 'то', 'же', 'ли', 'бы', 'the', 'a', 'an', 'of', 'for', 'to', 'with', 'and', 'in', 'on', 'at', 'by'])
    const boundaryCache = new Map()
    /** Совпадение с началом слова: voice ≠ invoice, но «миграц» = «миграции». */
    const wordStart = (haystack, term) => {
      let pattern = boundaryCache.get(term)
      if (!pattern) {
        const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        pattern = /^[a-z0-9]/.test(term)
          ? new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`)
          : new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}`, 'u')
        if (boundaryCache.size > 4000) boundaryCache.clear()
        boundaryCache.set(term, pattern)
      }
      return pattern.test(haystack)
    }
    const stemRu = (word) => {
      if (!/[а-я]/i.test(word) || word.length < 5) return word
      return word.replace(/(иями|ями|ами|ов|ев|ей|ий|ый|ая|ое|ые|ых|их|ую|юю|а|я|ы|и|е|у|о)$/u, '')
    }

    const initials = (name) => {
      const text = String(name ?? '?').replace(/^@/, '')
      return text.slice(0, 1).toUpperCase()
    }

    const plural = (number, forms) => {
      const value = Math.abs(Number(number) || 0) % 100
      const tail = value % 10
      if (value > 10 && value < 20) return forms[2]
      if (tail > 1 && tail < 5) return forms[1]
      if (tail === 1) return forms[0]
      return forms[2]
    }

    const request = async (path, options) => {
      const response = await fetch(path, { cache: 'no-store', ...(options ?? {}) })
      const text = await response.text()
      let body = null
      try {
        body = text ? JSON.parse(text) : null
      } catch {
        body = null
      }
      return { ok: response.ok, status: response.status, body, text }
    }

    const postJson = (path, payload) =>
      request(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload ?? {}),
      })

    /* ------------------------------------------------------------------ */
    /* Стили                                                              */
    /* ------------------------------------------------------------------ */

    const CSS = `
    :root, .mr-scope {
      --mr-bg: #FAF7F2;
      --mr-card: #FFFFFF;
      --mr-card-soft: #F6F1E9;
      --mr-ink: #3B372E;
      --mr-muted: #857D6E;
      --mr-line: #E9E2D6;
      --mr-accent: #D97757;
      --mr-accent-ink: #8A4A31;
      --mr-accent-soft: #F6E7DF;
      --mr-ok: #5F7F62;
      --mr-warn: #B07C2F;
      --mr-bad: #B0503C;
      --mr-radius: 16px;
      --mr-shadow: 0 24px 70px rgba(59, 55, 46, .22), 0 2px 8px rgba(59, 55, 46, .08);
    }
    .mr-scope, .mr-scope * { box-sizing: border-box; }
    .mr-scope { font-family: ui-sans-serif, -apple-system, "Segoe UI", "Inter", Roboto, sans-serif; color: var(--mr-ink); font-size: 14px; line-height: 1.45; }
    .mr-backdrop { position: fixed; inset: 0; z-index: 2147483000; display: flex; align-items: center; justify-content: center; padding: 24px; background: rgba(43, 39, 31, .38); backdrop-filter: blur(3px); animation: mr-fade .16s ease-out; }
    .mr-shell { display: flex; flex-direction: column; width: min(900px, 96vw); height: min(740px, 88vh); background: var(--mr-bg); border: 1px solid var(--mr-line); border-radius: 22px; box-shadow: var(--mr-shadow); overflow: hidden; animation: mr-rise .2s ease-out; }
    .mr-head { display: flex; align-items: center; gap: 12px; padding: 18px 22px 14px; border-bottom: 1px solid var(--mr-line); background: linear-gradient(180deg, #FFFDFA, var(--mr-bg)); }
    .mr-logo { display: grid; place-items: center; width: 38px; height: 38px; border-radius: 12px; color: #fff; background: linear-gradient(145deg, #E08A66, #C9613F); box-shadow: 0 6px 16px rgba(201, 97, 63, .28); flex: none; }
    .mr-head-titles { flex: 1; min-width: 0; }
    .mr-head-title { font-size: 16px; font-weight: 650; letter-spacing: -.01em; }
    .mr-head-sub { color: var(--mr-muted); font-size: 12.5px; margin-top: 2px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mr-chip { display: inline-flex; align-items: center; gap: 4px; padding: 3px 8px; border-radius: 999px; background: var(--mr-accent-soft); color: var(--mr-accent-ink); font-size: 11.5px; font-weight: 600; }
    .mr-iconbtn { display: grid; place-items: center; width: 30px; height: 30px; border-radius: 9px; border: 1px solid transparent; background: transparent; color: var(--mr-muted); cursor: pointer; }
    .mr-iconbtn:hover { background: var(--mr-card-soft); color: var(--mr-ink); }
    .mr-body { display: flex; flex: 1; min-height: 0; }
    .mr-tabs { width: 224px; flex: none; padding: 14px 10px; overflow-y: auto; border-right: 1px solid var(--mr-line); background: var(--mr-bg); }
    .mr-tab { display: flex; align-items: center; gap: 10px; width: 100%; padding: 9px 10px; margin-bottom: 2px; border: 0; border-radius: 10px; background: transparent; color: var(--mr-ink); font: inherit; text-align: left; cursor: pointer; }
    .mr-tab:hover { background: rgba(233, 226, 214, .55); }
    .mr-tab[aria-selected="true"] { background: var(--mr-card); box-shadow: 0 1px 2px rgba(59,55,46,.08), inset 0 0 0 1px var(--mr-line); font-weight: 620; }
    .mr-tab em { font-style: normal; font-size: 15px; width: 20px; text-align: center; }
    .mr-content { flex: 1; min-width: 0; overflow-y: auto; padding: 22px 26px 90px; }
    .mr-content h2 { margin: 0 0 4px; font-size: 17px; letter-spacing: -.01em; }
    .mr-content .mr-lead { color: var(--mr-muted); font-size: 13px; margin: 0 0 18px; }
    .mr-card { background: var(--mr-card); border: 1px solid var(--mr-line); border-radius: var(--mr-radius); padding: 16px 18px; margin-bottom: 12px; }
    .mr-card-title { display: flex; align-items: center; gap: 8px; font-weight: 620; margin-bottom: 2px; }
    .mr-card-hint { color: var(--mr-muted); font-size: 12.5px; }
    .mr-row { display: flex; align-items: center; gap: 14px; padding: 12px 0; border-top: 1px solid var(--mr-line); }
    .mr-row:first-of-type { border-top: 0; }
    .mr-row-main { flex: 1; min-width: 0; }
    .mr-row-name { font-weight: 560; }
    .mr-row-hint { color: var(--mr-muted); font-size: 12.5px; margin-top: 2px; }
    .mr-switch { position: relative; flex: none; width: 42px; height: 24px; border-radius: 999px; border: 1px solid var(--mr-line); background: #EDE7DC; cursor: pointer; transition: background .18s ease, border-color .18s ease; padding: 0; }
    .mr-switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 18px; height: 18px; border-radius: 50%; background: #fff; box-shadow: 0 1px 3px rgba(59,55,46,.3); transition: transform .18s ease; }
    .mr-switch[aria-checked="true"] { background: var(--mr-accent); border-color: var(--mr-accent); }
    .mr-switch[aria-checked="true"]::after { transform: translateX(18px); }
    .mr-switch:focus-visible { outline: 2px solid var(--mr-accent); outline-offset: 2px; }
    .mr-field { display: flex; flex-direction: column; gap: 5px; margin: 10px 0; }
    .mr-field label { font-size: 12.5px; font-weight: 560; color: var(--mr-ink); }
    .mr-field .mr-hint { color: var(--mr-muted); font-size: 12px; }
    .mr-input, .mr-select { width: 100%; padding: 9px 11px; border-radius: 10px; border: 1px solid var(--mr-line); background: #FFFDFA; color: var(--mr-ink); font: inherit; }
    .mr-input:focus, .mr-select:focus { outline: none; border-color: var(--mr-accent); box-shadow: 0 0 0 3px rgba(217, 119, 87, .14); }
    .mr-btn { display: inline-flex; align-items: center; gap: 6px; padding: 8px 14px; border-radius: 10px; border: 1px solid var(--mr-line); background: var(--mr-card); color: var(--mr-ink); font: inherit; font-weight: 560; cursor: pointer; transition: background .15s ease, transform .05s ease; }
    .mr-btn:hover { background: var(--mr-card-soft); }
    .mr-btn:active { transform: translateY(1px); }
    .mr-btn--primary { background: var(--mr-accent); border-color: var(--mr-accent); color: #fff; }
    .mr-btn--primary:hover { background: #CC6A4B; }
    .mr-btn--ghost { border-color: transparent; background: transparent; color: var(--mr-muted); }
    .mr-btn--ghost:hover { background: var(--mr-card-soft); color: var(--mr-ink); }
    .mr-btn[disabled] { opacity: .5; cursor: default; }
    .mr-btn--sm { padding: 5px 10px; font-size: 12.5px; border-radius: 8px; }
    .mr-foot { display: flex; align-items: center; gap: 10px; padding: 12px 22px; border-top: 1px solid var(--mr-line); background: var(--mr-bg); }
    .mr-foot .mr-status { flex: 1; color: var(--mr-muted); font-size: 12.5px; min-height: 18px; }
    .mr-status--ok { color: var(--mr-ok); }
    .mr-status--bad { color: var(--mr-bad); }
    .mr-badge { display: inline-flex; align-items: center; gap: 5px; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; background: var(--mr-card-soft); }
    .mr-badge--ok { background: #E9F0E7; color: #44603F; }
    .mr-badge--warn { background: #F7EEDB; color: #7E5A1C; }
    .mr-badge--bad { background: #F7E3DE; color: #8C3B2B; }
    .mr-badge--muted { background: #EFEAE0; color: #6E6759; }
    .mr-pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; background: var(--mr-card-soft); color: var(--mr-muted); }
    .mr-mark { background: #FBE3C8; color: inherit; border-radius: 4px; padding: 0 2px; }
    .mr-toast { position: fixed; left: 50%; bottom: 26px; transform: translateX(-50%); z-index: 2147483100; padding: 10px 16px; border-radius: 12px; background: #3B372E; color: #FBF8F2; font-size: 13px; box-shadow: var(--mr-shadow); animation: mr-rise .18s ease-out; max-width: 80vw; }
    .mr-toast--bad { background: #7E2F22; }
    .mr-fab-stack { position: fixed; left: 16px; bottom: 16px; z-index: 2147482000; display: flex; flex-direction: column; gap: 8px; }
    .mr-fab { display: inline-flex; align-items: center; gap: 7px; padding: 8px 12px; border-radius: 999px; border: 1px solid var(--mr-line); background: var(--mr-card); color: var(--mr-ink); box-shadow: 0 8px 24px rgba(59,55,46,.16); cursor: pointer; font: inherit; font-size: 13px; font-weight: 560; }
    .mr-fab:hover { border-color: var(--mr-accent); color: var(--mr-accent-ink); }
    .mr-panel { position: fixed; left: 16px; bottom: 16px; z-index: 2147483050; width: min(560px, 94vw); max-height: min(76vh, 720px); display: flex; flex-direction: column; background: var(--mr-bg); border: 1px solid var(--mr-line); border-radius: 18px; box-shadow: var(--mr-shadow); overflow: hidden; animation: mr-rise .18s ease-out; }
    .mr-panel-head { padding: 14px 16px 10px; border-bottom: 1px solid var(--mr-line); background: linear-gradient(180deg, #FFFDFA, var(--mr-bg)); }
    .mr-search-row { display: flex; align-items: center; gap: 8px; }
    .mr-search { flex: 1; padding: 10px 12px 10px 34px; border-radius: 11px; border: 1px solid var(--mr-line); background: #FFFDFA; font: inherit; color: var(--mr-ink); }
    .mr-search:focus { outline: none; border-color: var(--mr-accent); box-shadow: 0 0 0 3px rgba(217,119,87,.14); }
    .mr-search-wrap { position: relative; flex: 1; }
    .mr-search-wrap .mr-icon { position: absolute; left: 11px; top: 50%; transform: translateY(-50%); color: var(--mr-muted); display: flex; }
    .mr-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 10px 16px; border-bottom: 1px solid var(--mr-line); }
    .mr-chipbtn { padding: 5px 10px; border-radius: 999px; border: 1px solid var(--mr-line); background: var(--mr-card); color: var(--mr-muted); font: inherit; font-size: 12px; cursor: pointer; }
    .mr-chipbtn[aria-pressed="true"] { border-color: var(--mr-accent); background: var(--mr-accent-soft); color: var(--mr-accent-ink); font-weight: 600; }
    .mr-results { flex: 1; overflow-y: auto; padding: 10px 12px 16px; }
    .mr-result { padding: 12px 12px 10px; border-radius: 13px; border: 1px solid transparent; }
    .mr-result + .mr-result { border-top: 1px solid var(--mr-line); border-radius: 0; }
    .mr-result:hover { background: var(--mr-card); border-color: var(--mr-line); }
    .mr-result-head { display: flex; align-items: baseline; gap: 8px; }
    .mr-result-name { font-weight: 620; font-size: 14px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mr-result-owner { color: var(--mr-muted); font-size: 12px; flex: none; }
    .mr-result-desc { color: #4E4A40; font-size: 12.8px; margin-top: 5px; display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
    .mr-result-meta { display: flex; gap: 10px; align-items: center; color: var(--mr-muted); font-size: 11.8px; margin-top: 7px; flex-wrap: wrap; }
    .mr-result-actions { display: flex; gap: 6px; margin-top: 9px; flex-wrap: wrap; }
    .mr-empty { padding: 34px 20px; text-align: center; color: var(--mr-muted); font-size: 13px; }
    .mr-sec { margin-top: 10px; padding: 12px 14px; border-radius: 12px; background: var(--mr-card); border: 1px dashed var(--mr-line); font-size: 12.6px; }
    .mr-sec h4 { margin: 0 0 6px; font-size: 12.6px; display: flex; gap: 6px; align-items: center; }
    .mr-sec ul { margin: 6px 0 0; padding-left: 18px; color: #4E4A40; }
    .mr-sec li { margin: 3px 0; }
    .mr-sec .mr-fact { color: var(--mr-muted); }
    .mr-rel { border-left: 3px solid var(--mr-accent); }
    .mr-rel-head { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; }
    .mr-rel-ver { font-size: 16px; font-weight: 680; letter-spacing: -.01em; }
    .mr-rel-date { color: var(--mr-muted); font-size: 12.4px; }
    .mr-rel-sec { margin-top: 10px; }
    .mr-rel-sec-title { font-size: 12.6px; font-weight: 640; color: var(--mr-accent-ink); display: flex; gap: 6px; }
    .mr-rel-sec ul { margin: 4px 0 0; padding-left: 20px; color: #4E4A40; font-size: 12.8px; }
    .mr-rel-sec li { margin: 3px 0; }
    .mr-skel { border-radius: 10px; background: linear-gradient(90deg, #EFE9DE 25%, #F7F2E9 37%, #EFE9DE 63%); background-size: 400% 100%; animation: mr-shimmer 1.3s infinite linear; }
    .mr-spin { width: 15px; height: 15px; border-radius: 50%; border: 2px solid rgba(133,125,110,.3); border-top-color: var(--mr-accent); animation: mr-rot .7s linear infinite; display: inline-block; }
    .mr-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0 0 0 0); }
    .mr-nav-hidden { display: none !important; }
    @keyframes mr-fade { from { opacity: 0 } to { opacity: 1 } }
    @keyframes mr-rise { from { opacity: 0; transform: translateY(8px) scale(.99) } to { opacity: 1; transform: none } }
    @keyframes mr-shimmer { from { background-position: 100% 0 } to { background-position: -100% 0 } }
    @keyframes mr-rot { to { transform: rotate(360deg) } }
    .mr-noanim, .mr-noanim * { animation: none !important; transition: none !important; }
    `

    /* ------------------------------------------------------------------ */
    /* Состояние                                                          */
    /* ------------------------------------------------------------------ */

    const state = {
      settings: { ...FALLBACK_SETTINGS },
      meta: null,
      labels: {},
      hints: {},
      engines: {},
      providers: {},
      ready: {},
      levels: {},
      dict: new Map(),
      pending: new Set(),
      cacheLoaded: false,
      plugins: null,
      installed: null,
      index: null,
      synonyms: null,
      prefs: { cats: [], sort: 'relevance', query: '' },
      view: null,
      busy: 0,
      toastTimer: null,
      security: new Map(),
      changelog: new Map(),
      releases: null,
    }

    const ctxRef = { ctx: null }

    const loadPrefs = () => {
      try {
        const raw = window.localStorage.getItem(PREFS_KEY)
        if (raw) state.prefs = { ...state.prefs, ...JSON.parse(raw) }
      } catch {
        /* приватный режим — живём без сохранения фильтров */
      }
    }

    const savePrefs = () => {
      try {
        window.localStorage.setItem(PREFS_KEY, JSON.stringify(state.prefs))
      } catch {
        /* не критично */
      }
    }

    /* ------------------------------------------------------------------ */
    /* Данные с хоста                                                     */
    /* ------------------------------------------------------------------ */

    const loadHostData = async () => {
      const [cache, settingsPayload] = await Promise.all([
        request(API.cache).catch(() => ({ ok: false, body: null })),
        request(API.settings).catch(() => ({ ok: false, body: null })),
      ])
      if (cache.ok && cache.body) {
        for (const [source, target] of Object.entries(cache.body.descriptions ?? {})) {
          if (typeof target === 'string' && target.trim()) state.dict.set(source, target)
        }
        if (cache.body.settings) state.settings = { ...FALLBACK_SETTINGS, ...cache.body.settings }
      }
      const body = settingsPayload.body
      if (body) {
        if (body.settings) state.settings = { ...FALLBACK_SETTINGS, ...body.settings }
        state.meta = body
        state.labels = body.labels ?? {}
        state.hints = body.hints ?? {}
        state.engines = body.engines ?? {}
        state.providers = body.providers ?? {}
        state.ready = body.ready ?? {}
        state.levels = body.levels ?? {}
      }
      state.cacheLoaded = true
    }

    const saveSettings = async (patch) => {
      const { ok, body } = await postJson(API.settings, patch)
      if (ok && body?.settings) {
        state.settings = { ...state.settings, ...body.settings }
        state.meta = body
        state.ready = body.ready ?? state.ready
      }
      return ok
    }

    const clearCache = async () => {
      const { ok, body } = await postJson(API.clearCache, {})
      if (ok) {
        state.dict.clear()
        state.security.clear()
        state.changelog.clear()
        // Возвращаем кураторский словарь с хоста, иначе описания станут английскими.
        await loadHostData().catch(() => {})
        pump()
        toast(`Кэш очищен — удалено ${body?.removed ?? 0} переводов`)
      } else {
        toast('Не удалось очистить кэш', true)
      }
      return ok
    }

    /* ------------------------------------------------------------------ */
    /* Перевод (интерцепт рынка)                                          */
    /* ------------------------------------------------------------------ */

    const pump = async () => {
      if (state.busy > 0) return
      state.busy += 1
      try {
        while (state.pending.size) {
          const batch = [...state.pending].slice(0, BATCH)
          batch.forEach((text) => state.pending.delete(text))
          const { ok, body } = await postJson(API.translate, { texts: batch }).catch(() => ({ ok: false }))
          if (!ok) {
            // Не теряем строки: вернём в очередь и подождём следующего вызова pump().
            batch.forEach((text) => state.pending.add(text))
            break
          }
          for (const item of body?.items ?? []) {
            if (item?.src && typeof item.dst === 'string' && item.dst.trim()) state.dict.set(item.src, item.dst)
          }
        }
      } finally {
        state.busy -= 1
      }
    }

    const localize = (source) => {
      if (typeof source !== 'string' || !source.trim()) return null
      const translated = state.dict.get(source)
      if (translated) return translated
      if (state.settings.autoTranslate) state.pending.add(source)
      return null
    }

    const translateEntry = (entry) => {
      if (!entry || typeof entry !== 'object') return
      if (state.settings.descriptions && entry.description && typeof entry.description === 'object') {
        const translated = localize(entry.description.en)
        if (translated) entry.description.en = translated
      }
      if (state.settings.names) {
        for (const key of ['title', 'displayName']) {
          if (typeof entry[key] === 'string') entry[key] = localize(entry[key]) ?? entry[key]
        }
      }
      if (state.settings.capabilities) {
        for (const key of ['capabilities', 'capabilityRedLines']) {
          if (Array.isArray(entry[key])) entry[key] = entry[key].map((line) => (typeof line === 'string' ? localize(line) ?? line : line))
        }
      }
    }

    const translateRegistry = (payload) => {
      const registry = payload?.registry
      if (!registry) return payload
      if (Array.isArray(registry.plugins)) registry.plugins.forEach(translateEntry)
      if (state.settings.categories && registry.categories && typeof registry.categories === 'object') {
        for (const label of Object.values(registry.categories)) {
          if (label && typeof label === 'object' && typeof label.en === 'string') {
            const translated = localize(label.en)
            if (translated) label.en = translated
          }
        }
      }
      return payload
    }

    const translateInstalled = (payload) => {
      if (!payload || typeof payload !== 'object') return payload
      if (state.settings.descriptions && payload.descriptions && typeof payload.descriptions === 'object') {
        for (const [name, source] of Object.entries(payload.descriptions)) {
          const translated = localize(source)
          if (translated) payload.descriptions[name] = translated
        }
      }
      if (payload.bundles && typeof payload.bundles === 'object' && !Array.isArray(payload.bundles)) {
        for (const value of Object.values(payload.bundles)) translateEntry(value)
      }
      return payload
    }

    const installInterception = () => {
      const original = window.fetch
      if (!original) return () => {}

      const wrapped = async function (input, init) {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input?.url ?? ''
        const response = await original.call(window, input, init)
        if (!/\/dsh-market\/(registry|installed)\b/.test(url)) return response
        try {
          const text = await response.clone().text()
          if (!text) return response
          const payload = JSON.parse(text)
          const translated = url.includes('/installed') ? translateInstalled(payload) : translateRegistry(payload)
          rememberRegistry(translated)
          pump()
          const headers = new Headers(response.headers)
          // Тело мы отдаём в plain-виде: снимаем заголовки сжатия и старую длину.
          headers.delete('content-encoding')
          headers.delete('content-length')
          return new Response(JSON.stringify(translated), {
            status: response.status,
            statusText: response.statusText,
            headers,
          })
        } catch {
          return response
        }
      }

      window.fetch = wrapped
      return () => {
        if (window.fetch === wrapped) window.fetch = original
      }
    }

    const rememberRegistry = (payload) => {
      const plugins = payload?.registry?.plugins ?? payload?.plugins
      if (Array.isArray(plugins) && plugins.length) {
        state.plugins = plugins
        state.index = null
      }
      const installed = payload?.installed
      if (Array.isArray(installed)) state.installed = new Set(installed.map((item) => (typeof item === 'string' ? item : item?.name)).filter(Boolean))
    }

    /* ------------------------------------------------------------------ */
    /* Поиск                                                              */
    /* ------------------------------------------------------------------ */

    const loadSynonyms = async () => {
      if (state.synonyms) return state.synonyms
      const { ok, body } = await request(API.searchData).catch(() => ({ ok: false }))
      state.synonyms = ok && body ? body : { groups: [], categories: [] }
      return state.synonyms
    }

    const ensureRegistry = async () => {
      if (state.plugins?.length) return state.plugins
      const { ok, body } = await request('/dsh-market/registry').catch(() => ({ ok: false }))
      if (ok) rememberRegistry(body)
      return state.plugins ?? []
    }

    const ensureInstalled = async () => {
      if (state.installed) return state.installed
      const { ok, body } = await request('/dsh-market/installed').catch(() => ({ ok: false }))
      if (ok && Array.isArray(body?.installed)) {
        state.installed = new Set(body.installed.map((item) => (typeof item === 'string' ? item : item?.name)).filter(Boolean))
      }
      return state.installed ?? new Set()
    }

    const categoryOf = (doc, categories) => {
      const cats = []
      for (const category of categories) {
        const haystack = doc.haystack
        if ([...(category.en ?? []), ...(category.ru ?? [])].some((word) => haystack.includes(normalize(word)))) {
          cats.push(category)
          if (cats.length >= 2) break
        }
      }
      return cats
    }

    const buildIndex = async () => {
      if (state.index) return state.index
      const [plugins, synonyms] = await Promise.all([ensureRegistry(), loadSynonyms()])
      const categories = synonyms.categories ?? []
      state.index = plugins.map((plugin) => {
        const ru = plugin.description?.ru ?? ''
        const en = plugin.description?.en ?? ''
        const zh = plugin.description?.zh ?? ''
        const categoriesText = Array.isArray(plugin.category) ? plugin.category.join(' ') : ''
        const capabilities = [...(plugin.capabilities ?? []), ...(plugin.capabilityRedLines ?? [])].join(' ')
        const doc = {
          plugin,
          name: normalize(`${plugin.name ?? ''} ${plugin.title ?? ''}`),
          rawName: plugin.name ?? plugin.title ?? '?',
          owner: plugin.owner ?? '',
          desc: normalize(`${ru} ${en} ${zh}`),
          ruDesc: ru || en || zh,
          haystack: normalize(`${plugin.name ?? ''} ${ru} ${en} ${zh} ${categoriesText} ${capabilities}`),
          stars: Number(plugin.stars) || 0,
          downloads: Number(plugin.downloads) || 0,
          version: plugin.version ?? '',
          url: plugin.url ?? plugin.page ?? '',
          page: plugin.page ?? plugin.url ?? '',
        }
        doc.cats = categoryOf(doc, categories)
        return doc
      })
      return state.index
    }

    const expandTokens = (tokens, synonyms) => {
      const groups = synonyms.groups ?? []
      return tokens.map((token) => {
        const set = new Set([token])
        for (const group of groups) {
          const all = [...(group.en ?? []), ...(group.ru ?? [])].map(normalize)
          const hit = all.some((term) => term === token || term.split(' ').includes(token) || (token.length >= 4 && term.length >= 4 && (term.startsWith(token) || token.startsWith(term))))
          if (hit) all.forEach((term) => set.add(term))
        }
        return set
      })
    }

    const search = async (query, categoryIds, sort) => {
      const index = await buildIndex()
      const synonyms = state.synonyms ?? { groups: [], categories: [] }
      const normalizedQuery = normalize(query)
      const tokens = normalizedQuery
        .split(' ')
        .filter((token) => (token && token.length > 1 || /\d/.test(token)) && !STOPWORDS.has(token))
      if (!/[\p{L}\p{N}]/u.test(normalizedQuery)) return []
      const expanded = state.settings.searchRu && state.settings.searchSynonyms ? expandTokens(tokens, synonyms) : tokens.map((token) => new Set([token]))
      const wanted = new Set(categoryIds ?? [])
      const results = []

      for (const doc of index) {
        if (wanted.size && !doc.cats.some((category) => wanted.has(category.id))) continue
        let score = 0
        let matched = true
        for (let position = 0; position < tokens.length; position += 1) {
          const terms = expanded[position]
          let best = 0
          for (const term of terms) {
            const weight = term === tokens[position] ? 1 : 0.55
            if (wordStart(doc.name, term)) best = Math.max(best, 13 * weight)
            else if (wordStart(doc.haystack, term)) best = Math.max(best, 4.5 * weight)
            else {
              const stem = stemRu(term)
              if (stem !== term && wordStart(doc.haystack, stem)) best = Math.max(best, 3.2 * weight)
            }
          }
          if (best === 0) {
            matched = false
            break
          }
          score += best
        }
        if (!matched) continue
        if (normalizedQuery && doc.name.includes(normalizedQuery)) score += 22
        if (normalizedQuery && doc.desc.includes(normalizedQuery)) score += 6
        score += Math.min(5, Math.log10(1 + doc.stars + doc.downloads / 10) * 1.6)
        if (!tokens.length) score += Math.min(3, doc.stars / 200)
        results.push({ doc, score, matchedTerms: [...new Set([...expanded].flatMap((set) => [...set]))].filter((term) => term.length > 1 && wordStart(doc.haystack, term)) })
      }

      results.sort((a, b) => (sort === 'stars' ? b.doc.stars - a.doc.stars || b.score - a.score : sort === 'new' ? b.score - a.score : b.score - a.score || b.doc.stars - a.doc.stars))
      return results.slice(0, 80)
    }

    /* ------------------------------------------------------------------ */
    /* Мелкие UI-примитивы                                                */
    /* ------------------------------------------------------------------ */

    const toast = (message, bad = false) => {
      document.querySelectorAll('.mr-toast').forEach((node) => node.remove())
      const node = el('div', { class: `mr-toast mr-scope${bad ? ' mr-toast--bad' : ''}`, role: 'status', text: message })
      document.body.appendChild(node)
      clearTimeout(state.toastTimer)
      state.toastTimer = setTimeout(() => node.remove(), 3600)
    }

    const spinner = () => el('span', { class: 'mr-spin', 'aria-hidden': 'true' })

    const toggle = (checked, onChange, label) => {
      const button = el('button', { class: 'mr-switch', type: 'button', role: 'switch', 'aria-checked': checked ? 'true' : 'false', 'aria-label': label ?? 'Переключатель' })
      button.addEventListener('click', () => {
        const next = button.getAttribute('aria-checked') !== 'true'
        button.setAttribute('aria-checked', next ? 'true' : 'false')
        onChange(next)
      })
      return button
    }

    const switchRow = (title, hint, key) => {
      const checked = Boolean(state.settings[key])
      return el(
        'div',
        { class: 'mr-row' },
        el('div', { class: 'mr-row-main' },
          el('div', { class: 'mr-row-name', text: title }),
          hint ? el('div', { class: 'mr-row-hint', text: hint }) : null),
        toggle(checked, async (next) => {
          state.settings[key] = next
          const ok = await saveSettings({ [key]: next })
          if (!ok) toast('Не удалось сохранить настройку', true)
        }, title),
      )
    }

    const field = (label, control, hint) =>
      el('div', { class: 'mr-field' }, el('label', { text: label }), control, hint ? el('div', { class: 'mr-hint', text: hint }) : null)

    const badge = (kind, text) => el('span', { class: `mr-badge mr-badge--${kind}`, text })

    const highlight = (text, terms) => {
      const fragment = document.createDocumentFragment()
      if (!terms?.length) {
        fragment.append(document.createTextNode(text))
        return fragment
      }
      const sorted = [...terms].sort((a, b) => b.length - a.length).filter((term) => term.length > 1)
      const pattern = new RegExp(`(${sorted.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`, 'gi')
      let last = 0
      for (const match of text.matchAll(pattern)) {
        if (match.index > last) fragment.append(document.createTextNode(text.slice(last, match.index)))
        fragment.append(el('mark', { class: 'mr-mark', text: match[0] }))
        last = match.index + match[0].length
      }
      if (last < text.length) fragment.append(document.createTextNode(text.slice(last)))
      return fragment
    }

    const closeOverlay = () => {
      if (state.view?.close) state.view.close()
      state.view = null
    }

    // Модалка живёт в собственном Shadow DOM: глобальные стили приложения
    // (тёмная тема, фиолетовые акценты, сбросы кнопок и полей) до неё не
    // достают, поэтому кремовая палитра Claude рендерится такой, какой
    // задумана, а не «белой с фиолетовым». Но если в конкретном окне Shadow
    // DOM не отрисовался (Electron/WebView иногда ведут себя странно), тот же
    // узел монтируется в обычный DOM с нашим же CSS — иначе пользователь
    // нажимает «Настройки» и не видит ничего.
    const mountOverlayNode = (node, useShadow) => {
      const host = document.createElement('div')
      host.setAttribute('data-market-ru-overlay', '1')
      host.style.cssText = 'position:fixed;inset:0;z-index:2147483000;'
      const scope = el('div', { class: `mr-scope${state.settings.animations ? '' : ' mr-noanim'}` }, node)
      if (useShadow) {
        const shadow = host.attachShadow({ mode: 'open' })
        try {
          const sheet = new CSSStyleSheet()
          sheet.replaceSync(CSS)
          shadow.adoptedStyleSheets = [sheet]
        } catch {
          const fallbackStyle = document.createElement('style')
          fallbackStyle.textContent = CSS
          shadow.appendChild(fallbackStyle)
        }
        // Внутри Shadow DOM :root не матчится, поэтому переменные палитры
        // объявляет сам .mr-scope (селектор `:root, .mr-scope` в CSS).
        shadow.appendChild(scope)
      } else {
        installStyle()
        host.appendChild(scope)
      }
      document.body.appendChild(host)
      return { host, scope }
    }

    const showOverlay = (node) => {
      closeOverlay()
      const previousFocus = document.activeElement
      let mounted = null
      try {
        mounted = mountOverlayNode(node, true)
      } catch (error) {
        console.error('[market-ru] shadow overlay failed, using light DOM', error)
      }
      // Проверяем, что окно реально отрисовалось, и при нулевом размере
      // пересобираем его в обычном DOM — настройки должны открываться всегда.
      if (!mounted || mounted.host.getBoundingClientRect().width < 2) {
        mounted?.host.remove()
        mounted = mountOverlayNode(node, false)
      }
      const { host, scope } = mounted
      // Иногда окно отрисовывается, но оказывается под слоем приложения
      // (портал, top-layer, stacking context). В этом случае поднимаем его
      // на самый верх и перевешиваем в конец документа.
      const coversPoint = (element) => {
        if (!element) return false
        if (element === host || host.contains(element)) return true
        try {
          return element.getRootNode?.()?.host === host
        } catch {
          return false
        }
      }
      const ensureOnTop = () => {
        const rect = host.getBoundingClientRect()
        if (rect.width < 2) return false
        const x = rect.left + rect.width / 2
        const y = rect.top + Math.min(120, rect.height / 2)
        if (coversPoint(document.elementFromPoint(x, y))) return true
        host.style.zIndex = '2147483647'
        if (document.documentElement.lastElementChild !== host) document.documentElement.appendChild(host)
        return coversPoint(document.elementFromPoint(x, y))
      }
      if (!ensureOnTop()) console.error('[market-ru] overlay may be occluded')
      // Начальный фокус внутрь диалога, чтобы Tab не уходил под затемнение.
      const focusable = scope.querySelector('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])')
      focusable?.focus?.()
      const onKey = (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          closeOverlay()
        }
      }
      window.addEventListener('keydown', onKey)
      state.view = {
        node: host,
        close: () => {
          window.removeEventListener('keydown', onKey)
          host.remove()
          previousFocus?.focus?.()
        },
      }
      return state.view
    }

    /* ------------------------------------------------------------------ */
    /* Модальное окно настроек                                            */
    /* ------------------------------------------------------------------ */

    const tabButtons = () => {
      const items = [
        { id: 'translate', emoji: '🌍', label: 'Перевод' },
        { id: 'interface', emoji: '🎨', label: 'Интерфейс' },
        { id: 'search', emoji: '🔎', label: 'Поиск' },
        { id: 'security', emoji: '🛡️', label: 'Безопасность' },
        { id: 'releases', emoji: '🚀', label: 'Релизы' },
        { id: 'more', emoji: '⚙️', label: 'Дополнительно' },
      ]
      return items
    }

    const viewSettings = (initialTab = 'translate', options = {}) => {
      let tab = initialTab
      const content = el('div', { class: 'mr-content' })
      const tabList = el('div', { class: 'mr-tabs', role: 'tablist', 'aria-label': 'Разделы настроек' })
      const status = el('div', { class: 'mr-status', role: 'status' })
      const footer = el('div', { class: 'mr-foot' },
        status,
        el('button', { class: 'mr-btn mr-btn--ghost', type: 'button', text: 'Закрыть', onclick: () => closeOverlay() }))

      const render = async () => {
        tabList.replaceChildren(...tabButtons().map((item) =>
          el('button', {
            class: 'mr-tab', type: 'button', role: 'tab', 'aria-selected': item.id === tab ? 'true' : 'false',
            onclick: () => {
              tab = item.id
              render()
            },
          }, el('em', { text: item.emoji }), el('span', { text: item.label }))))
        content.replaceChildren(el('div', { class: 'mr-empty' }, spinner(), ' Загрузка…'))
        try {
          const builder = {
            translate: viewTranslateTab,
            interface: viewInterfaceTab,
            search: viewSearchTab,
            security: viewSecurityTab,
            releases: viewReleasesTab,
            more: viewMoreTab,
          }[tab]
          const node = await builder(status)
          content.replaceChildren(node)
        } catch (error) {
          content.replaceChildren(el('div', { class: 'mr-empty', text: `Не удалось загрузить раздел: ${String(error?.message ?? error)}` }))
        }
      }

      const shell = el('div', { class: options.inline ? 'mr-shell mr-shell--inline' : 'mr-shell', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Русификация и поиск Plugin Market' },
        el('div', { class: 'mr-head' },
          el('div', { class: 'mr-logo' }, svgIcon(20)),
          el('div', { class: 'mr-head-titles' },
            el('div', { class: 'mr-head-title', text: 'Русификация и поиск' }),
            el('div', { class: 'mr-head-sub', text: state.meta?.version ? `DSH Market RU v${state.meta.version} · данные в вашем профиле` : 'Русский интерфейс, поиск и проверки для Plugin Market' })),
          el('span', { class: 'mr-chip', text: `v${state.meta?.version ?? '2.0.0'}` }),
          el('button', { class: 'mr-iconbtn', type: 'button', 'aria-label': 'Закрыть', html: '&times;', onclick: () => closeOverlay() })),
        el('div', { class: 'mr-body' }, tabList, content),
        footer)

      if (options.inline && options.host) {
        // Встроенный режим: панель живёт внутри раздела «Настройки», без затемнения и без кнопок «Закрыть».
        shell.querySelector('.mr-iconbtn')?.remove()
        shell.querySelector('.mr-foot')?.remove()
        options.host.replaceChildren(el('div', { class: 'mr-scope' }, shell))
      } else {
        const backdrop = el('div', { class: 'mr-backdrop', role: 'presentation' }, shell)
        backdrop.addEventListener('mousedown', (event) => {
          if (event.target === backdrop) closeOverlay()
        })
        showOverlay(backdrop)
      }
      viewSettings.setStatus = (text, kind) => {
        status.textContent = text ?? ''
        status.className = `mr-status${kind ? ` mr-status--${kind}` : ''}`
      }
      render()
    }

    const viewTranslateTab = async () => {
      const wrap = el('div', {})
      wrap.append(
        el('h2', { text: 'Перевод' }),
        el('p', { class: 'mr-lead', text: 'Основной переводчик, резервная цепочка и кэш. Настройки сохраняются сразу — переустанавливать плагин не нужно.' }),
      )

      const engineSelect = el('select', { class: 'mr-select' },
        ...Object.entries(state.engines).map(([id, label]) => el('option', { value: id, text: label, selected: id === state.settings.engine })))
      engineSelect.value = state.settings.engine in state.engines ? state.settings.engine : 'google'
      engineSelect.addEventListener('change', async () => {
        state.settings.engine = engineSelect.value
        const fallbacks = (state.settings.fallbacks ?? []).filter((id) => id !== engineSelect.value)
        await saveSettings({ engine: engineSelect.value, fallbacks })
        toast(`Основной переводчик: ${state.engines[engineSelect.value] ?? engineSelect.value}`)
        viewSettings.setStatus('Сохранено', 'ok')
      })
      wrap.append(el('div', { class: 'mr-card' },
        el('div', { class: 'mr-card-title', text: 'Основной переводчик' }),
        el('div', { class: 'mr-card-hint', text: 'С него начинается любая попытка перевода.' }),
        field('Переводчик', engineSelect)))

      wrap.append(switchRow(state.labels.autoTranslate ?? 'Переводить новые строки на лету', state.hints.autoTranslate, 'autoTranslate'))
      wrap.append(switchRow(state.labels.polish ?? 'Причёсывать текст', state.hints.polish, 'polish'))

      // Резервная цепочка
      const chainCard = el('div', { class: 'mr-card' })
      const chainBox = el('div', {})
      chainCard.append(
        el('div', { class: 'mr-card-title', text: 'Резервные переводчики' }),
        el('div', { class: 'mr-card-hint', text: state.hints.fallbacks ?? 'Если основной не ответил, перевод идёт по этому списку сверху вниз.' }),
        chainBox,
      )
      const renderChain = () => {
        chainBox.replaceChildren()
        const fallbacks = (state.settings.fallbacks ?? []).filter((id) => id !== state.settings.engine)
        if (!fallbacks.length) chainBox.append(el('div', { class: 'mr-empty', style: { padding: '14px 0' }, text: 'Резервных переводчиков нет — при ошибке основного перевод просто не выполнится.' }))
        fallbacks.forEach((id, position) => {
          const row = el('div', { class: 'mr-row' },
            el('div', { class: 'mr-row-main' },
              el('div', { class: 'mr-row-name', text: `${position + 1}. ${state.engines[id] ?? id}` }),
              el('div', { class: 'mr-row-hint', text: state.providers[id]?.note ?? '' })),
            el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: '↑', title: 'Выше', onclick: async () => {
              const list = [...fallbacks]
              if (position === 0) return
              ;[list[position - 1], list[position]] = [list[position], list[position - 1]]
              state.settings.fallbacks = list
              await saveSettings({ fallbacks: list })
              renderChain()
            } }),
            el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: '↓', title: 'Ниже', onclick: async () => {
              const list = [...fallbacks]
              if (position === list.length - 1) return
              ;[list[position + 1], list[position]] = [list[position], list[position + 1]]
              state.settings.fallbacks = list
              await saveSettings({ fallbacks: list })
              renderChain()
            } }),
            el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: '✕', title: 'Убрать из резерва', onclick: async () => {
              const list = fallbacks.filter((item) => item !== id)
              state.settings.fallbacks = list
              await saveSettings({ fallbacks: list })
              renderChain()
            } }))
          chainBox.append(row)
        })
        const available = Object.keys(state.engines).filter((id) => id !== state.settings.engine && !fallbacks.includes(id))
        if (available.length) {
          const add = el('select', { class: 'mr-select', style: { maxWidth: '100%' } }, el('option', { value: '', text: '+ Добавить резервный переводчик' }),
            ...available.map((id) => el('option', { value: id, text: state.engines[id] })))
          add.addEventListener('change', async () => {
            if (!add.value) return
            const list = [...(state.settings.fallbacks ?? []), add.value].slice(0, 6)
            state.settings.fallbacks = list
            await saveSettings({ fallbacks: list })
            renderChain()
          })
          chainBox.append(el('div', { style: { marginTop: '10px' } }, add))
        }
      }
      renderChain()
      wrap.append(chainCard)

      // Настройка провайдеров
      const providersCard = el('div', { class: 'mr-card' },
        el('div', { class: 'mr-card-title', text: 'Подключение переводчиков' }),
        el('div', { class: 'mr-card-hint', text: 'Ключи хранятся только в файле профиля на твоём компьютере. Проверка ходит в сервис с реальным коротким запросом.' }))
      const providerBox = el('div', {})
      providersCard.append(providerBox)

      for (const [id, meta] of Object.entries(state.providers)) {
        const card = el('div', { class: 'mr-card', style: { marginTop: '12px', background: 'var(--mr-card-soft)' } })
        const ready = state.ready?.[id]
        card.append(el('div', { class: 'mr-card-title' }, el('span', { text: meta.short ?? meta.label ?? id }), ready ? badge('ok', 'готов') : badge('muted', 'не настроен')))
        card.append(el('div', { class: 'mr-card-hint', text: meta.note ?? '' }))
        for (const item of meta.fields ?? []) {
          const input = el('input', { class: 'mr-input', type: item.type === 'password' ? 'password' : 'text', placeholder: item.placeholder ?? '', value: state.settings.providers?.[id]?.[item.key] ?? '' })
          input.addEventListener('input', () => {
            state.settings.providers = state.settings.providers ?? {}
            state.settings.providers[id] = { ...(state.settings.providers[id] ?? {}), [item.key]: input.value }
          })
          input.addEventListener('change', async () => {
            const { ok, body } = await postJson(API.settings, { providers: state.settings.providers })
            if (ok && body) {
              state.settings = { ...state.settings, ...body.settings }
              state.ready = body.ready ?? state.ready
            }
          })
          card.append(field(item.label, input))
        }
        const testRow = el('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', marginTop: '8px' } })
        const result = el('span', { class: 'mr-card-hint' })
        const testButton = el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: 'Проверить сервис' })
        testButton.addEventListener('click', async () => {
          testButton.disabled = true
          result.replaceChildren(spinner(), ' Проверяю…')
          const { ok, body } = await postJson(API.engineTest, { id, config: state.settings.providers?.[id] ?? {} }).catch(() => ({ ok: false }))
          result.textContent = ok ? (body?.ok ? `Работает (${body.ms ?? '?'} мс): «${body.sample ?? ''}»` : `Не работает: ${body?.error ?? 'ошибка'}`) : 'Не удалось проверить'
          testButton.disabled = false
        })
        testRow.append(testButton, result)
        card.append(testRow)
        providerBox.append(card)
      }
      wrap.append(providersCard)

      // Кэш
      const statsLine = el('div', { class: 'mr-card-hint' })
      const cacheCard = el('div', { class: 'mr-card' },
        el('div', { class: 'mr-card-title', text: 'Кэш переводов' }),
        statsLine)
      const reset = el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: 'Очистить кэш' })
      reset.addEventListener('click', async () => {
        reset.disabled = true
        await clearCache()
        reset.disabled = false
        await refreshStats()
      })
      cacheCard.append(el('div', { style: { marginTop: '10px' } }, reset))
      const refreshStats = async () => {
        const { ok, body } = await request(API.stats).catch(() => ({ ok: false }))
        statsLine.textContent = ok && body
          ? `Заранее переведено: ${fmtNumber(body.bundled)} строк, выучено на лету: ${fmtNumber(body.learned)}. Запросов: ${fmtNumber(body.requests)}, из кэша: ${fmtNumber(body.hits)}.`
          : 'Статистика недоступна.'
      }
      await refreshStats()
      wrap.append(cacheCard)
      return wrap
    }

    const viewInterfaceTab = async () => {
      const wrap = el('div', {})
      wrap.append(
        el('h2', { text: 'Интерфейс' }),
        el('p', { class: 'mr-lead', text: 'Что именно переводить в карточках и подписях Plugin Market. Имена пакетов по умолчанию остаются оригинальными.' }),
      )
      const card = el('div', { class: 'mr-card' })
      for (const key of ['descriptions', 'categories', 'capabilities', 'names']) {
        card.append(switchRow(state.labels[key] ?? key, state.hints[key], key))
      }
      wrap.append(card)

      const autoCard = el('div', { class: 'mr-card' },
        el('div', { class: 'mr-card-title', text: 'Язык интерфейса' }))
      const autoChecked = state.settings.autoLocale !== false
      autoCard.append(el('div', { class: 'mr-row' },
        el('div', { class: 'mr-row-main' },
          el('div', { class: 'mr-row-name', text: 'Включить русский язык DSH' }),
          el('div', { class: 'mr-row-hint', text: 'Если интерфейс на английском, плагин один раз попробует переключить locale на ru. Работает только там, где DSH поддерживает русскую локаль.' })),
        toggle(autoChecked, async (next) => {
          state.settings.autoLocale = next
          await saveSettings({ autoLocale: next })
          if (next) applyAutoLocale(true)
        }, 'Русский язык DSH')))
      wrap.append(autoCard)
      wrap.append(switchRow('Анимации интерфейса', 'Плавные появления панелей и карточек. Выключите, если интерфейс тормозит.', 'animations'))
      return wrap
    }

    const viewSearchTab = async () => {
      const wrap = el('div', {})
      wrap.append(
        el('h2', { text: 'Поиск' }),
        el('p', { class: 'mr-lead', text: 'Русские запросы находят плагины по английским описаниям: «генерация изображений» → image generation, text-to-image, AI image generator.' }),
      )
      const card = el('div', { class: 'mr-card' },
        switchRow(state.labels.searchRu ?? 'Русскоязычный поиск', state.hints.searchRu, 'searchRu'),
        switchRow(state.labels.searchSynonyms ?? 'Искать по синонимам', state.hints.searchSynonyms, 'searchSynonyms'),
        switchRow(state.labels.searchHighlight ?? 'Подсвечивать совпадения', state.hints.searchHighlight, 'searchHighlight'))
      wrap.append(card)

      const info = el('div', { class: 'mr-card' })
      const stats = await request(API.stats).catch(() => ({ ok: false }))
      const synonyms = await loadSynonyms().catch(() => null)
      info.append(
        el('div', { class: 'mr-card-title', text: 'Словари' }),
        el('div', { class: 'mr-card-hint', text: `Групп синонимов: ${synonyms?.groups?.length ?? 0}. Поисковых категорий: ${synonyms?.categories?.length ?? 0}. Переведённых строк: ${fmtNumber(stats.body?.bundled ?? 0)} (пакет) + ${fmtNumber(stats.body?.learned ?? 0)} (выучено).` }),
        el('div', { class: 'mr-card-hint', text: 'Поиск считается прямо в браузере по кэшу каталога, без обращения к внешним моделям.' }),
        el('div', { style: { marginTop: '10px' } },
          el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: 'Открыть поиск по-русски', onclick: () => { closeOverlay(); openSearch() } })))
      wrap.append(info)
      return wrap
    }

    const viewSecurityTab = async () => {
      const wrap = el('div', {})
      wrap.append(
        el('h2', { text: 'Безопасность' }),
        el('p', { class: 'mr-lead', text: 'Статический разбор метаданных и исходников: скрипты, процессы, сеть, файлы, ключи. Это помощник для решения, а не заключение об отсутствии угроз.' }),
      )
      const card = el('div', { class: 'mr-card' },
        switchRow(state.labels.security ?? 'Анализировать безопасность плагинов', state.hints.security, 'security'),
        switchRow(state.labels.securityBadges ?? 'Показывать отметку риска в результатах поиска', state.hints.securityBadges, 'securityBadges'))
      wrap.append(card)

      const legend = el('div', { class: 'mr-card' }, el('div', { class: 'mr-card-title', text: 'Уровни предупреждений' }))
      for (const [id, level] of Object.entries(state.levels)) {
        legend.append(el('div', { class: 'mr-row' },
          el('div', { class: 'mr-row-main' },
            el('div', { class: 'mr-row-name', text: `${level.emoji ?? ''} ${level.label ?? id}` }),
            el('div', { class: 'mr-row-hint', text: level.hint ?? '' }))))
      }
      wrap.append(legend)

      wrap.append(el('div', { class: 'mr-card' },
        el('div', { class: 'mr-card-title', text: 'Ограничения проверки' }),
        el('ul', { style: { margin: '8px 0 0', paddingLeft: '18px', color: '#4E4A40' } },
          el('li', { text: 'Проверяются метаданные реестра и несколько файлов с GitHub, а не весь код.' }),
          el('li', { text: 'Отсутствие предупреждений не гарантирует безопасность: опасный код может быть в зависимостях.' }),
          el('li', { text: 'Если исходники недоступны, уровень будет «недостаточно данных», а не «безопасно».' }))))
      return wrap
    }

    const viewReleasesTab = async () => {
      const wrap = el('div', {})
      wrap.append(el('h2', { text: 'Релизы' }), el('p', { class: 'mr-lead', text: 'Что менялось в плагине — из файла CHANGELOG.md этой же версии.' }))
      if (!state.releases) {
        const { ok, body } = await request(API.releases).catch(() => ({ ok: false }))
        if (ok && body) state.releases = body
      }
      const releases = state.releases?.releases ?? []
      if (!releases.length) {
        wrap.append(el('div', { class: 'mr-empty', text: 'История изменений недоступна: CHANGELOG.md не найден в установленном бандле.' }))
        return wrap
      }
      releases.forEach((release, index) => {
        const card = el('div', { class: 'mr-card mr-rel' })
        card.append(el('div', { class: 'mr-rel-head' },
          el('span', { class: 'mr-rel-ver', text: `v${release.version}` }),
          release.date ? el('span', { class: 'mr-rel-date', text: release.date }) : null,
          index === 0 ? badge('ok', 'установлено') : null))
        for (const section of release.sections ?? []) {
          if (!section.items?.length) continue
          const block = el('div', { class: 'mr-rel-sec' },
            el('div', { class: 'mr-rel-sec-title', text: `${section.emoji ?? ''} ${section.label ?? section.kind ?? ''}` }),
            el('ul', {}, ...section.items.map((item) => el('li', { text: item }))))
          card.append(block)
        }
        wrap.append(card)
      })
      return wrap
    }

    const viewMoreTab = async () => {
      const wrap = el('div', {})
      wrap.append(el('h2', { text: 'Дополнительно' }), el('p', { class: 'mr-lead', text: 'Статистика, проверка обновлений и сброс настроек.' }))

      const statsCard = el('div', { class: 'mr-card' },
        el('div', { class: 'mr-card-title', text: 'Статистика' }),
        el('div', { class: 'mr-card-hint', id: 'mr-stats-line', text: 'Считаю…' }))
      wrap.append(statsCard)

      const updateCard = el('div', { class: 'mr-card' },
        el('div', { class: 'mr-card-title', text: 'Обновления' }),
        el('div', { class: 'mr-card-hint', id: 'mr-update-line', text: 'Проверяю последнюю версию…' }))
      const checkButton = el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: 'Проверить ещё раз' })
      checkButton.addEventListener('click', () => { state.releases = null; runUpdateCheck(true) })
      updateCard.append(el('div', { style: { marginTop: '10px' } }, checkButton))
      wrap.append(updateCard)

      const resetCard = el('div', { class: 'mr-card' },
        el('div', { class: 'mr-card-title', text: 'Сброс' }),
        el('div', { class: 'mr-card-hint', text: 'Вернуть все настройки к значениям по умолчанию. Кэш переводов при этом не удаляется.' }))
      const reset = el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: 'Сбросить настройки' })
      reset.addEventListener('click', async () => {
        if (!window.confirm('Вернуть настройки русификации к значениям по умолчанию?')) return
        const ok = await saveSettings({ reset: true })
        if (ok) {
          state.settings = { ...FALLBACK_SETTINGS }
          toast('Настройки сброшены')
          viewSettings.setStatus('Сброшено', 'ok')
        } else toast('Не удалось сбросить настройки', true)
      })
      resetCard.append(el('div', { style: { marginTop: '10px' } }, reset))
      wrap.append(resetCard)

      wrap.append(el('div', { class: 'mr-card' },
        el('div', { class: 'mr-card-title', text: 'Ссылки' }),
        el('div', { class: 'mr-card-hint' }, 'Репозиторий: ', el('a', { href: 'https://github.com/Sonnet360/dsh-market-ru', target: '_blank', rel: 'noreferrer noopener', text: 'github.com/Sonnet360/dsh-market-ru', style: { color: 'var(--mr-accent-ink)' } })),
        el('div', { class: 'mr-card-hint', style: { marginTop: '4px' } }, 'Ошибки и идеи: ', el('a', { href: 'https://github.com/Sonnet360/dsh-market-ru/issues', target: '_blank', rel: 'noreferrer noopener', text: 'issues', style: { color: 'var(--mr-accent-ink)' } }))))

      // Асинхронное наполнение
      request(API.stats).then(({ ok, body }) => {
        const line = wrap.querySelector('#mr-stats-line')
        if (!line) return
        line.textContent = ok && body
          ? `Словарь: ${fmtNumber(body.bundled)} строк в пакете, ${fmtNumber(body.learned)} выучено. Запросов перевода: ${fmtNumber(body.requests)}, попаданий в кэш: ${fmtNumber(body.hits)}, ошибок: ${fmtNumber(body.failures)}. Основной переводчик: ${state.engines[body.engine] ?? body.engine}.`
          : 'Статистика недоступна.'
      }).catch(() => {})
      runUpdateCheck()
      return wrap
    }

    const runUpdateCheck = async () => {
      const { ok, body } = await request(API.update).catch(() => ({ ok: false }))
      const line = document.querySelector('#mr-update-line')
      if (!line) return
      if (!ok || !body) {
        line.textContent = 'Не удалось проверить обновления — GitHub недоступен.'
        return
      }
      if (body.updateAvailable) {
        line.replaceChildren(`Доступна новая версия ${body.latest?.tag ?? ''} (у тебя v${body.current}). `,
          el('a', { href: body.latest?.url ?? 'https://github.com/Sonnet360/dsh-market-ru/releases', target: '_blank', rel: 'noreferrer noopener', text: 'Открыть релиз', style: { color: 'var(--mr-accent-ink)' } }))
      } else if (body.latest?.tag) {
        line.textContent = `Установлена последняя версия v${body.current}.`
      } else {
        line.textContent = `Установлена v${body.current}; релизы на GitHub не найдены.`
      }
    }

    /* ------------------------------------------------------------------ */
    /* Панель поиска                                                      */
    /* ------------------------------------------------------------------ */

    const riskBadge = (doc) => {
      if (!state.settings.securityBadges) return null
      const report = state.security.get(doc.rawName)
      if (!report) return null
      const kind = report.level === 'dangerous' ? 'bad' : report.level === 'attention' ? 'warn' : report.level === 'unknown' ? 'muted' : 'ok'
      return el('span', { class: `mr-badge mr-badge--${kind}`, title: report.label ?? '', text: `${report.emoji ?? ''} ${report.label ?? ''}` })
    }

    const fillChips = (box, runSearch) => {
      box.replaceChildren()
      const categories = state.synonyms?.categories ?? []
      const chosen = new Set(state.prefs.cats ?? [])
      for (const category of categories) {
        const chip = el('button', { class: 'mr-chipbtn', type: 'button', 'aria-pressed': chosen.has(category.id) ? 'true' : 'false', text: `${category.emoji ?? ''} ${category.label}` })
        chip.addEventListener('click', () => {
          if (chosen.has(category.id)) chosen.delete(category.id)
          else chosen.add(category.id)
          chip.setAttribute('aria-pressed', chosen.has(category.id) ? 'true' : 'false')
          state.prefs.cats = [...chosen]
          savePrefs()
          runSearch()
        })
        box.append(chip)
      }
      if (chosen.size) {
        const reset = el('button', { class: 'mr-chipbtn', type: 'button', text: '✕ Сбросить фильтры' })
        reset.addEventListener('click', () => {
          state.prefs.cats = []
          savePrefs()
          fillChips(box, runSearch)
          runSearch()
        })
        box.append(reset)
      }
      return box
    }

    const openSearch = async () => {
      const panel = el('div', { class: 'mr-panel mr-scope', role: 'dialog', 'aria-label': 'Русский поиск по плагинам' })
      const results = el('div', { class: 'mr-results', role: 'region', 'aria-label': 'Результаты поиска' })
      const input = el('input', { class: 'mr-search', type: 'search', placeholder: 'Например: генерация изображений, голосовой ввод, резервные копии', value: state.prefs.query ?? '' })
      const sortSelect = el('select', { class: 'mr-select', style: { width: 'auto', padding: '6px 8px' } },
        el('option', { value: 'relevance', text: 'По релевантности', selected: state.prefs.sort === 'relevance' }),
        el('option', { value: 'stars', text: 'По звёздам', selected: state.prefs.sort === 'stars' }))
      sortSelect.addEventListener('change', () => {
        state.prefs.sort = sortSelect.value
        savePrefs()
        runSearch()
      })

      let running = 0
      const runSearch = async () => {
        const query = input.value
        state.prefs.query = query
        savePrefs()
        const id = ++running
        results.replaceChildren(el('div', { class: 'mr-empty' }, spinner(), ' Ищу…'))
        try {
          if (!state.plugins?.length) await ensureRegistry()
          await ensureInstalled()
          const found = await search(query, state.prefs.cats ?? [], state.prefs.sort)
          if (id !== running) return
          results.replaceChildren(...(found.length ? found.map(renderResult) : [el('div', { class: 'mr-empty', text: query ? `По запросу «${query}» ничего не найдено. Попробуй короче или сбрось фильтры.` : 'Плагины ещё не загружены — открой страницу Plugin Market один раз.' })]))
        } catch (error) {
          if (id === running) results.replaceChildren(el('div', { class: 'mr-empty', text: `Ошибка поиска: ${String(error?.message ?? error)}` }))
        }
      }

      const renderResult = ({ doc, matchedTerms }) => {
        const card = el('div', { class: 'mr-result' })
        const installed = state.installed?.has(doc.rawName)
        card.append(el('div', { class: 'mr-result-head' },
          el('div', { class: 'mr-result-name', text: doc.rawName }),
          el('span', { class: 'mr-result-owner', text: doc.owner ? `@${doc.owner}` : '' }),
          installed ? badge('ok', 'установлен') : null,
          riskBadge(doc)))
        const desc = el('div', { class: 'mr-result-desc' })
        const text = doc.ruDesc || 'Описание недоступно'
        if (state.settings.searchHighlight && matchedTerms?.length) desc.append(highlight(text, matchedTerms))
        else desc.textContent = text
        card.append(desc)
        card.append(el('div', { class: 'mr-result-meta' },
          el('span', { text: `⭐ ${fmtNumber(doc.stars)}` }),
          el('span', { text: `⬇ ${fmtNumber(doc.downloads)}` }),
          doc.version ? el('span', { text: `v${doc.version}` }) : null,
          ...doc.cats.map((category) => el('span', { class: 'mr-pill', text: `${category.emoji ?? ''} ${category.label}` }))))
        const actions = el('div', { class: 'mr-result-actions' })
        if (doc.url) {
          const install = el('button', { class: 'mr-btn mr-btn--primary mr-btn--sm', type: 'button', text: installed ? 'Уже установлен' : 'Установить' })
          if (installed) install.disabled = true
          install.addEventListener('click', async () => {
            install.disabled = true
            install.replaceChildren(spinner(), ' Устанавливаю…')
            const { ok, body, status } = await postJson('/dsh-market/install', { url: doc.url }).catch(() => ({ ok: false }))
            if (ok || status === 202) {
              state.installed = state.installed ?? new Set()
              state.installed.add(doc.rawName)
              install.textContent = 'Установлен'
              toast(`Устанавливается ${doc.rawName} — прогресс виден в Plugin Market`)
            } else {
              install.disabled = false
              install.textContent = 'Установить'
              toast(body?.error ? `Не удалось: ${body.error}` : 'Не удалось запустить установку', true)
            }
          })
          actions.append(install)
        }
        if (state.settings.security) {
          const check = el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: 'Проверить безопасность' })
          const report = el('div', {})
          check.addEventListener('click', async () => {
            check.disabled = true
            check.replaceChildren(spinner(), ' Проверяю…')
            const { ok, body } = await postJson(API.security, { plugin: doc.plugin }).catch(() => ({ ok: false }))
            check.disabled = false
            check.textContent = 'Обновить проверку'
            if (ok && body) {
              state.security.set(doc.rawName, body)
              report.replaceChildren(renderSecurity(body))
            } else report.replaceChildren(el('div', { class: 'mr-sec', text: 'Не удалось проверить: сервер не ответил.' }))
          })
          actions.append(check)
          card.append(report)
        }
        const history = el('button', { class: 'mr-btn mr-btn--sm', type: 'button', text: 'История версий' })
        history.addEventListener('click', () => openChangelog(doc, card))
        actions.append(history)
        card.append(actions)
        return card
      }

      input.addEventListener('input', () => {
        clearTimeout(input._timer)
        input._timer = setTimeout(runSearch, 220)
      })

      const chipsHost = el('div', { class: 'mr-chips', role: 'group', 'aria-label': 'Категории плагинов' })
      panel.append(
        el('div', { class: 'mr-panel-head' },
          el('div', { class: 'mr-search-row' },
            el('div', { class: 'mr-search-wrap' }, svgIcon(16), input),
            el('button', { class: 'mr-iconbtn', type: 'button', 'aria-label': 'Закрыть поиск', html: '&times;', onclick: () => closePanel() })),
          el('div', { style: { display: 'flex', alignItems: 'center', gap: '8px', marginTop: '8px' } },
            el('span', { class: 'mr-card-hint', text: 'По-русски и по-английски · без внешних моделей' }),
            el('span', { style: { flex: '1' } }),
            sortSelect)),
        chipsHost,
        results)

      const closePanel = () => {
        panel.remove()
        window.removeEventListener('keydown', onKey)
      }
      const onKey = (event) => {
        if (event.key === 'Escape') closePanel()
      }
      window.addEventListener('keydown', onKey)
      document.body.appendChild(panel)
      input.focus()
      await loadSynonyms().catch(() => {})
      fillChips(chipsHost, runSearch)
      runSearch()
      return panel
    }

    const renderSecurity = (report) => {
      const kind = report.level === 'dangerous' ? 'bad' : report.level === 'attention' ? 'warn' : report.level === 'unknown' ? 'muted' : 'ok'
      const box = el('div', { class: 'mr-sec' })
      box.append(el('h4', {}, el('span', { text: `${report.emoji ?? ''} ${report.label ?? report.level}` }), badge(kind, report.level === 'low' ? 'нет явных признаков' : 'см. детали')))
      if (report.findings?.length) {
        box.append(el('ul', {}, ...report.findings.map((finding) =>
          el('li', {}, el('strong', { text: `${finding.title}: ` }), el('span', { text: finding.details }), finding.evidence ? el('span', { class: 'mr-fact', text: ` — ${String(finding.evidence).slice(0, 90)}` }) : null))))
      } else {
        box.append(el('div', { class: 'mr-fact', text: 'Предупреждений не найдено.' }))
      }
      if (report.limitations?.length) {
        box.append(el('div', { class: 'mr-fact', style: { marginTop: '8px' } }, 'Ограничения:'), el('ul', {}, ...report.limitations.map((line) => el('li', { class: 'mr-fact', text: line }))))
      }
      return box
    }

    const openChangelog = async (doc, targetCard) => {
      const modal = el('div', { class: 'mr-card', style: { marginTop: '8px' } }, el('div', { class: 'mr-empty' }, spinner(), ' Читаю CHANGELOG…'))
      const host = el('div', {})
      host.append(modal)
      const wrapper = el('div', { class: 'mr-result', style: { borderTop: '1px solid var(--mr-line)', marginTop: '6px' } }, host)
      ;(targetCard ?? document.querySelector('.mr-results'))?.append(wrapper)

      const cached = state.changelog.get(doc.rawName)
      const { ok, body } = cached ? { ok: true, body: cached } : await postJson(API.changelog, { url: doc.url || doc.page }).catch(() => ({ ok: false }))
      if (ok && body) state.changelog.set(doc.rawName, body)
      if (!ok || !body) {
        host.replaceChildren(el('div', { class: 'mr-sec', text: 'История недоступна: сервер не ответил.' }))
        return
      }
      if (!body.available) {
        host.replaceChildren(el('div', { class: 'mr-sec', text: body.reason === 'no-github-repo' ? 'У плагина нет GitHub-репозитория — историю версий взять неоткуда.' : 'CHANGELOG.md в репозитории не найден или пуст.' }))
        return
      }
      host.replaceChildren(...body.releases.map((release) => {
        const card = el('div', { class: 'mr-sec mr-rel' })
        card.append(el('div', { class: 'mr-rel-head' }, el('span', { class: 'mr-rel-ver', text: `v${release.version}` }), release.date ? el('span', { class: 'mr-rel-date', text: release.date }) : null))
        for (const section of release.sections ?? []) {
          if (!section.items?.length) continue
          card.append(el('div', { class: 'mr-rel-sec' },
            el('div', { class: 'mr-rel-sec-title', text: `${section.emoji ?? ''} ${section.label ?? ''}` }),
            el('ul', {}, ...section.items.slice(0, 12).map((item) => el('li', { text: item })))))
        }
        return card
      }))
    }

    /* ------------------------------------------------------------------ */
    /* Кнопки и монтирование                                              */
    /* ------------------------------------------------------------------ */

    const applyAutoLocale = (force = false) => {
      // ВАЖНО: обращение к ctx.locale без объявленного inject бросает
      // "cannot get property locale without inject" прямо в getter'е контекста,
      // поэтому читаем сервис только внутри try и считаем недоступность нормой.
      try {
        const locale = ctxRef.ctx?.locale
        if (!locale || typeof locale.setLocale !== 'function') return false
        if (!force && window.localStorage.getItem(AUTO_LOCALE_KEY)) return false
        if (state.settings.autoLocale === false) return false
        const snapshot = typeof locale.getSnapshot === 'function' ? locale.getSnapshot() : typeof locale.getLocale === 'function' ? locale.getLocale() : null
        const active = typeof snapshot === 'string' ? snapshot : snapshot?.locale ?? snapshot?.active ?? null
        if (active === 'ru') return false
        if (!force && active !== 'en') return false
        locale.setLocale('ru')
        window.localStorage.setItem(AUTO_LOCALE_KEY, 'done')
        return true
      } catch (error) {
        console.warn('[market-ru] locale service unavailable:', error?.message ?? error)
        return false
      }
    }

    const marketButton = () => {
      const labelled = [...document.querySelectorAll('nav button, nav a[role="button"], nav a, nav [role="button"]')]
      const inNav = labelled.find((button) => /плагин|plugin|插件/i.test(button.textContent ?? ''))
      if (inNav) return inNav
      // Сайдбар в разных сборках бывает <nav>, <aside> или обычным div без ролей,
      // а строки навигации — не всегда <button>/<a>: бывает div[tabindex] или li.
      // Поэтому ищем листовой элемент с коротким текстом «Плагины» в левой колонке.
      const all = [...document.querySelectorAll('a, button, li, div, span, [role="button"], [role="link"], [tabindex]')]
      const visible = (node) => {
        const rect = node.getBoundingClientRect()
        return rect.width > 0 && rect.height > 0 && rect.left < 420 && rect.top >= 0
      }
      const leafLabel = all.find((node) => {
        const text = (node.textContent ?? '').trim()
        if (!/^(плагины|plugin market|плагин|plugins|插件)$/i.test(text)) return false
        if (node.querySelectorAll('*').length > 4) return false
        return visible(node)
      })
      if (leafLabel) {
        // Поднимаемся до строки навигации: обычно это ближайший родитель с классом
        // row/item/entry, иначе — сам родитель найденного узла.
        return leafLabel.closest('[class*="row"], [class*="item"], [class*="entry"]') ?? leafLabel.parentElement ?? leafLabel
      }
      return null
    }

    // Строка навигации целиком: у кнопки «Плагины» это div.panelEntry, внутри
    // которого лежит сама кнопка. Клонировать надо строку, а не кнопку —
    // иначе «Русификация» встаёт вторым столбиком в той же строке.
    const navRowOf = (anchor) => {
      // marketButton() может вернуть уже саму строку (div/li), если кнопку внутри
      // найти не удалось — тогда клонировать нужно именно её.
      if (anchor.matches('[class*="panelEntry"], [class*="panelRow"], [class*="row"], [class*="item"], [class*="entry"]')) return anchor
      const parent = anchor.parentElement
      if (parent) {
        // Строка обычно оборачивает кнопку: div.panelEntry > button.panelRow.
        // Важно смотреть на РОДИТЕЛЯ, а не на сам anchor: у кнопки тоже есть
        // класс panelRow, и closest() вернул бы её саму.
        if (parent.matches('[class*="panelEntry"], [class*="panelRow"]')) return parent
        const known = parent.closest('[class*="panelEntry"], [class*="panelRow"]')
        if (known) return known
      }
      let node = parent ?? anchor
      for (let depth = 0; depth < 4 && node?.parentElement; depth += 1) {
        const container = node.parentElement
        const interactive = container.querySelectorAll('button, a[href], a[role="button"]')
        if (interactive.length === 1 && container.children.length <= 3) return container
        node = container
      }
      return parent ?? anchor
    }

    const openSettings = (tab = 'translate') => {
      try {
        viewSettings(tab)
      } catch (error) {
        console.error('[market-ru] settings', error)
        toast(`Настройки не открылись: ${error?.message ?? error}`, true)
      }
    }

    // Отдельная строка «Настройки» в боковой панели — рядом с «Русификацией»,
    // как обычный пункт навигации (Новая сессия / Плагины / Plugin Market / …).
    const mountSettingsEntry = () => {
      if (document.querySelector('[data-market-ru-settings]')) return true
      const ruRow = document.querySelector('[data-market-ru]')
      if (!ruRow?.parentElement) return false
      const clone = ruRow.cloneNode(true)
      clone.setAttribute('data-market-ru-settings', '1')
      clone.removeAttribute('aria-current')
      const button = (clone.matches('button, a[role="button"]') ? clone : clone.querySelector('button, a[href], a[role="button"]')) ?? clone
      button.removeAttribute('href')
      button.setAttribute('role', 'button')
      button.setAttribute('type', 'button')
      button.setAttribute('tabindex', '0')
      button.setAttribute('title', 'Настройки русификации и поиска')
      button.setAttribute('aria-label', 'Настройки русификации и поиска')
      const svg = button.querySelector('svg')
      const icon = gearIcon(18)
      if (svg) svg.replaceWith(icon)
      else button.prepend(icon)
      const titleSpan = button.querySelector('[class*="panelTitle"], [class*="panelLabel"], [class*="panelText"]')
      const textSpans = [...button.querySelectorAll('span')]
        .filter((span) => span.textContent.trim().length > 0 && !span.closest('[class*="Glyph"], [class*="Icon"]'))
      const label = titleSpan ?? textSpans[textSpans.length - 1] ?? null
      if (label) label.textContent = 'Настройки русификации'
      const activate = (event) => {
        event.preventDefault()
        event.stopPropagation()
        openSettings('translate')
      }
      button.addEventListener('click', activate)
      button.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') activate(event)
      })
      ruRow.after(clone)
      return true
    }

    const mountEntry = () => {
      if (document.querySelector('[data-market-ru]')) return true
      const anchor = marketButton()
      if (!anchor) return false
      const row = navRowOf(anchor)
      const clone = row.cloneNode(true)
      clone.setAttribute('data-market-ru', '1')
      clone.removeAttribute('aria-current')
      // Внутри клона чистим всё, что могло остаться от навигации: активные
      // состояния, id, обработчики (клон их не переносит, но атрибуты — да).
      clone.querySelectorAll('[id]').forEach((node) => node.removeAttribute('id'))
      clone.querySelectorAll('[aria-current]').forEach((node) => node.removeAttribute('aria-current'))
      const button = (clone.matches('button, a[role="button"]') ? clone : clone.querySelector('button, a[href], a[role="button"]')) ?? clone
      button.removeAttribute('href')
      button.setAttribute('role', 'button')
      button.setAttribute('type', 'button')
      button.setAttribute('tabindex', '0')
      button.setAttribute('title', 'Русификация и поиск плагинов')
      button.setAttribute('aria-label', 'Русификация и поиск плагинов')
      const svg = button.querySelector('svg')
      const icon = svgIcon(18)
      if (svg) svg.replaceWith(icon)
      else button.prepend(icon)
      // Подпись берём у текстового узла строки (panelTitle), а не у глифа:
      // глиф может быть как SVG, так и текстом, и трогать его нельзя.
      const titleSpan = button.querySelector('[class*="panelTitle"], [class*="panelLabel"], [class*="panelText"]')
      const textSpans = [...button.querySelectorAll('span')]
        .filter((span) => span.textContent.trim().length > 0 && !span.closest('[class*="Glyph"], [class*="Icon"]'))
      const label = titleSpan ?? textSpans[textSpans.length - 1] ?? null
      if (label) label.textContent = 'Русификация'
      const activate = (event) => {
        event.preventDefault()
        event.stopPropagation()
        openSettings('translate')
      }
      button.addEventListener('click', activate)
      button.addEventListener('keydown', (event) => {
        if (event.key === 'Enter' || event.key === ' ') activate(event)
      })
      row.after(clone)
      mountSettingsEntry()
      return true
    }

    // Плавающая кнопка в левом нижнем углу была запасным вариантом, когда
    // строку навигации найти не удавалось. В маркете навигация есть всегда,
    // поэтому кнопка только мешала — убираем её и заодно чистим то, что
    // осталось от версий 1.x/2.0.x в уже открытом окне.
    const clearStaleFallback = () => {
      document.querySelectorAll('.mr-fab-stack, .mr-fab').forEach((node) => node.remove())
    }

    // Гарантированная кнопка «Русификация» на случай, если строку в сайдбаре
    // найти не удалось (другая разметка, другой сайдбар). Прячется, как только
    // строка появилась.
    const ensureFab = () => {
      if (document.querySelector('[data-market-ru]')) return
      let fab = document.querySelector('[data-market-ru-fab]')
      if (!fab) {
        fab = document.createElement('button')
        fab.type = 'button'
        fab.className = 'mr-fab'
        fab.setAttribute('data-market-ru-fab', '1')
        fab.setAttribute('title', 'Русификация и настройки')
        fab.setAttribute('aria-label', 'Русификация и настройки')
        fab.style.cssText = [
          'position:fixed', 'left:14px', 'bottom:18px', 'z-index:2147483000',
          'display:flex', 'align-items:center', 'gap:8px',
          'padding:10px 14px', 'border-radius:12px',
          'background:#3B372E', 'color:#F5F1EA', 'border:1px solid #D97757',
          'font:600 13px/1 system-ui, -apple-system, Segoe UI, sans-serif',
          'cursor:pointer', 'box-shadow:0 8px 24px rgba(0,0,0,.28)',
        ].join(';')
        fab.textContent = '⚙ Русификация'
        fab.addEventListener('click', (event) => {
          event.preventDefault()
          event.stopPropagation()
          openSettings('translate')
        })
        ;(document.body ?? document.documentElement).appendChild(fab)
      }
    }

    // Стили для встроенной панели внутри раздела «Настройки».
    const INLINE_CSS = `
      .mr-shell--inline{width:100%;max-width:100%;height:auto;max-height:none;border-radius:16px;box-shadow:none;border:1px solid #E4DCCB}
      .mr-shell--inline .mr-body{align-items:flex-start}
      .mr-shell--inline .mr-content{padding-bottom:12px}
      .mr-shell--inline .mr-tabs{position:sticky;top:0;z-index:2;background:#FBF8F2}
    `

    // Регистрация панели в системном разделе «Настройки»: плагин перестаёт
    // рисовать собственную строку в сайдбаре, а живёт штатной вкладкой.
    const slotDisposers = []
    const bindSettingsSlot = () => {
      const ctx = ctxRef.ctx
      if (!ctx || typeof ctx.get !== 'function') return false
      const slots = ctx.get('slots')
      if (!slots || typeof slots.inject !== 'function' || typeof slots.register !== 'function') return false
      let React = null
      try { React = nodeRequire ? nodeRequire('react') : null } catch { React = null }
      if (!React || typeof React.createElement !== 'function' || typeof React.useState !== 'function') {
        console.warn('[market-ru] React недоступен — вкладка настроек не зарегистрирована')
        return false
      }
      const SettingsSection = () => {
        const holder = React.useRef(null)
        React.useEffect(() => {
          const root = holder.current
          if (!root) return undefined
          let shadow = root.shadowRoot
          try { shadow = shadow ?? root.attachShadow({ mode: 'open' }) } catch { shadow = null }
          if (!shadow) return undefined
          shadow.replaceChildren()
          const style = document.createElement('style')
          style.textContent = CSS + INLINE_CSS
          const mount = document.createElement('div')
          mount.style.cssText = 'width:100%;color:#3D3929'
          shadow.append(style, mount)
          try {
            viewSettings('translate', { inline: true, host: mount })
          } catch (error) {
            console.error('[market-ru] не удалось построить панель настроек', error)
          }
          return () => { shadow.replaceChildren() }
        }, [])
        return React.createElement('div', { ref: holder, style: { width: '100%', opacity: 1 } })
      }
      const options = { name: 'settings.plugins.tab', id: 'market-ru', order: 60, label: 'Русификация' }
      try {
        const dispose = slots.inject('settings.plugins.tab', () => slots.register(options, SettingsSection))
        if (typeof dispose === 'function') slotDisposers.push(dispose)
        console.info('[market-ru] вкладка настроек зарегистрирована')
        return true
      } catch (error) {
        console.warn('[market-ru] слот settings.plugins.tab недоступен:', error?.message ?? error)
      }
      try {
        const dispose = slots.inject('settings.section', () => slots.register({ name: 'settings.section', id: 'market-ru', order: 60 }, SettingsSection))
        if (typeof dispose === 'function') slotDisposers.push(dispose)
        console.info('[market-ru] секция настроек зарегистрирована')
        return true
      } catch (error) {
        console.warn('[market-ru] слот settings.section недоступен:', error?.message ?? error)
        return false
      }
    }

    const installStyle = () => {
      if (document.querySelector('style[data-market-ru-css]')) return
      const style = document.createElement('style')
      style.setAttribute('data-market-ru-css', '1')
      style.textContent = CSS
      document.head.appendChild(style)
    }

    /* ------------------------------------------------------------------ */
    /* Запуск                                                            */
    /* ------------------------------------------------------------------ */

    let disposed = false
    let initialized = false
    let removeFetch = () => {}
    let observer = null
    let retryTimer = null

    const teardown = () => {
      disposed = true
      observer?.disconnect()
      observer = null
      clearInterval(retryTimer)
      retryTimer = null
      removeFetch()
      removeFetch = () => {}
      document.querySelector('[data-market-ru]')?.remove()
      document.querySelector('[data-market-ru-settings]')?.remove()
      clearStaleFallback()
      for (const dispose of slotDisposers.splice(0)) { try { dispose() } catch {} }
      closeOverlay()
      document.querySelectorAll('.mr-panel, .mr-toast').forEach((node) => node.remove())
      document.querySelector('style[data-market-ru-css]')?.remove()
    }

    const init = async (ctx) => {
      // Повторный apply (HMR) не должен ставить второй перехват и второй observer.
      if (initialized || disposed) return
      initialized = true
      ctxRef.ctx = ctx ?? null
      // Подписка на выгрузку ставится ДО первого await: если плагин выгрузят
      // во время загрузки данных, всё равно всё уберём.
      ctx?.on?.('dispose', teardown)
      loadPrefs()
      installStyle()
      removeFetch = installInterception()

      await loadHostData().catch(() => {})
      if (disposed) return
      applyAutoLocale(false)
      pump()

      bindSettingsSlot()
    }

    return {
      inject: [],
      apply(ctx) {
        init(ctx).catch((error) => {
          console.error('[market-ru]', error)
          // Видимая диагностика: если клиент упал, пользователь увидит причину,
          // а не пустой сайдбар без объяснений.
          try {
            const box = document.createElement('div')
            box.setAttribute('data-market-ru-error', '1')
            box.style.cssText = [
              'position:fixed', 'left:12px', 'bottom:12px', 'z-index:2147483600',
              'max-width:560px', 'padding:10px 12px', 'border-radius:10px',
              'background:#5b1a1a', 'color:#ffe9e9', 'border:1px solid #ff8a8a',
              'font:12px/1.4 Consolas, monospace', 'white-space:pre-wrap',
            ].join(';')
            box.textContent = '[market-ru] ' + String(error?.stack ?? error).slice(0, 900)
            ;(document.body ?? document.documentElement).appendChild(box)
          } catch {}
        })
      },
    }
  },
})
