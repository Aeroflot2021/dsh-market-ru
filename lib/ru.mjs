// Улучшенный переводчик строк каталога.
//
// Чем отличается от наивного «отправить строку в Google»:
//   1. защищает термины, команды, пути и ссылки от перевода;
//   2. пропускает строки, которые уже по-русски (или без букв);
//   3. перебирает цепочку провайдеров (основной + резервные) из lib/providers.mjs;
//   4. чистит машинный текст: тире, кавычки, пробелы, заглавные буквы.
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PROVIDERS, translateWithChain } from './providers.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const bundleDir = join(here, '..')

export const dict = (() => {
  for (const file of [join(bundleDir, 'data.json'), join(bundleDir, 'data', 'dictionary.json')]) {
    try {
      if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'))
    } catch {
      /* следующий вариант */
    }
  }
  return { descriptions: {}, categories: {} }
})()

// --- защита терминов -------------------------------------------------------

const PROTECTED_TERMS =
  /\b(?:DSH|MCP|LLM|LLMs|API|APIs|CLI|SDK|UI|UX|JSON|YAML|TOML|HTTP|HTTPS|WebSocket|SSE|TTS|STT|OCR|SQLite|npm|pnpm|Node\.js|TypeScript|JavaScript|Python|Rust|Go|GPU|CPU|RAM|RAG|OpenAI|DeepSeek|Claude|Anthropic|GitHub|GitLab|Cursor|Windsurf|Electron|Obsidian|Notion|Telegram|Discord|Slack|Windows|macOS|Linux|WSL|Docker|Kubernetes|PostgreSQL|Redis|Vue|React)\b/g

const MASKS = [
  /https?:\/\/[^\s)"'«»]+/g,
  /`[^`]+`/g,
  /\{[A-Za-z0-9_]+\}/g,
  /\b[A-Za-z][\w.-]*\/[A-Za-z][\w.-]*\b/g, // owner/repo, scoped packages
  PROTECTED_TERMS,
]

/** Прячет «непереводимое» за латинские токены и возвращает их обратно. */
export function maskText(text) {
  const tokens = []
  // Если в тексте уже есть служебные токены (XQZ0XQZ), берём другой префикс,
  // иначе разметка перепутается при восстановлении.
  let prefix = 'XQZ'
  for (let index = 0; text.includes(prefix); index += 1) prefix = `XQ${index}Z`
  let out = text
  for (const pattern of MASKS) {
    out = out.replace(new RegExp(pattern.source, pattern.flags), (match) => {
      const index = tokens.push(match) - 1
      return `${prefix}${index}${prefix}`
    })
  }
  return { masked: out, tokens, prefix }
}

export function unmaskText(text, tokens, prefix = 'XQZ') {
  const pattern = new RegExp(`${prefix}(\\d+)${prefix}`, 'g')
  return text.replace(pattern, (match, index) => tokens[Number(index)] ?? match)
}

// --- определение языка -----------------------------------------------------

export function cyrillicRatio(text) {
  const letters = text.match(/[A-Za-zА-Яа-яЁё]/g) ?? []
  if (!letters.length) return 0
  const cyrillic = text.match(/[А-Яа-яЁё]/g) ?? []
  return cyrillic.length / letters.length
}

export function isRussian(text) {
  // Смешанные строки («Простой плагин для GitHub») уже частично переведены:
  // не гоняем их через машинный перевод заново, если нет явной английской речи.
  const ratio = cyrillicRatio(text)
  if (ratio > 0.55) return true
  if (ratio <= 0.3) return false
  return !/\b(the|and|with|for|your|this|from|into|that|are|its)\b/i.test(text)
}

// --- движки перевода -------------------------------------------------------

/** Строит цепочку провайдеров из настроек (совместимо со старым engine-only API). */
export function chainFor({ engine = 'google', fallbacks = [], settings } = {}) {
  const source = settings && settings.engine ? settings : { engine, fallbacks }
  const list = [source.engine, ...(source.fallbacks ?? [])].filter((id) => id in PROVIDERS)
  const unique = [...new Set(list)]
  return unique.length ? unique : ['google']
}

/** Статистика обращений к переводчикам (в памяти процесса). */
export const usage = {
  requests: 0,
  hits: 0,
  failures: 0,
  byProvider: {},
  lastError: null,
  reset() {
    this.requests = 0
    this.hits = 0
    this.failures = 0
    this.byProvider = {}
    this.lastError = null
  },
}

function noteAttempt({ id, ok }) {
  usage.requests += 1
  if (ok) {
    usage.hits += 1
    usage.byProvider[id] = (usage.byProvider[id] ?? 0) + 1
  } else {
    usage.failures += 1
    usage.lastError = id
  }
}

/** Учесть попытку провайдера (для статистики в настройках). */
export function recordAttempt(id, ok) {
  noteAttempt({ id: id ?? 'unknown', ok: Boolean(ok) })
}

/** Переводит строку по цепочке провайдеров. Возвращает { text, provider }. */
export async function translate(text, { sl = 'en', tl = 'ru', engine = 'google', fallbacks = [], settings } = {}) {
  if (typeof text !== 'string' || !text.trim()) return { text: '', provider: null }
  const result = await translateWithChain(text, {
    chain: chainFor({ engine, fallbacks, settings }),
    configs: settings?.providers ?? {},
    sl,
    tl,
  })
  if (result.provider) noteAttempt({ id: result.provider, ok: true })
  else if (text.trim()) noteAttempt({ id: engineForStats(engine), ok: false })
  return { text: result.text, provider: result.provider }
}

function engineForStats(engine) {
  return engine || 'google'
}

// --- причёсывание ----------------------------------------------------------

const TERM_FIXES = [
  [/\bDeepSeek Harness\b/g, 'DeepSeek Harness'],
  [/\bDSH\b/g, 'DSH'],
  [/\bMCP\b/g, 'MCP'],
]

/** Аккуратно правит машинный перевод, не меняя смысла. */
export function polish(text) {
  if (typeof text !== 'string' || !text.trim()) return ''
  let out = text.replace(/\r/g, '').replace(/[ \t]+/g, ' ').trim()
  out = out.replace(/\s+([,.;:!?])/g, '$1')
  out = out.replace(/([,;:])(?=[^\s\d])/g, '$1 ')
  out = out.replace(/\(\s+/g, '(').replace(/\s+\)/g, ')')
  out = out.replace(/ +-{1,2} +/g, ' — ')
  out = out.replace(/(^|[.!?]\s+)"([^"]{1,400})"/g, '$1«$2»')
  out = out.replace(/"([^"\n]{1,400})"/g, '«$1»')
  out = out.replace(/(^|[.!?]\s+)([а-яёa-z])/g, (_, prefix, letter) => prefix + letter.toUpperCase())
  out = out.replace(/\b([А-Яа-яЁё]+)\s+\1\b/gi, '$1')
  for (const [pattern, replacement] of TERM_FIXES) out = out.replace(pattern, replacement)
  return out
}

/**
 * Полный путь перевода строки каталога:
 * уже русское -> как есть; иначе маскировка, перевод, восстановление, полировка.
 */
export async function translateSmart(text, { polishOutput = true, engine = 'google', fallbacks = [], settings } = {}) {
  if (typeof text !== 'string' || !text.trim()) return ''
  if (isRussian(text)) return text.trim()
  if (!/[A-Za-z]{2}/.test(text)) return text.trim()
  const { masked, tokens, prefix } = maskText(text)
  const result = await translate(masked, { engine, fallbacks, settings })
  const restored = result.text ? unmaskText(result.text, tokens, prefix) : ''
  if (!restored) return ''
  return polishOutput ? polish(restored) : restored
}

/** Пакетный перевод с ограничением параллельности. */
export async function translateBatch(texts, { concurrency = 6, sl = 'en', engine = 'google', fallbacks = [], settings } = {}) {
  const out = new Map()
  const queue = [...new Set(texts)].filter((text) => typeof text === 'string' && text.trim())
  const worker = async () => {
    while (queue.length > 0) {
      const text = queue.shift()
      const ru = await translateSmart(text, { polishOutput: false, engine, fallbacks, settings })
      if (ru) out.set(text, ru)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(queue.length, 1)) }, () => worker()),
  )
  return out
}
