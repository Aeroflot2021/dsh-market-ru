/**
 * market-ru client — русификация Plugin Market DSH.
 *
 * 3.0.0: настройки живут страницей внутри штатного окна настроек DSH
 * (слот `settings.section`), тема берётся из CSS-переменных приложения,
 * перевод каталога, русский поиск и аудит безопасности остаются здесь же.
 */
window.__ModuleLoader__.load({
  id: 'dsh-market-ru',
  factory(require) {
    const nodeRequire = typeof require === 'function' ? require : null

    const API = {
      cache: '/market-ru/cache',
      settings: '/market-ru/settings',
      settingsExport: '/market-ru/settings/export',
      settingsImport: '/market-ru/settings/import',
      settingsValidate: '/market-ru/settings/validate',
      settingsReset: '/market-ru/settings/reset',
      dictionaryExport: '/market-ru/dictionary/export',
      dictionaryImport: '/market-ru/dictionary/import',
      stats: '/market-ru/stats',
      translate: '/market-ru/translate',
      engineTest: '/market-ru/engine-test',
      clearCache: '/market-ru/cache/clear',
      usageReset: '/market-ru/usage/reset',
      searchData: '/market-ru/data/search.json',
      security: '/market-ru/security',
      changelog: '/market-ru/changelog',
      releases: '/market-ru/releases',
      update: '/market-ru/update-check',
    }

    const FALLBACK_SETTINGS = {
      enabled: true,
      descriptions: true,
      categories: true,
      capabilities: true,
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
      autoLocale: true,
      schemaVersion: 2,
      translationMode: 'translated',
      favorites: [],
      searchHistory: [],
      searchHistoryEnabled: true,
      searchHistoryLimit: 20,
      typoTolerance: true,
      morphology: true,
      protectTerms: true,
      dictionaryEnabled: true,
      userDictionary: {},
    }

    const BATCH = 20
    const AUTO_LOCALE_KEY = 'dsh-market-ru:auto-locale-v1'

    /* ------------------------------------------------------------------ */
    /* Утилиты                                                            */
    /* ------------------------------------------------------------------ */

    const fmtNumber = (value) => {
      const number = Number(value)
      if (!Number.isFinite(number)) return '—'
      if (number >= 1000) return `${(number / 1000).toFixed(number >= 10000 ? 0 : 1)}k`
      return String(number)
    }

    const fmtBytes = (value) => {
      const bytes = Number(value)
      if (!Number.isFinite(bytes) || bytes <= 0) return '0 Б'
      const units = ['Б', 'КБ', 'МБ', 'ГБ']
      let index = 0
      let size = bytes
      while (size >= 1024 && index < units.length - 1) {
        size /= 1024
        index += 1
      }
      return `${size >= 10 || index === 0 ? Math.round(size) : size.toFixed(1)} ${units[index]}`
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

    /** Расстояние Левенштейна с ранним выходом: для поиска с опечатками. */
    const distance = (left, right, max) => {
      const a = String(left ?? '')
      const b = String(right ?? '')
      if (a === b) return 0
      if (Math.abs(a.length - b.length) > max) return max + 1
      let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
      for (let row = 1; row <= a.length; row += 1) {
        const current = [row]
        let best = row
        for (let column = 1; column <= b.length; column += 1) {
          const cost = a[row - 1] === b[column - 1] ? 0 : 1
          current[column] = Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + cost)
          best = Math.min(best, current[column])
        }
        if (best > max) return max + 1
        previous = current
      }
      return previous[b.length]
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

    /* Файлы: экспорт и импорт делаются браузерными примитивами, без IPC. */

    const saveFile = (name, text, type = 'application/json') => {
      const blob = new Blob([text], { type })
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = name
      link.rel = 'noopener'
      document.body.appendChild(link)
      link.click()
      link.remove()
      setTimeout(() => URL.revokeObjectURL(url), 4000)
    }

    const pickFile = (accept = '.json,application/json') =>
      new Promise((resolve) => {
        const input = document.createElement('input')
        input.type = 'file'
        input.accept = accept
        input.style.position = 'fixed'
        input.style.left = '-9999px'
        input.addEventListener('change', () => {
          const file = input.files?.[0] ?? null
          input.remove()
          resolve(file)
        })
        input.addEventListener('cancel', () => {
          input.remove()
          resolve(null)
        })
        document.body.appendChild(input)
        input.click()
      })

    const stamp = () => new Date().toISOString().slice(0, 10)

    /* ------------------------------------------------------------------ */
    /* Стили: палитра берётся из темы DSH, фолбэки — для старого ядра.     */
    /* ------------------------------------------------------------------ */

    const CSS = `
    .mr-page {
      --mr-bg: var(--dsw-alias-bg-base, #faf9f6);
      --mr-surface: var(--dsw-alias-settings-card-fill, #ffffff);
      --mr-sunken: var(--dsw-alias-bg-module-platform, #f4f1ea);
      --mr-line: var(--dsw-alias-border-l2, #e6e1d6);
      --mr-line-soft: var(--dsw-alias-border-l1, #efeae0);
      --mr-ink: var(--dsw-alias-label-primary, #2e2a24);
      --mr-ink-secondary: var(--dsw-alias-label-secondary, #57524a);
      --mr-muted: var(--dsw-alias-label-tertiary, #837b6f);
      --mr-accent: var(--dsw-alias-state-business-primary, #c96442);
      --mr-accent-ink: var(--dsw-alias-state-business-primary, #a8502f);
      --mr-accent-soft: color-mix(in srgb, var(--mr-accent) 12%, transparent);
      --mr-ok: var(--dsw-alias-state-success-primary, #4d7c54);
      --mr-warn: var(--dsw-alias-state-warn-primary, #a4711f);
      --mr-bad: var(--dsw-alias-state-error-primary, #a8402f);
      --mr-ring: var(--dsw-focus-ring-color, color-mix(in srgb, var(--mr-accent) 38%, transparent));
      --mr-radius: var(--dsw-radius-lg, 12px);
      --mr-radius-sm: var(--dsw-radius-md, 8px);
      display: flex;
      height: 100%;
      min-height: 0;
      color: var(--mr-ink);
      background: var(--mr-bg);
      font-family: var(--dsw-font-family, ui-sans-serif, -apple-system, "Segoe UI", Roboto, sans-serif);
      font-size: 14px;
      line-height: 1.5;
      overflow-wrap: break-word;
      container-type: inline-size;
    }
    .mr-page *, .mr-page *::before, .mr-page *::after { box-sizing: border-box; }
    .mr-page button, .mr-page input, .mr-page select, .mr-page textarea { font: inherit; color: inherit; }

    .mr-nav {
      width: 216px;
      flex: none;
      overflow-y: auto;
      padding: 14px 10px;
      border-right: 1px solid var(--mr-line);
      background: var(--mr-bg);
    }
    .mr-nav-title {
      padding: 0 10px 10px;
      font-size: 11px;
      letter-spacing: .08em;
      text-transform: uppercase;
      color: var(--mr-muted);
    }
    .mr-nav-item {
      display: flex;
      align-items: center;
      gap: 10px;
      width: 100%;
      padding: 8px 10px;
      margin-bottom: 2px;
      border: 0;
      border-radius: var(--mr-radius-sm);
      background: transparent;
      color: var(--mr-ink-secondary);
      text-align: left;
      cursor: pointer;
      transition: background .14s ease, color .14s ease;
    }
    .mr-nav-item:hover { background: var(--mr-sunken); color: var(--mr-ink); }
    .mr-nav-item[aria-current="true"] {
      background: var(--mr-surface);
      color: var(--mr-ink);
      font-weight: 600;
      box-shadow: inset 0 0 0 1px var(--mr-line), 0 1px 2px rgba(0,0,0,.05);
    }
    .mr-nav-item svg { flex: none; opacity: .85; }
    .mr-nav-item[aria-current="true"] svg { color: var(--mr-accent); opacity: 1; }

    .mr-main { flex: 1; min-width: 0; overflow-y: auto; }
    .mr-content { max-width: 760px; padding: 26px 30px 64px; }
    .mr-header { margin-bottom: 22px; }
    .mr-header h1 { margin: 0; font-size: 22px; font-weight: 650; letter-spacing: -.015em; }
    .mr-header p { margin: 6px 0 0; color: var(--mr-muted); font-size: 13px; }

    .mr-card {
      background: var(--mr-surface);
      border: 1px solid var(--mr-line);
      border-radius: var(--mr-radius);
      padding: 16px 18px;
      margin-bottom: 12px;
    }
    .mr-card-title { font-weight: 620; font-size: 14px; }
    .mr-card-sub { color: var(--mr-muted); font-size: 12.5px; margin-top: 3px; overflow-wrap: anywhere; }

    .mr-row {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 4px 16px;
      padding: 13px 0;
      border-top: 1px solid var(--mr-line-soft);
    }
    .mr-card > .mr-card-title + .mr-row,
    .mr-card > .mr-card-sub + .mr-row,
    .mr-card > .mr-row:first-child { border-top: 0; padding-top: 2px; }
    .mr-row:last-of-type { padding-bottom: 2px; }
    .mr-row--last { padding-bottom: 2px; }
    .mr-row-main { flex: 1 1 180px; min-width: 0; }
    .mr-row > span.mr-code, .mr-row > span.mr-note { flex: 0 1 auto; min-width: 0; }
    .mr-row > span.mr-code { text-align: right; }
    .mr-row-name { font-weight: 550; }
    .mr-row-hint { color: var(--mr-muted); font-size: 12.5px; margin-top: 2px; overflow-wrap: anywhere; }

    .mr-switch {
      position: relative;
      flex: none;
      width: 40px;
      height: 23px;
      padding: 0;
      border: 1px solid var(--mr-line);
      border-radius: 999px;
      background: var(--mr-sunken);
      cursor: pointer;
      transition: background .16s ease, border-color .16s ease;
    }
    .mr-switch::after {
      content: "";
      position: absolute;
      top: 2px;
      left: 2px;
      width: 17px;
      height: 17px;
      border-radius: 50%;
      background: var(--mr-surface);
      box-shadow: 0 1px 3px rgba(0,0,0,.25);
      transition: transform .16s ease;
    }
    .mr-switch[aria-checked="true"] { background: var(--mr-accent); border-color: var(--mr-accent); }
    .mr-switch[aria-checked="true"]::after { transform: translateX(17px); }
    .mr-switch:focus-visible { outline: 2px solid var(--mr-ring); outline-offset: 2px; }

    .mr-field { display: flex; flex-direction: column; gap: 6px; margin: 14px 0 4px; }
    .mr-field > label { font-size: 12.5px; font-weight: 600; color: var(--mr-ink-secondary); }
    .mr-field > span:first-child { font-size: 12.5px; font-weight: 600; color: var(--mr-ink-secondary); }
    .mr-field .mr-hint { color: var(--mr-muted); font-size: 12px; overflow-wrap: anywhere; }
    .mr-input, .mr-select {
      width: 100%;
      padding: 9px 11px;
      border: 1px solid var(--mr-line);
      border-radius: var(--mr-radius-sm);
      background: var(--mr-surface);
      color: var(--mr-ink);
      transition: border-color .14s ease, box-shadow .14s ease;
    }
    .mr-select { text-overflow: ellipsis; }
    .mr-input:focus, .mr-select:focus {
      outline: none;
      border-color: var(--mr-accent);
      box-shadow: 0 0 0 3px var(--mr-ring);
    }
    .mr-input::placeholder { color: var(--mr-muted); }

    .mr-btn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 7px;
      padding: 8px 14px;
      border: 1px solid var(--mr-line);
      border-radius: var(--mr-radius-sm);
      background: var(--mr-surface);
      color: var(--mr-ink);
      font-weight: 550;
      text-decoration: none;
      cursor: pointer;
      transition: background .14s ease, border-color .14s ease, opacity .14s ease;
    }
    .mr-btn:hover { background: var(--mr-sunken); }
    .mr-btn:focus-visible { outline: 2px solid var(--mr-ring); outline-offset: 2px; }
    .mr-btn[disabled] { opacity: .55; cursor: default; }
    .mr-btn--primary { background: var(--mr-accent); border-color: var(--mr-accent); color: #fff; }
    .mr-btn--primary:hover { background: var(--mr-accent-ink); border-color: var(--mr-accent-ink); }
    .mr-btn--ghost { background: transparent; border-color: transparent; color: var(--mr-muted); }
    .mr-btn--ghost:hover { background: var(--mr-sunken); color: var(--mr-ink); }
    .mr-btn--danger { color: var(--mr-bad); border-color: color-mix(in srgb, var(--mr-bad) 34%, transparent); background: transparent; }
    .mr-btn--danger:hover { background: color-mix(in srgb, var(--mr-bad) 8%, transparent); }
    .mr-btn--sm { padding: 5px 10px; font-size: 12.5px; border-radius: 7px; }

    .mr-badge {
      display: inline-flex;
      align-items: center;
      gap: 5px;
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background: var(--mr-sunken);
      color: var(--mr-ink-secondary);
    }
    .mr-badge--ok { background: color-mix(in srgb, var(--mr-ok) 14%, transparent); color: var(--mr-ok); }
    .mr-badge--warn { background: color-mix(in srgb, var(--mr-warn) 15%, transparent); color: var(--mr-warn); }
    .mr-badge--bad { background: color-mix(in srgb, var(--mr-bad) 13%, transparent); color: var(--mr-bad); }
    .mr-badge--accent { background: var(--mr-accent-soft); color: var(--mr-accent-ink); }

    .mr-chip-row { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
    .mr-chip {
      max-width: 100%;
      padding: 4px 10px;
      border: 1px solid var(--mr-line);
      border-radius: 999px;
      background: transparent;
      color: var(--mr-muted);
      font-size: 12px;
      overflow-wrap: anywhere;
      cursor: pointer;
    }
    .mr-chip[aria-pressed="true"] {
      border-color: var(--mr-accent);
      background: var(--mr-accent-soft);
      color: var(--mr-accent-ink);
      font-weight: 600;
    }

    .mr-grid { display: flex; flex-wrap: wrap; gap: 10px; }
    .mr-stat {
      flex: 1 1 150px;
      padding: 12px 14px;
      border: 1px solid var(--mr-line);
      border-radius: var(--mr-radius-sm);
      background: var(--mr-sunken);
    }
    .mr-stat b { display: block; font-size: 20px; font-weight: 650; letter-spacing: -.02em; }
    .mr-stat span { color: var(--mr-muted); font-size: 12px; }

    .mr-empty { padding: 26px 16px; text-align: center; color: var(--mr-muted); font-size: 13px; }
    .mr-sep { height: 1px; background: var(--mr-line-soft); margin: 16px 0; }
    .mr-note { color: var(--mr-muted); font-size: 12.5px; overflow-wrap: anywhere; }
    .mr-scroll { max-height: 340px; overflow-y: auto; overscroll-behavior: contain; padding-right: 4px; }
    .mr-code {
      font-family: var(--dsw-font-family-mono, ui-monospace, "SFMono-Regular", Consolas, monospace);
      font-size: 12px;
      padding: 2px 6px;
      border-radius: 5px;
      background: var(--mr-sunken);
      color: var(--mr-ink-secondary);
      word-break: break-all;
    }

    .mr-chain { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
    .mr-chain-item {
      display: grid;
      grid-template-columns: 22px minmax(0, 1fr) auto;
      align-items: center;
      gap: 10px;
      padding: 8px 10px;
      border: 1px solid var(--mr-line);
      border-radius: var(--mr-radius-sm);
      background: var(--mr-surface);
    }
    .mr-chain-index {
      width: 22px;
      height: 22px;
      flex: none;
      display: grid;
      place-items: center;
      border-radius: 50%;
      background: var(--mr-sunken);
      color: var(--mr-muted);
      font-size: 11.5px;
      font-weight: 600;
    }
    .mr-chain-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mr-chain-actions { display: flex; flex: none; gap: 4px; }

    .mr-result {
      padding: 11px 12px;
      border: 1px solid var(--mr-line-soft);
      border-radius: var(--mr-radius-sm);
      margin-top: 8px;
      background: var(--mr-surface);
    }
    .mr-result-head { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
    .mr-result-name { flex: 1 1 auto; min-width: 0; font-weight: 620; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mr-result-owner { color: var(--mr-muted); font-size: 12px; flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .mr-result-desc { color: var(--mr-ink-secondary); font-size: 12.8px; margin-top: 5px; overflow-wrap: anywhere; }
    .mr-result-meta { display: flex; gap: 10px; flex-wrap: wrap; color: var(--mr-muted); font-size: 11.8px; margin-top: 7px; overflow-wrap: anywhere; }
    .mr-mark { background: color-mix(in srgb, var(--mr-accent) 22%, transparent); border-radius: 4px; padding: 0 2px; }

    .mr-spin {
      display: inline-block;
      width: 14px;
      height: 14px;
      border-radius: 50%;
      border: 2px solid color-mix(in srgb, var(--mr-muted) 30%, transparent);
      border-top-color: var(--mr-accent);
      animation: mr-rot .7s linear infinite;
    }
    .mr-toast {
      position: fixed;
      left: 50%;
      bottom: 26px;
      transform: translateX(-50%);
      z-index: 2147483000;
      display: block;
      height: auto;
      min-height: 0;
      container-type: normal;
      max-width: min(80vw, 420px);
      pointer-events: none;
      padding: 10px 16px;
      border-radius: 10px;
      background: var(--mr-ink, #2e2a24);
      color: var(--mr-bg, #fff);
      font-size: 13px;
      box-shadow: 0 12px 32px rgba(0,0,0,.24);
      animation: mr-rise .16s ease-out;
    }
    .mr-toast--bad { background: #7e2f22; color: #fff; }
    .mr-btn-row { display: flex; flex-wrap: wrap; gap: 8px; margin-top: 12px; align-items: center; }
    .mr-input-row { display: flex; gap: 8px; align-items: center; }
    .mr-input-row > input, .mr-input-row .mr-input { flex: 1 1 auto; min-width: 0; }
    .mr-select--short { width: auto; min-width: 88px; }
    .mr-chip--ghost { opacity: .72; }
    .mr-star { margin-left: auto; border: 0; background: transparent; font-size: 18px; line-height: 1; color: var(--mr-accent, #d97757); cursor: pointer; padding: 2px 8px; border-radius: 8px; flex: 0 0 auto; }
    .mr-star:hover { background: var(--mr-accent-weak, rgba(217, 119, 87, .12)); }
    .mr-dict-form { display: grid; grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr) auto; gap: 8px; align-items: center; }
    .mr-dict-arrow { color: var(--mr-muted, #8a867c); }
    .mr-dict-list, .mr-fav-list { display: flex; flex-direction: column; gap: 6px; margin-top: 10px; }
    .mr-dict-item, .mr-fav-item { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 10px; background: var(--mr-sunken, #f4f1ea); }
    .mr-dict-src, .mr-dict-dst, .mr-fav-name { overflow-wrap: anywhere; min-width: 0; }
    .mr-dict-src { flex: 0 1 42%; color: var(--mr-muted, #8a867c); }
    .mr-dict-dst { flex: 1 1 auto; }
    .mr-fav-star { color: var(--mr-accent, #d97757); flex: 0 0 auto; }
    .mr-dict-remove, .mr-fav-remove { margin-left: auto; border: 0; background: transparent; cursor: pointer; color: var(--mr-muted, #8a867c); padding: 2px 6px; border-radius: 6px; flex: 0 0 auto; }
    .mr-dict-remove:hover, .mr-fav-remove:hover { background: rgba(0, 0, 0, .06); }
    @media (max-width: 720px) {
      .mr-dict-form { grid-template-columns: 1fr; }
      .mr-dict-arrow { display: none; }
    }
    .mr-noanim, .mr-noanim * { animation: none !important; transition: none !important; }
    @keyframes mr-rot { to { transform: rotate(360deg); } }
    @keyframes mr-rise { from { opacity: 0; transform: translate(-50%, 8px); } to { opacity: 1; transform: translate(-50%, 0); } }
    @media (max-width: 900px) {
      .mr-nav { width: 168px; }
      .mr-content { padding: 20px 18px 56px; }
    }
    @container (max-width: 740px) {
      .mr-nav { width: 168px; }
      .mr-content { padding: 20px 18px 56px; }
    }
    `

    /* ------------------------------------------------------------------ */
    /* Состояние и данные с хоста                                         */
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
      busy: 0,
      toastTimer: null,
      security: new Map(),
      changelog: new Map(),
      releases: null,
      teardownHandlers: [],
    }

    const ctxRef = { ctx: null }

    const toast = (message, bad = false) => {
      document.querySelectorAll('.mr-toast').forEach((node) => node.remove())
      const node = document.createElement('div')
      node.className = `mr-toast mr-page${bad ? ' mr-toast--bad' : ''}`
      node.setAttribute('role', 'status')
      node.setAttribute('data-market-ru', 'toast')
      node.textContent = message
      document.body.appendChild(node)
      clearTimeout(state.toastTimer)
      state.toastTimer = setTimeout(() => node.remove(), 3600)
    }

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
      let result
      try {
        result = await postJson(API.settings, patch)
      } catch {
        // Сеть отвалилась — важно вернуть false, чтобы тумблер откатился,
        // а не остался в положении «включено» без сохранения на хосте.
        return false
      }
      const { ok, body } = result
      if (ok && body?.settings) {
        state.settings = { ...state.settings, ...body.settings }
        state.meta = body
        state.ready = body.ready ?? state.ready
        state.providers = body.providers ?? state.providers
      }
      return ok
    }

    /* --- пользовательские данные: избранное, история, словарь ------------- */

    const pluginKey = (plugin) => (typeof plugin === 'string' ? plugin : plugin?.name ?? '')

    const favoritesList = () => (Array.isArray(state.settings.favorites) ? state.settings.favorites : [])
    const favoritesSet = () => new Set(favoritesList().map((value) => String(value).toLowerCase()))
    const isFavorite = (plugin) => favoritesSet().has(String(pluginKey(plugin)).toLowerCase())

    /** Избранное хранится в настройках профиля: переживает обновление плагина. */
    const toggleFavorite = async (plugin) => {
      const key = String(pluginKey(plugin)).trim()
      if (!key) return false
      const current = favoritesList()
      const exists = current.some((value) => value.toLowerCase() === key.toLowerCase())
      const next = exists ? current.filter((value) => value.toLowerCase() !== key.toLowerCase()) : [...current, key].slice(-1000)
      const ok = await saveSettings({ favorites: next })
      if (!ok) {
        toast(T().saveError, true)
        return false
      }
      toast(exists ? T().favoritesRemoved : T().favoritesAdded)
      return true
    }

    /** История поиска — только в профиле, никуда не отправляется. */
    const addHistory = async (query) => {
      if (!state.settings.searchHistoryEnabled) return
      const value = String(query ?? '').trim().replace(/\s+/g, ' ')
      if (value.length < 2) return
      const limit = Math.min(Math.max(Number(state.settings.searchHistoryLimit) || 20, 5), 50)
      const current = Array.isArray(state.settings.searchHistory) ? state.settings.searchHistory : []
      const next = [value, ...current.filter((item) => String(item).toLowerCase() !== value.toLowerCase())].slice(0, limit)
      await saveSettings({ searchHistory: next })
    }

    const clearHistory = async () => {
      const ok = await saveSettings({ searchHistory: [] })
      toast(ok ? T().historyCleared : T().saveError, !ok)
      return ok
    }

    /** Пользовательский словарь важнее машинного перевода и кураторского словаря. */
    const lookupUserDictionary = (text) => {
      if (state.settings.dictionaryEnabled === false) return null
      const dict = state.settings.userDictionary
      if (!dict || typeof dict !== 'object') return null
      const wanted = String(text ?? '').trim().toLowerCase()
      if (!wanted) return null
      for (const [key, value] of Object.entries(dict)) {
        if (String(key).trim().toLowerCase() === wanted && typeof value === 'string' && value.trim()) return value
      }
      return null
    }

    const clearCache = async () => {
      const { ok, body } = await postJson(API.clearCache, {})
      if (ok) {
        state.dict.clear()
        state.security.clear()
        state.changelog.clear()
        // Кураторский словарь снова приходит с хоста, иначе описания станут английскими.
        await loadHostData().catch(() => {})
        pump()
        toast(`Кэш очищен — удалено ${body?.removed ?? 0} переводов`)
      } else {
        toast('Не удалось очистить кэш', true)
      }
      return ok
    }

    /* ------------------------------------------------------------------ */
    /* Перевод каталога (интерцепт запросов рынка)                        */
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
      if (!state.settings.enabled) return null
      if (typeof source !== 'string' || !source.trim()) return null
      // Режим «оригинал»: ничего не подменяем, рынок остаётся как есть.
      const mode = state.settings.translationMode ?? 'translated'
      if (mode === 'original') return null
      // Свой словарь — раньше любого машинного перевода.
      const own = lookupUserDictionary(source)
      if (own) return own
      const translated = state.dict.get(source)
      if (translated) return mode === 'both' ? `${translated} (${source})` : translated
      if (state.settings.autoTranslate) state.pending.add(source)
      return null
    }

    const translateEntry = (entry) => {
      if (!entry || typeof entry !== 'object') return
      if (state.settings.descriptions && entry.description && typeof entry.description === 'object') {
        const translated = localize(entry.description.en)
        if (translated) entry.description.en = translated
      }
      // Избранное помечаем звёздочкой прямо в описании: рынок не умеет
      // отрисовывать наши поля, а описание уже перерисовывается нами.
      if (isFavorite(entry.name) && typeof entry.description?.en === 'string' && !entry.description.en.startsWith('★')) {
        entry.description.en = `★ ${entry.description.en}`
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

    const rememberRegistry = (payload) => {
      const plugins = payload?.registry?.plugins ?? payload?.plugins
      if (Array.isArray(plugins) && plugins.length) {
        state.plugins = plugins
        state.index = null
      }
      const installed = payload?.installed
      if (Array.isArray(installed)) state.installed = new Set(installed.map((item) => (typeof item === 'string' ? item : item?.name)).filter(Boolean))
    }

    const installInterception = () => {
      const original = window.fetch
      if (!original) return () => {}

      const wrapped = async function (input, init) {
        const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input?.url ?? ''
        const response = await original.call(window, input, init)
        // Главный выключатель должен гасить и перехват каталога — иначе
        // «Русификация выключена» продолжает переводить рынок.
        if (state.settings.enabled === false) return response
        if (!/\/dsh-market\/(registry|installed)\b/.test(url)) return response
        try {
          const text = await response.clone().text()
          if (!text) return response
          const payload = JSON.parse(text)
          const translated = url.includes('/installed') ? translateInstalled(payload) : translateRegistry(payload)
          rememberRegistry(translated)
          pump()
          const headers = new Headers(response.headers)
          // Тело отдаём в plain-виде: снимаем заголовки сжатия и старую длину.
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

    /* ------------------------------------------------------------------ */
    /* Русский поиск                                                      */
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
          get words() {
            return this._words ?? (this._words = [...new Set(this.haystack.split(' ').filter(Boolean))])
          },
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

    const searchPlugins = async (query, categoryIds, sort) => {
      const index = await buildIndex()
      const synonyms = state.synonyms ?? { groups: [], categories: [] }
      const normalizedQuery = normalize(query)
      const tokens = normalizedQuery
        .split(' ')
        .filter((token) => (token && token.length > 1) || /\d/.test(token))
        .filter((token) => !STOPWORDS.has(token))
      if (!/[\p{L}\p{N}]/u.test(normalizedQuery)) return []
      const expanded = state.settings.searchRu && state.settings.searchSynonyms ? expandTokens(tokens, synonyms) : tokens.map((token) => new Set([token]))
      const wanted = new Set(categoryIds ?? [])
      const results = []
      let typoBudget = state.settings.typoTolerance ? 2 : 0
      const typoScore = (doc, term) => {
        if (!/^[\p{L}]+$/u.test(term) || term.length < 5) return 0
        const max = term.length >= 8 ? 2 : 1
        for (const word of doc.words) {
          if (Math.abs(word.length - term.length) > max) continue
          if (distance(word, term, max) <= max) return 3 * (term.length >= 8 ? 1 : 0.8)
        }
        return 0
      }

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
            else if (state.settings.morphology && stemRu(term) !== term && wordStart(doc.haystack, stemRu(term))) best = Math.max(best, 3.2 * weight)
          }
          if (best === 0 && typoBudget > 0) {
            for (const term of terms) {
              const hit = typoScore(doc, term)
              if (hit) {
                best = hit
                typoBudget -= 1
                break
              }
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
    /* React-слой страницы настроек                                       */
    /* ------------------------------------------------------------------ */

    const React = nodeRequire ? nodeRequire('react') : null
    const h = React ? React.createElement : null

    const LANGS = {
      ru: {
        nav: 'Русификация',
        title: 'Русификация',
        lead: 'Перевод каталога, русский поиск и проверка безопасности плагинов Plugin Market.',
        sections: {
          general: 'Общие',
          translate: 'Интерфейс',
          providers: 'Переводчик',
          search: 'Поиск',
          security: 'Безопасность',
          dictionary: 'Словарь',
          favorites: 'Избранное',
          about: 'О программе',
        },
        general: {
          title: 'Общие',
          lead: 'Что делает плагин и как он встроен в DSH.',
          master: 'Русификация включена',
          masterHint: 'Главный выключатель. Когда выключено, каталог остаётся на английском.',
          locale: 'Включать русский язык DSH',
          localeHint: 'Один раз переключает локаль интерфейса на русскую, если он открыт на английском.',
          animations: 'Анимации',
          animationsHint: 'Плавные появления и переходы. Выключите, если интерфейс тормозит.',
          status: 'Состояние',
          version: 'Версия',
          dictionary: 'Словарь',
          cacheFile: 'Кэш переводов',
          settingsFile: 'Файл настроек',
          integration: 'Интеграция',
          integrationValue: 'Раздел внутри штатного окна настроек DSH',
          backup: 'Резервная копия настроек',
          backupHint: 'Файл JSON со всеми настройками профиля. Секреты (ключи API) попадают в файл как есть — храните его аккуратно.',
          export: 'Сохранить в файл',
          import: 'Загрузить из файла',
          importDone: 'Настройки восстановлены из файла',
          importFailed: 'Файл не подошёл: ',
          importWarnings: 'Замечания: ',
          reset: 'Сбросить настройки',
          resetHint: 'Тумблеры и переводчики вернутся к исходным. Избранное, словарь и история поиска останутся.',
          resetConfirm: 'Сбросить все настройки? Избранное, словарь и история поиска сохранятся.',
          resetDone: 'Настройки сброшены',
          migrated: 'Настройки обновлены до новой версии',
          migratedHint: 'Старый файл сохранён рядом как резервная копия.',
          schema: 'Схема настроек',
        },
        translate: {
          title: 'Перевод',
          lead: 'Что переводить в каталоге и как обрабатывать результат.',
          descriptions: 'Описания плагинов',
          descriptionsHint: 'Основной текст карточек — то, что видно под названием.',
          categories: 'Категории',
          categoriesHint: 'Заголовки разделов рынка и фильтры.',
          capabilities: 'Технические метки',
          capabilitiesHint: 'Строки про доступ к файлам, сети и внешние API в карточке.',
          names: 'Названия плагинов',
          namesHint: 'Имена пакетов. Обычно лучше оставить оригинальными.',
          autoTranslate: 'Переводить новые строки на лету',
          autoTranslateHint: 'Неизвестные строки уходят в переводчик. Выключите, чтобы пользоваться только словарём.',
          polish: 'Причёсывать текст',
          polishHint: 'Тире, кавычки, термины. Меняет оформление, а не смысл.',
          protectTerms: 'Не переводить технические термины',
          protectTermsHint: 'API, tooltip, CLI, JSON и подобные слова остаются как в оригинале.',
          mode: 'Что показывать в карточках',
          modeHint: 'Перевод, оригинал или оба текста сразу.',
          modeTranslated: 'Только перевод',
          modeOriginal: 'Только оригинал',
          modeBoth: 'Перевод и оригинал',
          dictionaryHint: 'Свой словарь правит отдельные фразы раньше машинного перевода.',
          openDictionary: 'Открыть словарь',
          engine: 'Основной переводчик',
          engineHint: 'Первый движок, к которому обращается плагин.',
        },
        providers: {
          title: 'Переводчик',
          lead: 'Движки перевода, резервная цепочка и проверка соединения.',
          chain: 'Резервная цепочка',
          chainHint: 'Если основной движок не ответил, плагин пробует эти по очереди.',
          addFallback: 'Добавить резервный',
          up: 'Выше',
          down: 'Ниже',
          remove: 'Убрать',
          test: 'Проверить',
          testing: 'Проверяем…',
          saved: 'Сохранено',
          needsKey: 'Нужен ключ',
          ready: 'Готов',
          notReady: 'Не настроен',
          save: 'Сохранить настройки провайдера',
          keyWarning: 'Ключи хранятся в файле настроек профиля в открытом виде — как и остальные настройки DSH.',
          justNow: 'только что',
          testOk: 'отвечает',
          testFail: 'не отвечает',
        },
        search: {
          title: 'Поиск',
          lead: 'Поиск плагинов по-русски: синонимы, категории и подсветка.',
          enabled: 'Русскоязычный поиск',
          enabledHint: 'Позволяет искать «генерация изображений» и находить плагины про image generation.',
          synonyms: 'Искать по синонимам',
          synonymsHint: 'Расширяет запрос связанными английскими словами.',
          highlight: 'Подсвечивать совпадения',
          highlightHint: 'Закрашивает найденные слова в результатах.',
          placeholder: 'Например: генерация изображений, резервное копирование, голос',
          empty: 'Ничего не нашлось. Попробуйте другой запрос или снимите фильтр категории.',
          hint: 'Ищем по названию, описанию, категориям и заявленным возможностям.',
          results: 'Результаты',
          found: 'Найдено',
          synonymsCount: 'Синонимов в словаре',
          categoriesCount: 'Категорий',
          typo: 'Прощать опечатки',
          typoHint: '«графика» найдёт «графики», а «поиск» — «поисковый».',
          morphology: 'Учитывать морфологию',
          morphologyHint: '«таймеры» и «таймеров» считаются одним словом.',
          history: 'История поиска',
          historyHint: 'Последние запросы хранятся только в профиле.',
          historyEnabled: 'Запоминать запросы',
          historyEnabledHint: 'Выключите, чтобы ничего не сохранялось.',
          historyLimit: 'Сколько запросов хранить',
          historyLimitHint: 'От 5 до 50.',
          historyClear: 'Очистить историю',
          historyEmpty: 'История пуста',
        },
        security: {
          title: 'Безопасность',
          lead: 'Статический анализ метаданных и исходников плагина.',
          enabled: 'Анализировать безопасность плагинов',
          enabledHint: 'Проверяет скрипты установки, сеть, файлы и внешние API.',
          badges: 'Показывать отметку риска в карточках',
          badgesHint: '🟢 низкий / 🟡 внимание / 🔴 опасно / ⚪ нет данных.',
          legend: 'Как читать уровни',
          scanTitle: 'Проверить плагин',
          scanHint: 'Вставьте owner/repo или ссылку на GitHub — плагин проверит метаданные и исходники.',
          scanPlaceholder: 'owner/repo или https://github.com/owner/repo',
          scanButton: 'Проверить',
          report: 'Отчёт',
          noFindings: 'Опасных признаков не найдено. Это не гарантия безопасности — см. ограничения.',
          checkedFiles: 'Проверенные файлы',
          factsTitle: 'Что известно',
          limit: 'Статический анализ не гарантирует безопасность: он видит только публичные метаданные и несколько файлов.',
        },
        dictionary: {
          title: 'Словарь',
          lead: 'Свои переводы отдельных фраз. Работают раньше машинного перевода.',
          enabled: 'Пользовательский словарь',
          enabledHint: 'Выключите, чтобы оставить только автоматический перевод.',
          source: 'Оригинал',
          target: 'Перевод',
          sourcePlaceholder: 'например: Rate limiter',
          targetPlaceholder: 'например: Ограничитель запросов',
          add: 'Добавить',
          addHint: 'Фраза ищется целиком по границам слов и не зависит от регистра.',
          list: 'Мои записи',
          empty: 'Пока пусто. Добавьте первую запись — она сразу появится в карточках.',
          remove: 'Удалить',
          count: 'Записей',
          limit: 'Максимум 2000 записей',
          import: 'Импорт JSON',
          export: 'Экспорт JSON',
          imported: 'Словарь импортирован',
          importFailed: 'Импорт не удался: ',
          importWarnings: 'Предупреждения: ',
          clear: 'Очистить словарь',
          clearConfirm: 'Удалить все записи словаря?',
          cleared: 'Словарь очищен',
          badEntry: 'Заполните обе колонки',
          duplicate: 'Такая фраза уже есть',
        },
        favorites: {
          title: 'Избранное',
          lead: 'Плагины, которые нужны чаще всего. Список хранится в профиле.',
          add: 'Добавить в избранное',
          placeholder: 'owner/repo или название плагина',
          addHint: 'Введите имя плагина из карточки рынка, например dsh-chat-cleanup.',
          empty: 'В избранном пусто. Добавьте плагин по имени или звёздочкой в карточке.',
          remove: 'Убрать из избранного',
          count: 'Плагинов',
          open: 'Открыть в рынке',
          added: 'Добавлено в избранное',
          removed: 'Убрано из избранного',
          missing: 'Не нашли такой плагин в каталоге — проверите имя?',
        },
        cache: {
          title: 'Кэш',
          lead: 'Сколько занимает кэш переводов и где лежат файлы.',
          entries: 'Переводов в выученном кэше',
          bundled: 'Строк в кураторском словаре',
          size: 'Размер файла кэша',
          clear: 'Очистить выученный кэш',
          clearHint: 'Удаляет только переводы, выученные на лету. Кураторский словарь остаётся.',
          cleared: 'Кэш очищен',
          storage: 'Хранилище',
          settingsFile: 'Настройки',
          cacheFile: 'Кэш переводов',
          profileDir: 'Профиль DSH',
        },
        stats: {
          title: 'Статистика',
          lead: 'Реальные счётчики работы переводчика с момента запуска DSH.',
          requests: 'Запросов перевода',
          hits: 'Успешных ответов',
          failures: 'Ошибок',
          byProvider: 'По провайдерам',
          lastError: 'Последняя ошибка',
          reset: 'Сбросить счётчики',
          resetHint: 'Обнуляет статистику и чистит выученный кэш.',
          empty: 'Пока нет данных — ещё не было ни одного перевода.',
          uptime: 'Запущено',
        },
        about: {
          title: 'О программе',
          lead: 'Версия, обновления и история изменений.',
          version: 'Версия',
          repo: 'Исходный код',
          license: 'Лицензия',
          check: 'Проверить обновления',
          checking: 'Проверяем…',
          upToDate: 'Установлена последняя версия',
          updateAvailable: 'Доступна версия',
          releases: 'История обновлений',
          noReleases: 'История пока пуста.',
          author: 'Автор',
          authorValue: 'Sonnet360',
          backup: 'Настройки',
          backupHint: 'Сохраните настройки в файл, перенесите на другой компьютер или сбросьте к значениям по умолчанию.',
          export: 'Сохранить в файл',
          import: 'Загрузить из файла',
          resetSettings: 'Сбросить настройки',
          resetConfirm: 'Сбросить все настройки русификации к значениям по умолчанию?',
          exportDone: 'Файл с настройками сохранён.',
          importDone: 'Настройки загружены и применены.',
          importFailed: 'Не удалось загрузить настройки',
          importInvalid: 'Файл не похож на настройки русификации',
          resetDone: 'Настройки сброшены к значениям по умолчанию.',
        },
      saveError: 'Не удалось сохранить настройку',
      favoritesAdded: 'Добавлено в избранное',
      favoritesRemoved: 'Убрано из избранного',
      historyCleared: 'История поиска очищена',
        loading: 'Загрузка…',
        retry: 'Повторить',
        failed: 'Не удалось загрузить данные с хоста',
        close: 'Закрыть',
      },
      en: {
        nav: 'Russification',
        title: 'Russification',
        lead: 'Catalog translation, Russian search and plugin security checks for Plugin Market.',
        sections: {
          general: 'General',
          translate: 'Interface',
          providers: 'Providers',
          search: 'Search',
          security: 'Security',
          dictionary: 'Dictionary',
          favorites: 'Favorites',
          about: 'About',
        },
        general: {
          title: 'General',
          lead: 'What the plugin does and how it plugs into DSH.',
          master: 'Russification enabled',
          masterHint: 'Master switch. When off, the catalog stays in English.',
          locale: 'Switch DSH to Russian',
          localeHint: 'Once switches the UI locale to Russian if it is open in English.',
          animations: 'Animations',
          animationsHint: 'Smooth transitions. Turn off if the UI feels slow.',
          status: 'Status',
          version: 'Version',
          dictionary: 'Dictionary',
          cacheFile: 'Translation cache',
          settingsFile: 'Settings file',
          integration: 'Integration',
          integrationValue: 'Section inside the native DSH settings window',
          backup: 'Settings backup',
          backupHint: 'A JSON file with all profile settings. API keys are included as-is, so store the file carefully.',
          export: 'Save to file',
          import: 'Load from file',
          importDone: 'Settings restored from the file',
          importFailed: 'The file was rejected: ',
          importWarnings: 'Warnings: ',
          reset: 'Reset settings',
          resetHint: 'Toggles and engines go back to defaults. Favorites, dictionary and search history are kept.',
          resetConfirm: 'Reset all settings? Favorites, dictionary and search history will be kept.',
          resetDone: 'Settings reset',
          migrated: 'Settings upgraded to the new version',
          migratedHint: 'The previous file was saved next to it as a backup.',
          schema: 'Settings schema',
        },
        translate: {
          title: 'Translation',
          lead: 'What to translate in the catalog and how to polish it.',
          descriptions: 'Plugin descriptions',
          descriptionsHint: 'Main card text shown under the name.',
          categories: 'Categories',
          categoriesHint: 'Market section titles and filters.',
          capabilities: 'Capability lines',
          capabilitiesHint: 'Files, network and external API notes in a card.',
          names: 'Plugin names',
          namesHint: 'Package identifiers. Usually better left untouched.',
          autoTranslate: 'Translate new strings on the fly',
          autoTranslateHint: 'Unknown strings are sent to a provider. Turn off to use the dictionary only.',
          polish: 'Polish the output',
          polishHint: 'Dashes, quotes, glossary. Changes formatting, not meaning.',
          protectTerms: 'Keep technical terms untranslated',
          protectTermsHint: 'API, tooltip, CLI, JSON and similar words stay as in the original.',
          mode: 'What cards show',
          modeHint: 'Translation, the original text or both at once.',
          modeTranslated: 'Translation only',
          modeOriginal: 'Original only',
          modeBoth: 'Translation and original',
          dictionaryHint: 'Your own dictionary overrides machine translation for chosen phrases.',
          openDictionary: 'Open dictionary',
          engine: 'Primary provider',
          engineHint: 'The first engine the plugin calls.',
        },
        providers: {
          title: 'Providers',
          lead: 'Translation engines, fallback chain and connection test.',
          chain: 'Fallback chain',
          chainHint: 'Tried in order when the primary provider fails.',
          addFallback: 'Add fallback',
          up: 'Up',
          down: 'Down',
          remove: 'Remove',
          test: 'Test',
          testing: 'Testing…',
          saved: 'Saved',
          needsKey: 'Needs a key',
          ready: 'Ready',
          notReady: 'Not configured',
          save: 'Save provider settings',
          keyWarning: 'Keys are stored in the profile settings file in plain text, like the rest of DSH settings.',
          justNow: 'just now',
          testOk: 'responds',
          testFail: 'does not respond',
        },
        search: {
          title: 'Russian search',
          lead: 'Search plugins in Russian: synonyms, categories and highlighting.',
          enabled: 'Russian search',
          enabledHint: 'Lets “image generation” find plugins about image generation.',
          synonyms: 'Expand with synonyms',
          synonymsHint: 'Adds related English terms to the query.',
          highlight: 'Highlight matches',
          highlightHint: 'Marks matched words in results.',
          placeholder: 'e.g. image generation, backup, voice',
          empty: 'Nothing found. Try another query or clear the category filter.',
          hint: 'Searches names, descriptions, categories and declared capabilities.',
          results: 'Results',
          found: 'Found',
          synonymsCount: 'Synonym groups',
          categoriesCount: 'Categories',
          typo: 'Tolerate typos',
          typoHint: '“grafika” finds “grafiki”, and “search” finds “searchable”.',
          morphology: 'Use morphology',
          morphologyHint: '“timer” and “timers” count as one word.',
          history: 'Search history',
          historyHint: 'Recent queries stay in your profile only.',
          historyEnabled: 'Remember queries',
          historyEnabledHint: 'Turn off to store nothing at all.',
          historyLimit: 'How many queries to keep',
          historyLimitHint: 'From 5 to 50.',
          historyClear: 'Clear history',
          historyEmpty: 'History is empty',
        },
        security: {
          title: 'Security',
          lead: 'Static analysis of a plugin metadata and sources.',
          enabled: 'Analyze plugin security',
          enabledHint: 'Checks install scripts, network, files and external APIs.',
          badges: 'Show risk badge on cards',
          badgesHint: '🟢 low / 🟡 attention / 🔴 dangerous / ⚪ no data.',
          legend: 'How to read levels',
          scanTitle: 'Scan a plugin',
          scanHint: 'Paste owner/repo or a GitHub link — the plugin checks metadata and sources.',
          scanPlaceholder: 'owner/repo or https://github.com/owner/repo',
          scanButton: 'Scan',
          report: 'Report',
          noFindings: 'No risky signs found. This is not a guarantee — see limitations.',
          checkedFiles: 'Checked files',
          factsTitle: 'Known facts',
          limit: 'Static analysis is not a guarantee: it only sees public metadata and a few files.',
        },
        dictionary: {
          title: 'Dictionary',
          lead: 'Your own translations for individual phrases. They win over machine translation.',
          enabled: 'Custom dictionary',
          enabledHint: 'Turn off to rely on automatic translation only.',
          source: 'Original',
          target: 'Translation',
          sourcePlaceholder: 'e.g. Rate limiter',
          targetPlaceholder: 'e.g. Request throttle',
          add: 'Add entry',
          addHint: 'The phrase must match whole words and is case-insensitive.',
          list: 'My entries',
          empty: 'Nothing yet. Add the first entry and it appears in cards right away.',
          remove: 'Remove',
          count: 'Entries',
          limit: 'Up to 2000 entries',
          import: 'Import JSON',
          export: 'Export JSON',
          imported: 'Dictionary imported',
          importFailed: 'Import failed: ',
          importWarnings: 'Warnings: ',
          clear: 'Clear dictionary',
          clearConfirm: 'Delete all dictionary entries?',
          cleared: 'Dictionary cleared',
          badEntry: 'Fill in both columns',
          duplicate: 'This phrase is already saved',
        },
        favorites: {
          title: 'Favorites',
          lead: 'The plugins you reach for most. The list lives in your profile.',
          add: 'Add to favorites',
          placeholder: 'owner/repo or plugin name',
          addHint: 'Use the plugin name from a market card, e.g. dsh-chat-cleanup.',
          empty: 'No favorites yet. Add a plugin by name or use the star on a card.',
          remove: 'Remove from favorites',
          count: 'Plugins',
          open: 'Open in market',
          added: 'Added to favorites',
          removed: 'Removed from favorites',
          missing: 'No such plugin in the catalog — check the name?',
        },
        cache: {
          title: 'Cache & data',
          lead: 'How much the translation cache takes and where files live.',
          entries: 'Learned translations',
          bundled: 'Curated dictionary entries',
          size: 'Cache file size',
          clear: 'Clear learned cache',
          clearHint: 'Only removes translations learned on the fly. The curated dictionary remains.',
          cleared: 'Cache cleared',
          storage: 'Storage',
          settingsFile: 'Settings',
          cacheFile: 'Translation cache',
          profileDir: 'DSH profile',
        },
        stats: {
          title: 'Statistics',
          lead: 'Real translator counters since DSH started.',
          requests: 'Translation requests',
          hits: 'Successful responses',
          failures: 'Failures',
          byProvider: 'By provider',
          lastError: 'Last error',
          reset: 'Reset counters',
          resetHint: 'Resets statistics and clears the learned cache.',
          empty: 'No data yet — nothing has been translated so far.',
          uptime: 'Started',
        },
        about: {
          title: 'About',
          lead: 'Version, updates and change history.',
          version: 'Version',
          repo: 'Source code',
          license: 'License',
          check: 'Check for updates',
          checking: 'Checking…',
          upToDate: 'The latest version is installed',
          updateAvailable: 'Update available',
          releases: 'Release history',
          noReleases: 'No history yet.',
          author: 'Author',
          authorValue: 'Sonnet360',
          backup: 'Settings',
          backupHint: 'Save settings to a file, move them to another computer, or reset them to defaults.',
          export: 'Save to file',
          import: 'Load from file',
          resetSettings: 'Reset settings',
          resetConfirm: 'Reset all Russification settings to defaults?',
          exportDone: 'Settings file saved.',
          importDone: 'Settings loaded and applied.',
          importFailed: 'Could not load settings',
          importInvalid: 'This file does not look like Russification settings',
          resetDone: 'Settings reset to defaults.',
        },
      saveError: 'Could not save the setting',
      favoritesAdded: 'Added to favorites',
      favoritesRemoved: 'Removed from favorites',
      historyCleared: 'Search history cleared',
        loading: 'Loading…',
        retry: 'Retry',
        failed: 'Could not load data from the host',
        close: 'Close',
      },
    }

    const pickLang = () => {
      const candidates = [
        typeof navigator !== 'undefined' ? navigator.language : '',
        typeof document !== 'undefined' ? document.documentElement.lang : '',
      ]
      try {
        const stored = window.localStorage.getItem('dsh-market-ru:lang')
        if (stored) candidates.unshift(stored)
      } catch {
        /* приватный режим */
      }
      return candidates.some((value) => String(value ?? '').toLowerCase().startsWith('ru')) ? 'ru' : 'en'
    }

    let activeLang = pickLang()
    const T = () => LANGS[activeLang] ?? LANGS.ru

    /* --- базовые элементы ---------------------------------------------- */

    const Icon = ({ path, size = 16 }) =>
      h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
      }, h('path', { d: path }))

    const ICONS = {
      general: 'M12 15.2a3.2 3.2 0 1 0 0-6.4 3.2 3.2 0 0 0 0 6.4Zm7.4-3.2c0-.5-.06-1-.17-1.47l1.7-1.32-1.9-3.3-2.02.81a7.9 7.9 0 0 0-2.56-1.5L14.1 3h-4.2l-.35 2.22a7.9 7.9 0 0 0-2.56 1.5L4.97 5.9 3.07 9.2l1.7 1.32a7.4 7.4 0 0 0 0 2.94l-1.7 1.32 1.9 3.3 2.02-.81a7.9 7.9 0 0 0 2.56 1.5l.35 2.22h4.2l.35-2.22a7.9 7.9 0 0 0 2.56-1.5l2.02.81 1.9-3.3-1.7-1.32c.11-.47.17-.97.17-1.47Z',
      translate: 'M4 5h9M8.5 5c0 6-2 9-4.5 11M6.5 10.5c1.5 2.6 3.4 4.3 5.5 5.2M13 20l4-10 4 10M14.6 16.4h4.8',
      providers: 'M12 3v6m0 6v6M5.6 7.6l4.2 4.2m4.4 4.4 4.2 4.2M3 12h6m6 0h6M7.6 18.4l4.2-4.2m4.4-4.4 4.2-4.2',
      search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14Zm5.5-2.5L21 21',
      security: 'M12 3 5 6v6c0 4.3 3 7.4 7 9 4-1.6 7-4.7 7-9V6l-7-3Z',
      cache: 'M4 6c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3Zm0 0v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6',
      stats: 'M4 20V10m5 10V4m5 16v-7m5 7V8',
      dictionary: 'M5 4h9a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Zm0 13a3 3 0 0 1 3-3h9M12 4v9',
      favorites: 'M12 4.5l2.4 4.9 5.4.8-3.9 3.8.9 5.4-4.8-2.6-4.8 2.6.9-5.4L4.2 10.2l5.4-.8L12 4.5Z',
      about: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-13h.01M11 12h1v5h1',
    }

    const Switch = ({ checked, onChange, label, disabled }) =>
      h('button', {
        type: 'button',
        role: 'switch',
        className: 'mr-switch',
        'aria-checked': checked ? 'true' : 'false',
        'aria-label': label,
        disabled: disabled || false,
        onClick: () => onChange(!checked),
      })

    const Row = ({ name, hint, children, last }) => h('div', { className: `mr-row${last ? ' mr-row--last' : ''}` },
      h('div', { className: 'mr-row-main' },
        h('div', { className: 'mr-row-name' }, name),
        hint ? h('div', { className: 'mr-row-hint' }, hint) : null),
      children)

    const Card = ({ title, sub, children }) => h('section', { className: 'mr-card' },
      title ? h('div', { className: 'mr-card-title' }, title) : null,
      sub ? h('div', { className: 'mr-card-sub' }, sub) : null,
      children)

    const Field = ({ label, hint, children }) => h('label', { className: 'mr-field' },
      h('span', null, label),
      children,
      hint ? h('span', { className: 'mr-hint' }, hint) : null)

    const TextInput = ({ value, onChange, type = 'text', placeholder, ...rest }) =>
      h('input', {
        className: 'mr-input',
        type,
        value: value ?? '',
        placeholder: placeholder ?? '',
        spellCheck: false,
        onChange: (event) => onChange(event.target.value),
        ...rest,
      })

    const Button = ({ children, onClick, kind, disabled, small, type = 'button' }) =>
      h('button', {
        type,
        className: `mr-btn${kind ? ` mr-btn--${kind}` : ''}${small ? ' mr-btn--sm' : ''}`,
        onClick,
        disabled: disabled || false,
      }, children)

    const Badge = ({ kind = 'muted', children }) => {
      const tone = kind ?? 'muted'
      return h('span', { className: `mr-badge${tone === 'muted' ? '' : ` mr-badge--${tone}`}` }, children)
    }

    const Spinner = () => h('span', { className: 'mr-spin', 'aria-hidden': 'true' })

    const Empty = ({ children }) => h('div', { className: 'mr-empty' }, children)

    const Stat = ({ value, label }) => h('div', { className: 'mr-stat' },
      h('b', null, value),
      h('span', null, label))

    /* --- вкладки -------------------------------------------------------- */

    const GeneralTab = ({ settings, setSetting, stats, t, onReload }) => {
      const exportAll = async () => {
        const { ok, body, text } = await request(API.settingsExport).catch(() => ({ ok: false, body: null, text: '' }))
        if (!ok || !text) {
          toast(T().saveError, true)
          return
        }
        saveFile(`dsh-market-ru-settings-${stamp()}.json`, text)
        toast(`${t('general', 'export')} ✓`)
      }
      const importAll = async () => {
        const file = await pickFile()
        if (!file) return
        let json = ''
        try {
          json = await file.text()
        } catch {
          toast(t('general', 'importFailed') + 'read error', true)
          return
        }
        const check = await postJson(API.settingsValidate, { json }).catch(() => ({ ok: false, body: null }))
        if (!check.ok || !check.body?.ok) {
          const reason = check.body?.errors?.[0] ?? check.body?.error ?? 'invalid'
          toast(t('general', 'importFailed') + reason, true)
          return
        }
        if (check.body.warnings?.length) toast(`${t('general', 'importWarnings')}${check.body.warnings.length}`)
        const result = await postJson(API.settingsImport, { json }).catch(() => ({ ok: false }))
        if (!result.ok) {
          toast(T().saveError, true)
          return
        }
        await loadHostData()
        onReload?.()
        toast(t('general', 'importDone'))
      }
      const resetAll = async () => {
        if (!window.confirm(t('general', 'resetConfirm'))) return
        const result = await postJson(API.settingsReset).catch(() => ({ ok: false }))
        if (!result.ok) {
          toast(T().saveError, true)
          return
        }
        await loadHostData()
        onReload?.()
        toast(t('general', 'resetDone'))
      }
      return h('div', null,
      h('header', { className: 'mr-header' }, h('h1', null, t('general', 'title')), h('p', null, t('general', 'lead'))),
      h(Card, null,
        h(Row, { name: t('general', 'master'), hint: t('general', 'masterHint') },
          h(Switch, { checked: settings.enabled !== false, label: t('general', 'master'), onChange: (value) => setSetting('enabled', value) })),
        h(Row, { name: t('general', 'locale'), hint: t('general', 'localeHint') },
          h(Switch, { checked: settings.autoLocale !== false, label: t('general', 'locale'), onChange: (value) => setSetting('autoLocale', value) })),
        h(Row, { name: t('general', 'animations'), hint: t('general', 'animationsHint') },
          h(Switch, { checked: settings.animations !== false, label: t('general', 'animations'), onChange: (value) => setSetting('animations', value) }))),
      h(Card, { title: t('general', 'backup'), sub: t('general', 'backupHint') },
        h('div', { className: 'mr-btn-row' },
          h(Button, { kind: 'accent', onClick: exportAll }, t('general', 'export')),
          h(Button, { onClick: importAll }, t('general', 'import')),
          h(Button, { kind: 'danger', onClick: resetAll }, t('general', 'reset'))),
        h('p', { className: 'mr-note' }, t('general', 'resetHint')),
        stats?.migrated
          ? h('p', { className: 'mr-note' }, `${t('general', 'migrated')}${stats?.migratedBackup ? ` · ${t('general', 'migratedHint')}` : ''}`)
          : null),
      h(Card, { title: t('general', 'status') },
        h(Row, { name: t('general', 'version') }, h(Badge, { kind: 'accent' }, stats?.version ?? '—')),
        h(Row, { name: t('general', 'dictionary') }, h('span', { className: 'mr-note' }, `${fmtNumber(stats?.bundled ?? 0)} ${fmtNumber(stats?.learned ?? 0) ? `+ ${fmtNumber(stats.learned)}` : ''}`)),
        h(Row, { name: t('general', 'cacheFile') }, h('span', { className: 'mr-code' }, stats?.cacheFile ?? '—')),
        h(Row, { name: t('general', 'schema') }, h('span', { className: 'mr-note' }, String(stats?.schemaVersion ?? settings?.schemaVersion ?? 2))),
        h(Row, { name: t('general', 'integration'), last: true }, h('span', { className: 'mr-note' }, t('general', 'integrationValue')))))
    }

    const TranslateTab = ({ settings, setSetting, meta, t }) => {
      const engines = meta?.engines ?? {}
      return h('div', null,
        h('header', { className: 'mr-header' }, h('h1', null, t('translate', 'title')), h('p', null, t('translate', 'lead'))),
        h(Card, null,
          h(Row, { name: t('translate', 'descriptions'), hint: t('translate', 'descriptionsHint') },
            h(Switch, { checked: settings.descriptions !== false, onChange: (value) => setSetting('descriptions', value), label: t('translate', 'descriptions') })),
          h(Row, { name: t('translate', 'categories'), hint: t('translate', 'categoriesHint') },
            h(Switch, { checked: settings.categories !== false, onChange: (value) => setSetting('categories', value), label: t('translate', 'categories') })),
          h(Row, { name: t('translate', 'capabilities'), hint: t('translate', 'capabilitiesHint') },
            h(Switch, { checked: settings.capabilities !== false, onChange: (value) => setSetting('capabilities', value), label: t('translate', 'capabilities') })),
          h(Row, { name: t('translate', 'names'), hint: t('translate', 'namesHint') },
            h(Switch, { checked: Boolean(settings.names), onChange: (value) => setSetting('names', value), label: t('translate', 'names') })),
          h(Row, { name: t('translate', 'autoTranslate'), hint: t('translate', 'autoTranslateHint') },
            h(Switch, { checked: settings.autoTranslate !== false, onChange: (value) => setSetting('autoTranslate', value), label: t('translate', 'autoTranslate') })),
          h(Row, { name: t('translate', 'polish'), hint: t('translate', 'polishHint') },
            h(Switch, { checked: settings.polish !== false, onChange: (value) => setSetting('polish', value), label: t('translate', 'polish') })),
          h(Row, { name: t('translate', 'protectTerms'), hint: t('translate', 'protectTermsHint') },
            h(Switch, { checked: settings.protectTerms !== false, onChange: (value) => setSetting('protectTerms', value), label: t('translate', 'protectTerms') })),
          h(Row, { name: t('translate', 'mode'), hint: t('translate', 'modeHint') },
            h('select', {
              className: 'mr-select',
              value: settings.translationMode ?? 'translated',
              onChange: (event) => setSetting('translationMode', event.target.value),
            },
              h('option', { value: 'translated' }, t('translate', 'modeTranslated')),
              h('option', { value: 'both' }, t('translate', 'modeBoth')),
              h('option', { value: 'original' }, t('translate', 'modeOriginal'))))),
        h(Card, { title: t('translate', 'engine'), sub: t('translate', 'engineHint') },
          h('div', { className: 'mr-field' },
            h('select', {
              className: 'mr-select',
              value: settings.engine ?? 'google',
              onChange: (event) => setSetting('engine', event.target.value),
            }, Object.entries(engines).map(([id, label]) => h('option', { value: id, key: id }, label)))),
        h(Card, { title: t('general', 'dictionary'), sub: t('translate', 'dictionaryHint') },
          h('p', { className: 'mr-note' }, `${t('dictionary', 'count')}: ${fmtNumber(Object.keys(settings.userDictionary ?? {}).length)} · ${t('dictionary', 'limit')}`))))
    }

    const useProviderForm = (providers, meta) => {
      const [drafts, setDrafts] = React.useState({})
      const [busy, setBusy] = React.useState({})
      const [results, setResults] = React.useState({})
      const setField = (id, key, value) => setDrafts((current) => ({ ...current, [id]: { ...(current[id] ?? {}), [key]: value } }))
      const current = (id, key) => (drafts[id]?.[key] ?? providers?.[id]?.[key] ?? '')
      const test = async (id) => {
        // Проверяем именно то, что сейчас в полях, а не сохранённый конфиг:
        // иначе «ключ неверный» нельзя проверить, не сохранив его.
        const draft = {}
        const fields = meta?.providers?.[id]?.fields ?? []
        for (const field of fields) {
          if (drafts[id]?.[field.key] !== undefined) draft[field.key] = drafts[id][field.key]
        }
        setBusy((value) => ({ ...value, [id]: true }))
        try {
          const { ok, body } = await postJson(API.engineTest, { id, config: draft }).catch(() => ({ ok: false, body: null }))
          setResults((value) => ({ ...value, [id]: ok && body ? body : { ok: false, error: 'no response' } }))
        } finally {
          setBusy((value) => ({ ...value, [id]: false }))
        }
      }
      const save = async (id) => {
        const draft = drafts[id]
        if (!draft) return
        const patch = { providers: { ...(providers ?? {}), [id]: { ...(providers?.[id] ?? {}), ...draft } } }
        const { ok } = await postJson(API.settings, patch).catch(() => ({ ok: false }))
        setResults((value) => ({ ...value, [id]: { saved: ok } }))
      }
      return { drafts, setField, current, test, save, busy, results, meta }
    }

    const ProvidersTab = ({ settings, meta, setSetting, t }) => {
      const ids = meta?.engines ? Object.keys(meta.engines) : []
      const form = useProviderForm(settings.providers, meta)
      const [adding, setAdding] = React.useState('')
      const chain = Array.isArray(settings.fallbacks) ? settings.fallbacks : []
      const move = (index, delta) => {
        const next = [...chain]
        const target = index + delta
        if (target < 0 || target >= next.length) return
        const [item] = next.splice(index, 1)
        next.splice(target, 0, item)
        setSetting('fallbacks', next)
      }
      const remove = (id) => setSetting('fallbacks', chain.filter((item) => item !== id))
      const add = (id) => {
        if (!id || chain.includes(id) || id === settings.engine) return
        setSetting('fallbacks', [...chain, id].slice(0, 6))
        setAdding('')
      }
      const available = ids.filter((id) => id !== settings.engine && !chain.includes(id))
      return h('div', null,
        h('header', { className: 'mr-header' }, h('h1', null, t('providers', 'title')), h('p', null, t('providers', 'lead'))),
        h(Card, { title: t('translate', 'engine'), sub: t('translate', 'engineHint') },
          h('select', {
            className: 'mr-select',
            value: settings.engine ?? 'google',
            title: meta?.engines?.[settings.engine] ?? '',
            onChange: (event) => setSetting('engine', event.target.value),
          }, ids.map((id) => h('option', { value: id, key: id }, meta.engines[id])))),
        h(Card, { title: t('providers', 'chain'), sub: t('providers', 'chainHint') },
          chain.length
            ? h('div', { className: 'mr-chain' }, chain.map((id, index) => h('div', { className: 'mr-chain-item', key: id },
              h('span', { className: 'mr-chain-index' }, String(index + 1)),
              h('span', { className: 'mr-chain-name' }, meta?.engines?.[id] ?? id),
              h('span', { className: 'mr-chain-actions' },
                h(Button, { small: true, kind: 'ghost', onClick: () => move(index, -1), disabled: index === 0 }, '↑'),
                h(Button, { small: true, kind: 'ghost', onClick: () => move(index, 1), disabled: index === chain.length - 1 }, '↓'),
                h(Button, { small: true, kind: 'ghost', onClick: () => remove(id) }, '✕')))))
            : h(Empty, null, t('providers', 'chainHint')),
          available.length
            ? h('div', { style: { display: 'flex', gap: '8px', marginTop: '12px' } },
              h('select', { className: 'mr-select', value: adding, onChange: (event) => setAdding(event.target.value), style: { maxWidth: '280px' } },
                h('option', { value: '' }, t('providers', 'addFallback')),
                available.map((id) => h('option', { value: id, key: id }, meta.engines[id]))),
              h(Button, { onClick: () => add(adding), disabled: !adding }, '+'))
            : null),
        h(Card, { title: meta?.providers?.[settings.engine]?.label ?? t('translate', 'engine'), sub: meta?.providers?.[settings.engine]?.note ?? '' },
          h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '8px' } },
            h(Badge, { kind: meta?.ready?.[settings.engine] ? 'ok' : 'warn' }, meta?.ready?.[settings.engine] ? t('providers', 'ready') : t('providers', 'notReady')))),
        h('div', { className: 'mr-note', style: { margin: '4px 0 18px' } }, t('providers', 'keyWarning')),
        ids.map((id) => {
          const provider = meta?.providers?.[id]
          if (!provider) return null
          const fields = Array.isArray(provider.fields) ? provider.fields : []
          const result = form.results[id]
          return h(Card, { key: id, title: provider.label, sub: provider.note },
            h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center', marginTop: '8px' } },
              h(Badge, { kind: meta?.ready?.[id] ? 'ok' : 'warn' }, meta?.ready?.[id] ? t('providers', 'ready') : t('providers', 'notReady')),
              provider.needsKey ? h(Badge, null, t('providers', 'needsKey')) : null,
              result?.ok === true ? h(Badge, { kind: 'ok' }, `${t('providers', 'testOk')} · ${result.ms} ms`) : null,
              result?.ok === false ? h(Badge, { kind: 'bad' }, t('providers', 'testFail')) : null,
              result?.saved === true ? h(Badge, { kind: 'ok' }, t('providers', 'saved')) : null),
            fields.map((field) => h(Field, { key: `${id}-${field.key}`, label: field.label, hint: field.placeholder },
              h(TextInput, {
                type: field.type === 'password' ? 'password' : 'text',
                value: form.current(id, field.key),
                placeholder: field.placeholder ?? '',
                autoComplete: 'off',
                onChange: (value) => form.setField(id, field.key, value),
              }))),
          h('div', { className: 'mr-btn-row' },
            h(Button, { kind: 'primary', onClick: () => form.save(id), disabled: !form.drafts[id] }, t('providers', 'save') ?? 'Save'),
            h(Button, { onClick: () => form.test(id), disabled: Boolean(form.busy[id]) }, form.busy[id] ? t('providers', 'testing') : t('providers', 'test'))))
        }))
    }

    const SearchTab = ({ settings, setSetting, t }) => {
      const [query, setQuery] = React.useState('')
      const [results, setResults] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [categories, setCategories] = React.useState([])
      const [chosen, setChosen] = React.useState([])
      const [meta, setMeta] = React.useState({ groups: 0, categories: 0 })
      const [favoritesVersion, bumpFavorites] = React.useReducer((value) => value + 1, 0)
      const history = React.useMemo(
        () => (Array.isArray(settings.searchHistory) ? settings.searchHistory : []),
        [settings.searchHistory],
      )
      React.useEffect(() => {
        let alive = true
        loadSynonyms().then((data) => {
          if (!alive) return
          setMeta({ groups: (data.groups ?? []).length, categories: (data.categories ?? []).length })
          setCategories(data.categories ?? [])
        }).catch(() => {})
        return () => {
          alive = false
        }
      }, [])
      const runSearch = React.useCallback(async (value, remember = false) => {
        if (!value) return
        if (remember) addHistory(value)
        setBusy(true)
        try {
          const items = await searchPlugins(value, chosen, 'relevance')
          setResults(items)
        } catch {
          setResults([])
        } finally {
          setBusy(false)
        }
      }, [chosen])
      React.useEffect(() => {
        const value = query.trim()
        if (!value) {
          setResults(null)
          return undefined
        }
        const timer = setTimeout(() => { runSearch(value) }, 220)
        return () => clearTimeout(timer)
      }, [query, runSearch])
      const toggleCategory = (id) => setChosen((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
      const useHistory = (value) => {
        setQuery(value)
        runSearch(value)
      }
      const star = async (doc) => {
        const ok = await toggleFavorite(doc.rawName ?? doc.name)
        if (ok) bumpFavorites()
        return ok
      }
      return h('div', null,
        h('header', { className: 'mr-header' }, h('h1', null, t('search', 'title')), h('p', null, t('search', 'lead'))),
        h(Card, null,
          h(Row, { name: t('search', 'enabled'), hint: t('search', 'enabledHint') },
            h(Switch, { checked: settings.searchRu !== false, onChange: (value) => setSetting('searchRu', value), label: t('search', 'enabled') })),
          h(Row, { name: t('search', 'synonyms'), hint: t('search', 'synonymsHint') },
            h(Switch, { checked: settings.searchSynonyms !== false, onChange: (value) => setSetting('searchSynonyms', value), label: t('search', 'synonyms') })),
          h(Row, { name: t('search', 'typo'), hint: t('search', 'typoHint') },
            h(Switch, { checked: settings.typoTolerance !== false, onChange: (value) => setSetting('typoTolerance', value), label: t('search', 'typo') })),
          h(Row, { name: t('search', 'morphology'), hint: t('search', 'morphologyHint') },
            h(Switch, { checked: settings.morphology !== false, onChange: (value) => setSetting('morphology', value), label: t('search', 'morphology') })),
          h(Row, { name: t('search', 'highlight'), hint: t('search', 'highlightHint') },
            h(Switch, { checked: settings.searchHighlight !== false, onChange: (value) => setSetting('searchHighlight', value), label: t('search', 'highlight') }))),
        h(Card, { title: t('search', 'history'), sub: t('search', 'historyHint') },
          h(Row, { name: t('search', 'historyEnabled'), hint: t('search', 'historyEnabledHint') },
            h(Switch, { checked: settings.searchHistoryEnabled !== false, onChange: (value) => setSetting('searchHistoryEnabled', value), label: t('search', 'historyEnabled') })),
          h(Row, { name: t('search', 'historyLimit'), hint: t('search', 'historyLimitHint') },
            h('select', {
              className: 'mr-select mr-select--short',
              value: String(settings.searchHistoryLimit ?? 20),
              onChange: (event) => setSetting('searchHistoryLimit', Number(event.target.value)),
            }, [5, 10, 20, 30, 50].map((value) => h('option', { value: String(value), key: value }, String(value))))),
          history.length
            ? h('div', { className: 'mr-chip-row' },
                history.slice(0, 10).map((value) => h('button', {
                  key: value,
                  type: 'button',
                  className: 'mr-chip',
                  onClick: () => useHistory(value),
                }, value)),
                h('button', { type: 'button', className: 'mr-chip mr-chip--ghost', onClick: () => clearHistory() }, t('search', 'historyClear')))
            : h('p', { className: 'mr-note' }, t('search', 'historyEmpty'))),
        h(Card, { title: t('search', 'results'), sub: t('search', 'hint') },
          h('div', { className: 'mr-input-row' },
            h(TextInput, {
              value: query,
              placeholder: t('search', 'placeholder'),
              onChange: setQuery,
              onKeyDown: (event) => { if (event.key === 'Enter') runSearch(query.trim(), true) },
            }),
            h(Button, { kind: 'accent', onClick: () => runSearch(query.trim(), true) }, t('search', 'found'))),
          h('div', { className: 'mr-chip-row' }, categories.map((category) => h('button', {
            key: category.id,
            type: 'button',
            className: 'mr-chip',
            'aria-pressed': chosen.includes(category.id) ? 'true' : 'false',
            onClick: () => toggleCategory(category.id),
          }, `${category.emoji ?? ''} ${category.label ?? category.id}`.trim()))),
          h('div', { className: 'mr-grid', style: { marginTop: '14px' } },
            h(Stat, { value: fmtNumber(meta.groups), label: t('search', 'synonymsCount') }),
            h(Stat, { value: fmtNumber(meta.categories), label: t('search', 'categoriesCount') })),
          busy ? h('div', { style: { padding: '14px 0' } }, h(Spinner)) : null,
          results === null || results.length === 0 ? null
            : h('div', { className: 'mr-note', style: { margin: '10px 0' } }, `${t('search', 'found')}: ${fmtNumber(results.length)}`),
          results === null ? null : results.length === 0
            ? h(Empty, null, t('search', 'empty'))
            : results.map(({ doc, matchedTerms }) => h('article', { className: 'mr-result', key: doc.rawName },
              h('div', { className: 'mr-result-head' },
                h('span', { className: 'mr-result-name' }, highlightText(doc.rawName, matchedTerms)),
                h('span', { className: 'mr-result-owner' }, doc.owner ? `@${doc.owner}` : ''),
                h('button', {
                  type: 'button',
                  className: `mr-star${isFavorite(doc.rawName) ? ' mr-star--on' : ''}`,
                  title: isFavorite(doc.rawName) ? t('favorites', 'remove') : t('favorites', 'add'),
                  'aria-label': isFavorite(doc.rawName) ? t('favorites', 'remove') : t('favorites', 'add'),
                  'aria-pressed': isFavorite(doc.rawName) ? 'true' : 'false',
                  onClick: () => star(doc),
                }, isFavorite(doc.rawName) ? '★' : '☆')),
              h('div', { className: 'mr-result-desc' }, highlightText(doc.ruDesc, matchedTerms)),
              h('div', { className: 'mr-result-meta' },
                h('span', null, `★ ${fmtNumber(doc.stars)}`),
                h('span', null, `↓ ${fmtNumber(doc.downloads)}`),
                doc.version ? h('span', null, `v${doc.version}`) : null,
                doc.cats.length ? h('span', null, doc.cats.map((category) => category.label ?? category.id).join(', ')) : null)))))
    }

    const SecurityTab = ({ settings, setSetting, t }) => {
      const [query, setQuery] = React.useState('')
      const [report, setReport] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const scan = async () => {
        const value = query.trim()
        if (!value) return
        setBusy(true)
        try {
          const match = value.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i) ?? value.match(/^([\w.-]+)\/([\w.-]+)$/)
          const owner = match ? match[1] : ''
          const name = match ? match[2].replace(/\.git$/, '') : value
          const plugin = { name, owner: owner || undefined, url: owner ? `https://github.com/${owner}/${name}` : '' }
          const { ok, body } = await postJson(API.security, { plugin })
          setReport(ok && body ? body : { level: 'unknown', error: true, findings: [], facts: [], limitations: [], files: [] })
        } catch {
          setReport({ level: 'unknown', error: true, findings: [], facts: [], limitations: [], files: [] })
        } finally {
          setBusy(false)
        }
      }
      const kind = report?.level === 'low' ? 'ok' : report?.level === 'attention' ? 'warn' : report?.level === 'dangerous' ? 'bad' : null
      const findings = Array.isArray(report?.findings) ? report.findings : []
      const limitations = Array.isArray(report?.limitations) ? report.limitations : []
      const facts = Array.isArray(report?.facts) ? report.facts : []
      const files = Array.isArray(report?.files) ? report.files : []
      return h('div', null,
        h('header', { className: 'mr-header' }, h('h1', null, t('security', 'title')), h('p', null, t('security', 'lead'))),
        h(Card, null,
          h(Row, { name: t('security', 'enabled'), hint: t('security', 'enabledHint') },
            h(Switch, { checked: settings.security !== false, onChange: (value) => setSetting('security', value), label: t('security', 'enabled') })),
          h(Row, { name: t('security', 'badges'), hint: t('security', 'badgesHint'), last: true },
            h(Switch, { checked: settings.securityBadges !== false, onChange: (value) => setSetting('securityBadges', value), label: t('security', 'badges') }))),
        h(Card, { title: t('security', 'scanTitle'), sub: t('security', 'scanHint') },
          h('div', { style: { display: 'flex', gap: '8px', marginTop: '10px', flexWrap: 'wrap' } },
            h(TextInput, {
              value: query,
              placeholder: t('security', 'scanPlaceholder'),
              onChange: setQuery,
              onKeyDown: (event) => { if (event.key === 'Enter') scan() },
              style: { flex: '1 1 320px' },
            }),
            h(Button, { kind: 'primary', onClick: scan, disabled: busy || !query.trim() }, busy ? t('providers', 'testing') : t('security', 'scanButton'))),
          report === null ? null : h('div', { style: { marginTop: '16px' } },
            h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
              h(Badge, { kind }, report.label ?? report.level ?? 'unknown'),
              report.repo ? h('span', { className: 'mr-code' }, report.repo) : null,
              report.checkedAt ? h('span', { className: 'mr-note' }, new Date(report.checkedAt).toLocaleString('ru-RU')) : null),
            report.hint ? h('div', { className: 'mr-note', style: { marginTop: '6px' } }, report.hint) : null,
            findings.length === 0
              ? h('div', { className: 'mr-note', style: { marginTop: '10px' } }, t('security', 'noFindings'))
              : h('div', { className: 'mr-scroll', style: { marginTop: '10px' } }, findings.map((item, index) => h('div', {
                key: `${item.code ?? 'finding'}-${index}`,
                style: { padding: '10px 0', borderTop: index ? '1px solid var(--mr-line-soft)' : 'none' },
              },
                h('div', { style: { fontWeight: 600, fontSize: '13px' } }, `${item.severity === 'dangerous' ? '🔴' : item.severity === 'attention' ? '🟡' : '🟢'} ${item.title ?? item.code ?? ''}`),
                item.details ? h('div', { className: 'mr-note' }, item.details) : null,
                item.evidence ? h('code', { className: 'mr-code', style: { display: 'block', marginTop: '4px', wordBreak: 'break-all' } }, String(item.evidence)) : null,
                item.source ? h('div', { className: 'mr-note', style: { marginTop: '2px' } }, item.source) : null))),
            facts.length ? h('div', { style: { marginTop: '12px' } },
              h('div', { className: 'mr-card-sub' }, t('security', 'factsTitle')),
              facts.map((fact, index) => h('div', { key: index, className: 'mr-note' }, `• ${fact}`))) : null,
            files.length ? h('div', { style: { marginTop: '10px' } },
              h('div', { className: 'mr-card-sub' }, t('security', 'checkedFiles')),
              h('div', { className: 'mr-code' }, files.map((file) => file.path ?? String(file)).join(', '))) : null,
            limitations.length ? h('div', { style: { marginTop: '12px' } },
              limitations.map((text, index) => h('div', { key: index, className: 'mr-note' }, text))) : null)),
        h(Card, { title: t('security', 'legend') },
          h(Row, { name: '🟢 low' }, h('span', { className: 'mr-note' }, t('security', 'badgesHint'))),
          h(Row, { name: '🟡 attention' }, h('span', { className: 'mr-note' }, 'Требует внимания: заявленные возможности выходят за пределы безопасного.')),
          h(Row, { name: '🔴 dangerous' }, h('span', { className: 'mr-note' }, 'Опасные признаки: запуск shell, запись в системные пути, утечка секретов.')),
          h(Row, { name: '⚪ unknown' }, h('span', { className: 'mr-note' }, 'Данных не хватило: исходники не проверялись.'))),
        h('div', { className: 'mr-note' }, t('security', 'limit')))
    }

    const CacheTab = ({ stats, t }) => {
      const [busy, setBusy] = React.useState(false)
      const clear = async () => {
        setBusy(true)
        try {
          await clearCache()
        } finally {
          setBusy(false)
        }
      }
      return h('div', null,
        h('header', { className: 'mr-header' }, h('h1', null, t('cache', 'title')), h('p', null, t('cache', 'lead'))),
        h(Card, null,
          h('div', { className: 'mr-grid' },
            h(Stat, { value: fmtNumber(stats?.learned ?? 0), label: t('cache', 'entries') }),
            h(Stat, { value: fmtNumber(stats?.bundled ?? 0), label: t('cache', 'bundled') }),
            h(Stat, { value: fmtBytes(stats?.cacheBytes ?? 0), label: t('cache', 'size') }))),
        h(Card, { title: t('cache', 'clear'), sub: t('cache', 'clearHint') },
          h(Button, { kind: 'danger', onClick: clear, disabled: busy }, busy ? t('providers', 'testing') : t('cache', 'clear'))),
        h(Card, { title: t('cache', 'storage') },
          h(Row, { name: t('cache', 'settingsFile') }, h('span', { className: 'mr-code' }, stats?.settingsFile ?? '—')),
          h(Row, { name: t('cache', 'cacheFile') }, h('span', { className: 'mr-code' }, stats?.cacheFile ?? '—')),
          h(Row, { name: t('cache', 'profileDir'), last: true }, h('span', { className: 'mr-code' }, stats?.profileDir ?? '—'))))
    }

    const StatsTab = ({ stats, t, onRefresh }) => {
      const [busy, setBusy] = React.useState(false)
      const reset = async () => {
        setBusy(true)
        try {
          // Сброс именно счётчиков: выученный словарь переводов должен остаться.
          await postJson(API.usageReset, {})
          if (typeof onRefresh === 'function') await onRefresh()
        } catch {
          // сетевую ошибку покажет общий обработчик тостов
        } finally {
          setBusy(false)
        }
      }
      const byProvider = stats?.byProvider ?? {}
      const entries = Object.entries(byProvider)
      const total = entries.reduce((sum, [, value]) => sum + (Number(value) || 0), 0)
      return h('div', null,
        h('header', { className: 'mr-header' }, h('h1', null, t('stats', 'title')), h('p', null, t('stats', 'lead'))),
        h(Card, null,
          h('div', { className: 'mr-grid' },
            h(Stat, { value: fmtNumber(stats?.requests ?? 0), label: t('stats', 'requests') }),
            h(Stat, { value: fmtNumber(stats?.hits ?? 0), label: t('stats', 'hits') }),
            h(Stat, { value: fmtNumber(stats?.failures ?? 0), label: t('stats', 'failures') }))),
        h(Card, { title: t('stats', 'byProvider') },
          entries.length
            ? entries.sort((a, b) => b[1] - a[1]).map(([id, value]) => h(Row, { key: id, name: stats?.engines?.[id] ?? id },
              h('span', { className: 'mr-note' }, `${fmtNumber(value)} · ${total ? Math.round((value / total) * 100) : 0}%`)))
            : h(Empty, null, t('stats', 'empty'))),
        h(Card, { title: t('stats', 'lastError') },
          h('div', { className: 'mr-code', style: { maxHeight: '220px', overflow: 'auto' } }, stats?.lastError ? String(stats.lastError) : '—')),
        h(Card, { title: t('stats', 'reset'), sub: t('stats', 'resetHint') },
          h(Button, { kind: 'danger', onClick: reset, disabled: busy }, t('stats', 'reset'))))
    }

    const AboutTab = ({ stats, t, onReload }) => {
      const [check, setCheck] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [releases, setReleases] = React.useState(null)
      const [notice, setNotice] = React.useState('')
      const fileRef = React.useRef(null)
      React.useEffect(() => {
        request(API.releases).then(({ ok, body }) => {
          if (ok && body) setReleases(body.releases ?? [])
        }).catch(() => setReleases([]))
      }, [])
      const runCheck = async () => {
        setBusy(true)
        const { ok, body } = await request(API.update).catch(() => ({ ok: false }))
        setBusy(false)
        setCheck(ok && body ? body : { error: true })
      }
      const clearCacheNow = async () => {
        await clearCache()
        if (typeof onReload === 'function') await onReload()
      }
      const resetUsage = async () => {
        await postJson(API.usageReset, {}).catch(() => null)
        if (typeof onReload === 'function') await onReload()
      }
      const exportSettings = () => {
        try {
          const blob = new Blob([JSON.stringify(state.settings, null, 2)], { type: 'application/json' })
          const url = URL.createObjectURL(blob)
          const link = document.createElement('a')
          link.href = url
          link.download = 'dsh-market-ru-settings.json'
          document.body.appendChild(link)
          link.click()
          link.remove()
          setTimeout(() => URL.revokeObjectURL(url), 1000)
          setNotice(t('about', 'exportDone'))
        } catch (cause) {
          setNotice(`${t('failed')}: ${String(cause?.message ?? cause)}`)
        }
      }
      const importSettings = async (event) => {
        const file = event.target.files?.[0]
        event.target.value = ''
        if (!file) return
        try {
          const parsed = JSON.parse(await file.text())
          if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error(t('about', 'importInvalid'))
          const { ok } = await postJson(API.settings, { patch: parsed })
          if (!ok) throw new Error(t('about', 'importFailed'))
          if (typeof onReload === 'function') await onReload()
          setNotice(t('about', 'importDone'))
        } catch (cause) {
          setNotice(`${t('about', 'importFailed')}: ${String(cause?.message ?? cause)}`)
        }
      }
      const resetAll = async () => {
        if (typeof window.confirm === 'function' && !window.confirm(t('about', 'resetConfirm'))) return
        try {
          const { ok } = await postJson(API.settings, { reset: true })
          if (!ok) throw new Error(t('failed'))
          if (typeof onReload === 'function') await onReload()
          setNotice(t('about', 'resetDone'))
        } catch (cause) {
          setNotice(`${t('failed')}: ${String(cause?.message ?? cause)}`)
        }
      }
      return h('div', null,
        h('header', { className: 'mr-header' }, h('h1', null, t('about', 'title')), h('p', null, t('about', 'lead'))),
        h(Card, null,
          h(Row, { name: t('about', 'version') }, h(Badge, { kind: 'accent' }, stats?.version ?? '—')),
          h(Row, { name: t('about', 'author') }, h('span', { className: 'mr-note' }, t('about', 'authorValue'))),
          h(Row, { name: t('about', 'license') }, h('span', { className: 'mr-note' }, 'MIT')),
          h(Row, { name: t('about', 'repo'), last: true },
            h('a', { className: 'mr-btn mr-btn--sm', href: 'https://github.com/Sonnet360/dsh-market-ru', target: '_blank', rel: 'noreferrer noopener' }, 'GitHub'))),
        h(Card, { title: t('cache', 'title'), sub: t('cache', 'lead') },
          h('div', { className: 'mr-grid' },
            h(Stat, { value: fmtNumber(stats?.learned ?? 0), label: t('cache', 'entries') }),
            h(Stat, { value: fmtNumber(stats?.bundled ?? 0), label: t('cache', 'bundled') }),
            h(Stat, { value: fmtBytes(stats?.cacheBytes ?? 0), label: t('cache', 'size') })),
          h('div', { className: 'mr-btn-row' },
            h(Button, { kind: 'danger', onClick: clearCacheNow }, t('cache', 'clear')),
            h(Button, { kind: 'ghost', onClick: resetUsage }, t('stats', 'reset')))),
        h(Card, { title: t('cache', 'storage') },
          h(Row, { name: t('cache', 'settingsFile') }, h('span', { className: 'mr-code' }, stats?.settingsFile ?? '—')),
          h(Row, { name: t('cache', 'cacheFile') }, h('span', { className: 'mr-code' }, stats?.cacheFile ?? '—')),
          h(Row, { name: t('cache', 'profileDir'), last: true }, h('span', { className: 'mr-code' }, stats?.profileDir ?? '—'))),
        h(Card, { title: t('stats', 'title'), sub: t('stats', 'lead') },
          h('div', { className: 'mr-grid' },
            h(Stat, { value: fmtNumber(stats?.requests ?? 0), label: t('stats', 'requests') }),
            h(Stat, { value: fmtNumber(stats?.hits ?? 0), label: t('stats', 'hits') }),
            h(Stat, { value: fmtNumber(stats?.failures ?? 0), label: t('stats', 'failures') })),
          Object.entries(stats?.byProvider ?? {}).length
            ? h('div', { style: { marginTop: '10px' } }, Object.entries(stats.byProvider).sort((a, b) => b[1] - a[1]).map(([id, value]) => h(Row, { key: id, name: stats?.engines?.[id] ?? id },
                h('span', { className: 'mr-note' }, fmtNumber(value)))))
            : null,
          stats?.lastError
            ? h('div', { className: 'mr-code', style: { maxHeight: '160px', overflow: 'auto', marginTop: '10px' } }, String(stats.lastError))
            : null),
        h(Card, { title: t('about', 'check') },
          h(Button, { kind: 'primary', onClick: runCheck, disabled: busy }, busy ? t('about', 'checking') : t('about', 'check')),
          check ? h('div', { className: 'mr-note', style: { marginTop: '10px' } },
            check.error ? t('failed') : check.updateAvailable
              ? `${t('about', 'updateAvailable')} ${check.latest?.tag ?? ''}`
              : t('about', 'upToDate')) : null),
        h(Card, { title: t('about', 'releases') },
          releases === null ? h(Spinner) : releases.length === 0 ? h(Empty, null, t('about', 'noReleases'))
            : h('div', { className: 'mr-scroll' }, releases.slice(0, 6).map((release) => h('div', { key: release.version, style: { padding: '10px 0', borderTop: '1px solid var(--mr-line-soft)' } },
              h('div', { style: { display: 'flex', gap: '10px', alignItems: 'baseline' } },
                h('b', null, `v${release.version}`),
                h('span', { className: 'mr-note' }, release.date ?? '')),
              (release.sections ?? []).map((section) => h('div', { key: section.kind, style: { marginTop: '6px' } },
                h('div', { className: 'mr-note' }, `${section.emoji ?? ''} ${section.label ?? section.kind}`),
                h('ul', { style: { margin: '4px 0 0', paddingLeft: '20px', fontSize: '13px' } },
                  (section.items ?? []).map((item, index) => h('li', { key: index }, item))))))))))
    }

    /* --- подсветка без innerHTML --------------------------------------- */

    const DictionaryTab = ({ settings, setSetting, t, onReload }) => {
      const [source, setSource] = React.useState('')
      const [target, setTarget] = React.useState('')
      const [filter, setFilter] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const entries = Object.entries(settings.userDictionary ?? {}).map(([key, value]) => ({ source: key, target: value }))
      const visible = filter.trim()
        ? entries.filter((entry) => `${entry.source} ${entry.target}`.toLowerCase().includes(filter.trim().toLowerCase()))
        : entries
      const saveDictionary = async (dict) => {
        const ok = await saveSettings({ userDictionary: dict })
        if (ok) onReload?.()
        return ok
      }
      const addEntry = async () => {
        const key = source.trim()
        const value = target.trim()
        if (!key || !value) {
          toast(t('dictionary', 'badEntry'), true)
          return
        }
        if (entries.some((entry) => entry.source.toLowerCase() === key.toLowerCase())) {
          toast(t('dictionary', 'duplicate'), true)
          return
        }
        if (entries.length >= 2000) {
          toast(`${t('dictionary', 'limit')}`, true)
          return
        }
        const next = { ...(settings.userDictionary ?? {}), [key]: value }
        if (!(await saveDictionary(next))) return
        setSource('')
        setTarget('')
        toast(`${t('dictionary', 'add')} ✓`)
      }
      const removeEntry = async (key) => {
        const next = { ...(settings.userDictionary ?? {}) }
        delete next[key]
        await saveDictionary(next)
      }
      const exportAll = async () => {
        const { ok, text } = await request(API.dictionaryExport).catch(() => ({ ok: false, text: '' }))
        if (!ok || !text) {
          toast(T().saveError, true)
          return
        }
        saveFile(`dsh-market-ru-dictionary-${stamp()}.json`, text)
        toast(`${t('dictionary', 'export')} ✓`)
      }
      const importAll = async () => {
        setBusy(true)
        try {
          const file = await pickFile()
          if (!file) return
          const json = await file.text()
          const result = await postJson(API.dictionaryImport, { json }).catch(() => ({ ok: false, body: null }))
          if (!result.ok || !result.body?.ok) {
            toast(`${t('dictionary', 'importFailed')}${result.body?.errors?.[0] ?? 'invalid'}`, true)
            return
          }
          await loadHostData()
          onReload?.()
          toast(`${t('dictionary', 'imported')} (${result.body.added})`)
        } finally {
          setBusy(false)
        }
      }
      const clearAll = async () => {
        if (!window.confirm(t('dictionary', 'clearConfirm'))) return
        if (await saveDictionary({})) toast(t('dictionary', 'cleared'))
      }
      const list = entries.length === 0
        ? h(Empty, null, t('dictionary', 'empty'))
        : h('div', { className: 'mr-dict-list' }, visible.map((entry) => h('div', { className: 'mr-dict-item', key: entry.source },
            h('span', { className: 'mr-dict-src' }, entry.source),
            h('span', { className: 'mr-dict-arrow' }, '→'),
            h('span', { className: 'mr-dict-dst' }, entry.target),
            h('button', {
              type: 'button',
              className: 'mr-dict-remove',
              title: t('dictionary', 'remove'),
              'aria-label': t('dictionary', 'remove'),
              onClick: () => removeEntry(entry.source),
            }, '✕'),
          )))
      return h('div', null,
        h('header', { className: 'mr-header' }, h('h1', null, t('dictionary', 'title')), h('p', null, t('dictionary', 'lead'))),
        h(Card, null,
          h(Row, { name: t('dictionary', 'enabled'), hint: t('dictionary', 'enabledHint') },
            h(Switch, { checked: settings.dictionaryEnabled !== false, onChange: (value) => setSetting('dictionaryEnabled', value), label: t('dictionary', 'enabled') }))),
        h(Card, { title: t('dictionary', 'add'), sub: t('dictionary', 'addHint') },
          h('div', { className: 'mr-dict-form' },
            h(TextInput, { value: source, placeholder: t('dictionary', 'sourcePlaceholder'), onChange: setSource, 'aria-label': t('dictionary', 'source') }),
            h('span', { className: 'mr-dict-arrow' }, '→'),
            h(TextInput, { value: target, placeholder: t('dictionary', 'targetPlaceholder'), onChange: setTarget, 'aria-label': t('dictionary', 'target') }),
            h(Button, { kind: 'accent', onClick: addEntry }, t('dictionary', 'add'))),
          h('div', { className: 'mr-btn-row' },
            h(Button, { kind: 'ghost', onClick: importAll, disabled: busy }, t('dictionary', 'import')),
            h(Button, { kind: 'ghost', onClick: exportAll }, t('dictionary', 'export')),
            h(Button, { kind: 'danger', onClick: clearAll, disabled: !entries.length }, t('dictionary', 'clear')))),
        h(Card, { title: `${t('dictionary', 'list')} · ${fmtNumber(entries.length)}` },
          entries.length > 6 ? h(TextInput, { value: filter, placeholder: t('search', 'placeholder'), onChange: setFilter }) : null,
          list
        )
      )
    }

    const FavoritesTab = ({ settings, t, onReload }) => {
      const [value, setValue] = React.useState('')
      const items = favoritesList()
      const add = async () => {
        const key = value.trim()
        if (!key) return
        if (items.some((item) => item.toLowerCase() === key.toLowerCase())) {
          toast(t('favorites', 'added'), true)
          return
        }
        if (await toggleFavorite(key)) {
          setValue('')
          onReload?.()
        }
      }
      return h('div', null,
        h('header', { className: 'mr-header' }, h('h1', null, t('favorites', 'title')), h('p', null, t('favorites', 'lead'))),
        h(Card, { title: t('favorites', 'add'), sub: t('favorites', 'addHint') },
          h('div', { className: 'mr-input-row' },
            h(TextInput, {
              value,
              placeholder: t('favorites', 'placeholder'),
              onChange: setValue,
              onKeyDown: (event) => { if (event.key === 'Enter') add() },
            }),
            h(Button, { kind: 'accent', onClick: add }, t('favorites', 'add')))),
        h(Card, { title: `${t('favorites', 'count')} · ${fmtNumber(items.length)}` },
          items.length === 0
            ? h(Empty, null, t('favorites', 'empty'))
            : h('div', { className: 'mr-fav-list' }, items.map((name) => h('div', { className: 'mr-fav-item', key: name },
                h('span', { className: 'mr-fav-star' }, '★'),
                h('span', { className: 'mr-fav-name' }, name),
                h('button', {
                  type: 'button',
                  className: 'mr-fav-remove',
                  title: t('favorites', 'remove'),
                  'aria-label': t('favorites', 'remove'),
                  onClick: async () => { if (await toggleFavorite(name)) onReload?.() },
                }, '✕'))))))
    }

    const highlightText = (text, terms) => {
      const value = String(text ?? '')
      if (!state.settings.searchHighlight || !Array.isArray(terms) || !terms.length) return value
      const sorted = [...new Set(terms)].filter((term) => term && term.length > 1).sort((a, b) => b.length - a.length).slice(0, 12)
      if (!sorted.length) return value
      const parts = []
      let rest = value
      let guard = 0
      while (rest && guard < 200) {
        guard += 1
        const lower = rest.toLowerCase()
        let bestIndex = -1
        let bestTerm = ''
        for (const term of sorted) {
          const index = lower.indexOf(term.toLowerCase())
          if (index >= 0 && (bestIndex === -1 || index < bestIndex || (index === bestIndex && term.length > bestTerm.length))) {
            bestIndex = index
            bestTerm = term
          }
        }
        if (bestIndex < 0) {
          parts.push(rest)
          break
        }
        if (bestIndex > 0) parts.push(rest.slice(0, bestIndex))
        parts.push(h('mark', { className: 'mr-mark', key: `m${guard}` }, rest.slice(bestIndex, bestIndex + bestTerm.length)))
        rest = rest.slice(bestIndex + bestTerm.length)
      }
      return parts
    }

    /* --- корневой компонент --------------------------------------------- */

    const MarketRuSection = ({ close }) => {
      const [tab, setTab] = React.useState('general')
      const [settings, setSettings] = React.useState({ ...state.settings })
      const [meta, setMeta] = React.useState(state.meta)
      const [stats, setStats] = React.useState(null)
      const [loading, setLoading] = React.useState(true)
      const [error, setError] = React.useState('')
      const mountedRef = React.useRef(true)

      const refreshStats = React.useCallback(async () => {
        const { ok, body } = await request(API.stats).catch(() => ({ ok: false, body: null }))
        if (ok && body && mountedRef.current) setStats(body)
      }, [])

      React.useEffect(() => {
        let alive = true
        ;(async () => {
          try {
            await loadHostData()
            const [statsResponse] = await Promise.all([request(API.stats).catch(() => ({ ok: false, body: null }))])
            if (!alive) return
            setSettings({ ...state.settings })
            setMeta(state.meta)
            if (statsResponse.ok && statsResponse.body) setStats(statsResponse.body)
          } catch (cause) {
            if (alive) setError(String(cause?.message ?? cause))
          } finally {
            if (alive) setLoading(false)
          }
        })()
        return () => {
          alive = false
        }
      }, [])

      React.useEffect(() => () => {
        mountedRef.current = false
      }, [])

      const setSetting = React.useCallback(async (key, value) => {
        setSettings((current) => ({ ...current, [key]: value }))
        const ok = await saveSettings({ [key]: value })
        if (!ok) {
          toast(T().saveError, true)
          setSettings({ ...state.settings })
          return
        }
        setMeta(state.meta)
        refreshStats()
      }, [refreshStats])

      const reloadSettings = React.useCallback(async () => {
        try {
          const { ok, body } = await request(API.settings)
          if (ok && body?.settings) {
            state.settings = { ...FALLBACK_SETTINGS, ...body.settings }
            setSettings({ ...state.settings })
            setMeta(body)
            refreshStats()
          }
        } catch {
          // при сбое сети оставляем прежнее состояние — это безопасно
        }
      }, [refreshStats])

      const t = (group, key) => {
        const dict = T()
        if (group && dict[group] && typeof dict[group][key] === 'string') return dict[group][key]
        if (typeof dict[key] === 'string') return dict[key]
        return key
      }

      const navItems = [
        { id: 'general', icon: ICONS.general },
        { id: 'translate', icon: ICONS.translate },
        { id: 'providers', icon: ICONS.providers },
        { id: 'search', icon: ICONS.search },
        { id: 'security', icon: ICONS.security },
        { id: 'dictionary', icon: ICONS.dictionary },
        { id: 'favorites', icon: ICONS.favorites },
        { id: 'about', icon: ICONS.about },
      ]

      if (!React) {
        return h('div', { className: 'mr-empty' }, 'React is not available in this DSH build')
      }

      return h('div', { className: `mr-page${settings.animations === false ? ' mr-noanim' : ''}` },
        h('nav', { className: 'mr-nav', 'aria-label': t('nav') },
          h('div', { className: 'mr-nav-title' }, t('nav')),
          navItems.map((item) => h('button', {
            key: item.id,
            type: 'button',
            className: 'mr-nav-item',
            'aria-current': tab === item.id ? 'true' : undefined,
            onClick: () => setTab(item.id),
          }, h(Icon, { path: item.icon }), h('span', null, t('sections', item.id))))),
        h('main', { className: 'mr-main' },
          loading
            ? h('div', { className: 'mr-content' }, h(Spinner), h('span', { style: { marginLeft: '10px' } }, t('loading')))
            : error
              ? h('div', { className: 'mr-content' },
                h(Empty, null, t('failed')),
                h('div', { className: 'mr-code', style: { marginTop: '10px' } }, error),
                h(Button, { onClick: () => window.location.reload() }, t('retry')))
              : h('div', { className: 'mr-content' },
                tab === 'general' ? h(GeneralTab, { settings, setSetting, stats, t, onReload: reloadSettings }) : null,
                tab === 'translate' ? h(TranslateTab, { settings, setSetting, meta, t }) : null,
                tab === 'providers' ? h(ProvidersTab, { settings, meta, setSetting, t }) : null,
                tab === 'search' ? h(SearchTab, { settings, setSetting, t }) : null,
                tab === 'security' ? h(SecurityTab, { settings, meta, setSetting, t }) : null,
                tab === 'dictionary' ? h(DictionaryTab, { settings, setSetting, t, onReload: reloadSettings }) : null,
                tab === 'favorites' ? h(FavoritesTab, { settings, t, onReload: reloadSettings }) : null,
                tab === 'about' ? h(AboutTab, { stats, t, onReload: reloadSettings }) : null)))
    }

    /* ------------------------------------------------------------------ */
    /* Регистрация в штатных слотах настроек DSH                          */
    /* ------------------------------------------------------------------ */

    const NS = 'settings.market-ru'

    const flattenLang = (lang) => {
      const source = LANGS[lang] ?? LANGS.ru
      const out = {}
      const walk = (node, prefix) => {
        for (const [key, value] of Object.entries(node ?? {})) {
          if (value && typeof value === 'object') walk(value, `${prefix}${key}.`)
          else out[`${prefix}${key}`] = String(value)
        }
      }
      walk(source, '')
      return out
    }

    const dictionary = { ru: flattenLang('ru'), en: flattenLang('en') }

    const slotDisposers = []

    const dispatchDispose = (disposer) => {
      if (typeof disposer === 'function') slotDisposers.push(disposer)
      else if (disposer && typeof disposer.dispose === 'function') slotDisposers.push(() => disposer.dispose())
    }

    const resolveSlots = (ctx) => {
      if (!ctx) return null
      if (ctx.slots && typeof ctx.slots.register === 'function') return ctx.slots
      try {
        if (typeof ctx.get === 'function') return ctx.get('slots') ?? null
      } catch {
        /* сервис ещё не поднят */
      }
      return null
    }

    const resolveLocale = (ctx) => {
      if (!ctx) return null
      if (ctx.locale && typeof ctx.locale.register === 'function') return ctx.locale
      try {
        if (typeof ctx.get === 'function') return ctx.get('locale') ?? null
      } catch {
        /* сервис ещё не поднят */
      }
      return null
    }

    const applyAutoLocale = (force = false) => {
      try {
        if (!state.settings.autoLocale && !force) return
        const locale = resolveLocale(ctxRef.ctx)
        if (!locale) return
        let already = false
        try {
          const raw = window.localStorage.getItem(AUTO_LOCALE_KEY)
          already = raw === '1'
        } catch {
          already = false
        }
        if (already && !force) return
        const current = typeof locale.getLocale === 'function' ? locale.getLocale() : null
        const language = String(current ?? navigator.language ?? '').toLowerCase()
        if (!language.startsWith('ru') && typeof locale.setLocale === 'function') {
          locale.setLocale('ru')
        }
        try {
          window.localStorage.setItem(AUTO_LOCALE_KEY, '1')
        } catch {
          /* приватный режим */
        }
      } catch (error) {
        console.warn('[market-ru] locale service unavailable:', error?.message ?? error)
      }
    }

    const bindSettingsSlot = () => {
      const ctx = ctxRef.ctx
      const slots = resolveSlots(ctx)
      if (!slots || typeof slots.register !== 'function') {
        console.warn('[market-ru] слоты недоступны — раздел настроек не зарегистрирован')
        return false
      }
      if (!React) {
        console.warn('[market-ru] React недоступен — раздел настроек не зарегистрирован')
        return false
      }

      const locale = resolveLocale(ctx)
      try {
        if (locale && typeof locale.register === 'function') {
          const dispose = locale.register(NS, dictionary)
          if (typeof dispose === 'function') slotDisposers.push(dispose)
        }
      } catch (error) {
        console.warn('[market-ru] словарь локали не зарегистрирован:', error?.message ?? error)
      }

      const translate = (key) => {
        try {
          if (locale && typeof locale.bind === 'function') return locale.bind(NS)(key)
        } catch {
          /* падаем на локальный словарь */
        }
        return dictionary[activeLang]?.[key] ?? dictionary.ru[key] ?? key
      }

      const Section = (props) => h(MarketRuSection, props ?? {})
      const NavIcon = () => h(Icon, { path: ICONS.general, size: 16 })

      const sectionOptions = {
        name: 'settings.section',
        id: 'market-ru',
        order: 40,
        label: () => translate('nav'),
        locale: NS,
      }

      const registerSection = (options) => {
        const dispose = slots.inject('settings.section', () => slots.register(options, Section))
        dispatchDispose(dispose)
        return true
      }

      try {
        registerSection(sectionOptions)
      } catch (error) {
        console.warn('[market-ru] не удалось зарегистрировать раздел настроек:', error?.message ?? error)
        return false
      }

      try {
        const dispose = slots.inject('settings.section.icon', () => slots.register({ name: 'settings.section.icon', id: 'market-ru' }, NavIcon))
        dispatchDispose(dispose)
      } catch (error) {
        console.warn('[market-ru] иконка раздела не зарегистрирована:', error?.message ?? error)
      }

      console.info('[market-ru] раздел «Русификация» зарегистрирован в настройках DSH')
      return true
    }

    /* ------------------------------------------------------------------ */
    /* Запуск                                                             */
    /* ------------------------------------------------------------------ */

    let disposed = false
    let initialized = false
    let removeFetch = () => {}

    const installStyle = () => {
      if (document.querySelector('style[data-market-ru-css]')) return
      const style = document.createElement('style')
      style.setAttribute('data-market-ru-css', '1')
      style.textContent = CSS
      document.head.appendChild(style)
    }

    const teardown = () => {
      disposed = true
      removeFetch()
      removeFetch = () => {}
      for (const dispose of slotDisposers.splice(0)) {
        try {
          dispose()
        } catch {
          /* уже снят */
        }
      }
      document.querySelectorAll('.mr-toast').forEach((node) => node.remove())
      document.querySelector('style[data-market-ru-css]')?.remove()
    }

    const init = async (ctx) => {
      // Повторный apply (HMR) не должен ставить второй перехват и второй раздел.
      if (initialized || disposed) return
      initialized = true
      ctxRef.ctx = ctx ?? null
      // Подписка на выгрузку ставится до первого await: если плагин выгрузят
      // во время загрузки данных, всё равно всё уберём.
      // Уборка при выгрузке плагина. Событие 'dispose' в Cordis не существует:
      // очистку нужно регистрировать через ctx.effect (disposer-колбэк).
      if (typeof ctx?.effect === 'function') {
        ctx.effect(() => () => teardown(), 'market-ru: runtime')
      } else if (typeof ctx?.on === 'function') {
        // Совместимость со старыми сборками ядра, где событие было.
        ctx.on('dispose', teardown)
      }
      installStyle()
      removeFetch = installInterception()
      await loadHostData().catch(() => {})
      if (disposed) return
      applyAutoLocale(false)
      pump()
      bindSettingsSlot()
    }

    return {
      name: 'dsh-market-ru',
      inject: ['slots', 'locale'],
      apply(ctx) {
        init(ctx).catch((error) => {
          console.error('[market-ru]', error)
          // Видимая диагностика: если клиент упал, пользователь видит причину.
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
          } catch {
            /* даже диагностику не удалось показать */
          }
        })
      },
    }
  },
})
