// Защита технических терминов при машинном переводе.
//
// Заменяет наивную регулярку из lib/ru.mjs: правила применяются к исходной
// строке по порядку приоритета, а диапазоны, пересекающиеся с уже защищёнными,
// отбрасываются — поэтому вложенных токенов не бывает и roundtrip точный.
// Модуль чистый: только строки и регулярные выражения, без Node API, поэтому
// его можно использовать и в основном процессе, и в браузере.
//
// Публичный API:
//   maskTerms(text, { prefix, extra }) -> { masked, tokens, prefix }
//   unmaskTerms(text, tokens, prefix)  -> строка
//   analyzeText(text)                  -> { protectable, ratio }
//   hasProtectable(text)               -> boolean

const DEFAULT_PREFIX = 'XQZ'

// Экранирует спецсимволы регулярки, чтобы строку можно было вставить буквально.
function escapeRegExp(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function asText(value) {
  return typeof value === 'string' ? value : ''
}

// Начало «слова»: пробел, скобка, кавычка или знак препинания.
// Нужно, чтобы правила для путей/команд не цеплялись к середине слова.
const LEFT_BOUNDARY = `(?:^|[\\s([{«"'=,:;])`

// Хвостовая пунктуация предложения не должна попадать в токен.
const TRAILING_PUNCTUATION = new Set([
  '.', ',', ';', ':', '!', '?', '»', '“', '”', '"', "'", '…', ']', '}',
])

// Обрезает хвост диапазона: точки, запятые, кавычки и непарные скобки.
// Для URL «)» в конце снимается только тогда, когда открывающих скобок меньше,
// иначе пострадал бы легальный url вида https://x/a_(b).
function trimSpanEnd(text, start, end) {
  let stop = end
  while (stop > start) {
    const char = text[stop - 1]
    if (TRAILING_PUNCTUATION.has(char)) {
      stop -= 1
      continue
    }
    if (char === ')') {
      const piece = text.slice(start, stop)
      let opens = 0
      let closes = 0
      for (const symbol of piece) {
        if (symbol === '(') opens += 1
        else if (symbol === ')') closes += 1
      }
      if (closes > opens) {
        stop -= 1
        continue
      }
    }
    break
  }
  return stop
}

// --- списки терминов -------------------------------------------------------

// Аббревиатуры, бренды и названия технологий, которые не переводятся.
// Именно белый список: строки вида ALL/USED/HERE сюда не попадают и остаются
// обычной прозой. Сортировка по длине важна: Node.js должен проверяться
// раньше Node, JavaScript — раньше Java.
const TERMS = [
  // аббревиатуры
  'DSH', 'MCP', 'LLM', 'LLMs', 'API', 'APIs', 'CLI', 'CLIs', 'SDK', 'SDKs',
  'UI', 'UX', 'JSON', 'JSONL', 'YAML', 'TOML', 'HTTP', 'HTTPS', 'URL', 'URLs',
  'URI', 'HTML', 'CSS', 'JS', 'TS', 'XML', 'CSV', 'PDF', 'PNG', 'SVG', 'JPG',
  'JPEG', 'GIF', 'ZIP', 'SSE', 'TTS', 'STT', 'OCR', 'SQL', 'GPU', 'CPU', 'RAM',
  'ROM', 'RAG', 'WSL', 'WSL2', 'MIT', 'README', 'CHANGELOG', 'LICENSE', 'NPM',
  'PNPM', 'SSH', 'TLS', 'SSL', 'DNS', 'RPC', 'REPL', 'WASM', 'REST', 'GRPC',
  'gRPC', 'SSO', 'OAuth', 'JWT', 'CRUD', 'DOM', 'CDN', 'PTY', 'TTY', 'IDE',
  'VM', 'VPS', 'CI', 'CD', 'PR', 'PRs', 'OS', 'IPC', 'AST', 'ORM', 'SPA',
  'SSR', 'CSR', 'PWA', 'WebSocket', 'WebRTC', 'AI', 'AGI', 'ML', 'NLP',
  // платформы и бренды
  'OpenAI', 'Anthropic', 'DeepSeek', 'Claude', 'ChatGPT', 'Gemini', 'Copilot',
  'GitHub', 'GitLab', 'Git', 'npm', 'pnpm', 'yarn', 'Deno', 'Bun', 'Node',
  'Node.js', 'TypeScript', 'JavaScript', 'Python', 'Rust', 'Java', 'Kotlin',
  'Swift', 'PHP', 'Ruby', 'Windows', 'macOS', 'Linux', 'Ubuntu', 'Debian',
  'Fedora', 'PowerShell', 'Bash', 'Zsh', 'Docker', 'Kubernetes', 'PostgreSQL',
  'MySQL', 'SQLite', 'MongoDB', 'Redis', 'React', 'Vue', 'Svelte', 'Angular',
  'Next.js', 'Nuxt', 'Vite', 'Webpack', 'Rollup', 'esbuild', 'Electron',
  'Cordis', 'Koishi', 'Satori', 'Obsidian', 'Notion', 'Telegram', 'Discord',
  'Slack', 'Figma', 'Chrome', 'Firefox', 'Safari', 'JetBrains', 'VSCode',
  'VS Code', 'Homebrew', 'Chocolatey', 'Winget', 'Nginx', 'Apache',
  'Cloudflare', 'Netlify', 'Vercel', 'Supabase', 'Firebase', 'Ollama',
]

const TERM_RE = new RegExp(
  `\\b(?:${[...new Set(TERMS)].sort((a, b) => b.length - a.length).map(escapeRegExp).join('|')})\\b`,
  'g',
)

// Расширения файлов, которые считаем техническими.
const FILE_EXTENSIONS = [
  'mjs', 'cjs', 'mts', 'cts', 'jsx', 'tsx', 'js', 'ts', 'json', 'jsonc',
  'json5', 'jsonl', 'yaml', 'yml', 'toml', 'md', 'mdx', 'txt', 'css', 'scss',
  'sass', 'less', 'html', 'htm', 'xml', 'svg', 'png', 'jpeg', 'jpg', 'webp',
  'gif', 'ico', 'pdf', 'zip', 'gz', 'tgz', 'bz2', 'xz', 'tar', 'exe', 'msi',
  'dll', 'so', 'dylib', 'sh', 'bash', 'zsh', 'ps1', 'psm1', 'bat', 'cmd', 'py',
  'rb', 'go', 'rs', 'java', 'kt', 'kts', 'swift', 'php', 'lua', 'pl', 'sql',
  'db', 'sqlite', 'lock', 'patch', 'diff', 'log', 'map', 'wasm', 'ini', 'cfg',
  'conf', 'env',
]

const FILE_EXT_SOURCE = [...new Set(FILE_EXTENSIONS)]
  .sort((a, b) => b.length - a.length)
  .map(escapeRegExp)
  .join('|')

// --- правила ---------------------------------------------------------------
//
// Каждое правило — регулярка с флагом g. Необязательные поля:
//   group  — номер группы с защищаемым фрагментом (группа идёт в конце match);
//   trim   — обрезать хвостовую пунктуацию (по умолчанию true);
//   accept — дополнительная проверка match (см. модели).

const RULES = [
  // 1. Блоки кода целиком, вместе с ограничителями: переводить внутри нечего.
  { re: /```[\s\S]*?(?:```|$)/g, trim: false },
  // 2. Inline-код `...`.
  { re: /`[^`\n]+`/g, trim: false },
  // 3. Строки-команды: «$ ...» и «dsh ...» от начала строки до перевода строки.
  { re: /(?:^|\n)(\$ [^\n]*|dsh [^\n]*)/g, group: 1, trim: false },

  // 4. Флаги: --flag и --flag=value.
  { re: new RegExp(`${LEFT_BOUNDARY}(--[A-Za-z][A-Za-z0-9-]*(?:=[^\\s,;)]*)?)`, 'g'), group: 1 },

  // 5. URL; кавычки и скобки вокруг снимаются в trimSpanEnd.
  { re: /https?:\/\/[^\s<>"'`«»]+/gi },

  // 6. Пути Windows: C:\..., D:/... Собираются из латинских «кусков», пробелы
  //    разрешены только внутри каталогов («Program Files»): иначе правило
  //    съело бы соседние слова вроде «C:\dev\app.json и дальше».
  { re: /\b[A-Za-z]:[\\/](?:[A-Za-z0-9._~@%+,$&!'\-\[\](){}]+(?: [A-Za-z0-9._~@%+,$&!'\-\[\](){}]+)*[\\/])*[A-Za-z0-9._~@%+,$&!'\-\[\](){}]+[\\/]?/g },
  // 7. Абсолютные POSIX-пути: /usr/local/...
  { re: new RegExp(`${LEFT_BOUNDARY}((?:\\/[A-Za-z0-9._@+~-]+){2,}\\/?)`, 'g'), group: 1 },
  // 8. Относительные пути: ./config.json, ../x, ~/.dsh/x.
  { re: new RegExp(`${LEFT_BOUNDARY}((?:\\.\\.?\\/|~\\/)[A-Za-z0-9._@+~-]+(?:\\/[A-Za-z0-9._@+~-]+)*)`, 'g'), group: 1 },

  // 9. Переменные окружения и шаблонные плейсхолдеры.
  { re: /\$\{[A-Za-z_][A-Za-z0-9_]*\}/g, trim: false },
  { re: /\$[A-Za-z_][A-Za-z0-9_]*/g, trim: false },
  { re: /%[A-Za-z_][A-Za-z0-9_]*%/g, trim: false },
  { re: /\{\{[A-Za-z_][A-Za-z0-9_.-]*\}\}/g, trim: false },
  { re: /\{[A-Za-z_][A-Za-z0-9_.-]*\}/g, trim: false },

  // 10. Пакеты: @scope/name (в т.ч. с версией) и name@1.2.3.
  { re: /@[A-Za-z0-9][A-Za-z0-9._-]*\/[A-Za-z0-9][A-Za-z0-9._-]*(?:@[^\s,;)]+)?/g },
  { re: /\b[A-Za-z][A-Za-z0-9._-]*@\d+\.\d+\.\d+(?:[-+][A-Za-z0-9.-]+)?/g },

  // 11. owner/repo (в том числе с вложенным путём).
  { re: new RegExp(`${LEFT_BOUNDARY}([A-Za-z][A-Za-z0-9._-]*(?:\\/[A-Za-z][A-Za-z0-9._-]*)+)`, 'g'), group: 1 },

  // 12. Имена файлов с расширением и glob-виды «*.mjs».
  { re: new RegExp(`${LEFT_BOUNDARY}([A-Za-z0-9_][A-Za-z0-9_.-]*\\.(?:${FILE_EXT_SOURCE}))\\b`, 'g'), group: 1 },
  { re: new RegExp(`\\*\\.(?:${FILE_EXT_SOURCE})\\b`, 'g') },

  // 13. Модели: gpt-4o, claude-3.5-sonnet, deepseek-v4.1-flash, Llama-3.1-70B.
  //     Семейство + «хвост», в котором обязана быть цифра (иначе это проза).
  {
    re: /\b(?:gpt|chatgpt|claude|deepseek|llama|mistral|mixtral|gemini|qwen|gemma|phi|grok|command|nemotron|glm|kimi)[-_ ]?[A-Za-z0-9][A-Za-z0-9._-]*/gi,
    accept: (match) => /\d/.test(match[0]),
  },

  // 14. Версии: v1.2.3, 3.0.0, 1.2.3-beta.1.
  { re: /\bv?\d+\.\d+\.\d+(?:[-+][A-Za-z0-9][A-Za-z0-9.-]*)?/gi },

  // 15. Email.
  { re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?\.[A-Za-z]{2,}\b/g },

  // 16. Хэши: sha256:..., UUID, полные 64/40-символьные hex.
  { re: /\b(?:sha1|sha224|sha256|sha384|sha512|md5|blake2[bs]?|blake3):[0-9a-f]{6,128}\b/gi },
  { re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi },
  { re: /\b[0-9a-f]{64}\b/gi },
  { re: /\b[0-9a-f]{40}\b/gi },

  // 17. Технические аббревиатуры и бренды из белого списка.
  { re: TERM_RE, terms: true },

  // 18. Голые версии рядом с продуктом: «Windows 11», «Node 22», «Python 3.12».
  {
    re: /(?:Windows|macOS|Linux|Ubuntu|Debian|Fedora|Node(?:\.js)?|npm|pnpm|React|Vue|Angular|Svelte|Electron|Python|TypeScript|JavaScript|Chrome|Firefox|PowerShell|Bash|DSH|Cordis|iOS|Android|Express|Next\.js|Vite|Docker)\s+(\d+(?:\.\d+){0,2})/g,
    group: 1,
  },

  // 19. npm-идентификаторы с дефисами: dsh-market-ru, my-plugin.
  //     Идут последними, чтобы не откусить часть пути, файла или модели.
  { re: new RegExp(`${LEFT_BOUNDARY}([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`, 'g'), group: 1 },
]

// Регулярка пользовательского словаря: длинные строки проверяются первыми,
// чтобы «dsh-market-ru» не был перехвачен более коротким «dsh».
function buildExtraRegex(extra) {
  const terms = extra
    .filter((item) => typeof item === 'string' && item.length > 0)
    .sort((a, b) => b.length - a.length)
  if (!terms.length) return null
  return new RegExp(terms.map(escapeRegExp).join('|'), 'g')
}

// --- сбор защищаемых диапазонов --------------------------------------------

function collectSpans(text, extra = [], options = {}) {
  const spans = []
  if (!text) return spans

  const taken = new Uint8Array(text.length)
  const rules = []
  const extraRegex = buildExtraRegex(Array.isArray(extra) ? extra : [])
  if (extraRegex) rules.push({ re: extraRegex, trim: false })
  rules.push(...(options.terms === false ? RULES.filter((rule) => !rule.terms) : RULES))

  for (const rule of rules) {
    const re = rule.re
    re.lastIndex = 0
    let match = re.exec(text)
    while (match) {
      const raw = match[0]
      if (!raw.length) {
        re.lastIndex += 1
        match = re.exec(text)
        continue
      }

      let start = match.index
      let end = start + raw.length
      if (rule.group) {
        const piece = match[rule.group]
        if (!piece) {
          match = re.exec(text)
          continue
        }
        start = end - piece.length
        end = start + piece.length
      }

      if (rule.accept && !rule.accept(match)) {
        match = re.exec(text)
        continue
      }
      if (rule.trim !== false) end = trimSpanEnd(text, start, end)

      if (end > start) {
        let free = true
        for (let index = start; index < end; index += 1) {
          if (taken[index]) {
            free = false
            break
          }
        }
        if (free) {
          for (let index = start; index < end; index += 1) taken[index] = 1
          spans.push({ start, end })
        }
      }

      match = re.exec(text)
    }
  }

  spans.sort((a, b) => a.start - b.start)
  return spans
}

// Если в строке уже встречается служебный префикс, берём следующий свободный:
// XQ0Z, XQ1Z, ... — иначе разметка перепутается при восстановлении.
function uniquePrefix(text, preferred) {
  if (!text.includes(preferred)) return preferred
  for (let index = 0; ; index += 1) {
    const candidate = `XQ${index}Z`
    if (!text.includes(candidate)) return candidate
  }
}

// --- публичный API ---------------------------------------------------------

/**
 * Прячет технические фрагменты за нумерованными токенами.
 * @param {string} text
 * @param {{ prefix?: string, extra?: string[] }} [options]
 * @returns {{ masked: string, tokens: string[], prefix: string }}
 */
export function maskTerms(text, options = {}) {
  const source = asText(text)
  const extra = Array.isArray(options.extra) ? options.extra : []
  const preferred =
    typeof options.prefix === 'string' && options.prefix ? options.prefix : DEFAULT_PREFIX
  const prefix = uniquePrefix(source, preferred)

  const spans = collectSpans(source, extra, options)
  if (!spans.length) return { masked: source, tokens: [], prefix }

  const tokens = []
  let masked = ''
  let cursor = 0
  for (const span of spans) {
    masked += source.slice(cursor, span.start)
    const index = tokens.push(source.slice(span.start, span.end)) - 1
    masked += `${prefix}${index}${prefix}`
    cursor = span.end
  }
  masked += source.slice(cursor)
  return { masked, tokens, prefix }
}

/**
 * Возвращает исходные фрагменты на место токенов.
 * @param {string} text
 * @param {string[]} tokens
 * @param {string} [prefix]
 * @returns {string}
 */
export function unmaskTerms(text, tokens, prefix = DEFAULT_PREFIX) {
  const source = asText(text)
  const list = Array.isArray(tokens) ? tokens : []
  const safePrefix = typeof prefix === 'string' && prefix ? prefix : DEFAULT_PREFIX
  if (!source || !list.length) return source

  const pattern = new RegExp(`${escapeRegExp(safePrefix)}(\\d+)${escapeRegExp(safePrefix)}`, 'g')
  return source.replace(pattern, (match, index) => {
    const value = list[Number(index)]
    return typeof value === 'string' ? value : match
  })
}

/**
 * Сколько фрагментов защищается и какую долю строки они занимают —
 * подсказка для интерфейса.
 * @param {string} text
 * @returns {{ protectable: number, ratio: number }}
 */
export function analyzeText(text) {
  const source = asText(text)
  const spans = collectSpans(source)
  if (!spans.length || !source.length) return { protectable: spans.length, ratio: 0 }

  let size = 0
  for (const span of spans) size += span.end - span.start
  return { protectable: spans.length, ratio: size / source.length }
}

/**
 * Есть ли в строке что защищать.
 * @param {string} text
 * @returns {boolean}
 */
export function hasProtectable(text) {
  return collectSpans(asText(text)).length > 0
}
