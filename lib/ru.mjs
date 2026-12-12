// Улучшенный переводчик строк каталога.
//
// Чем отличается от наивного «отправить строку в Google»:
//   1. защищает термины, команды, пути и ссылки от перевода;
//   2. пропускает строки, которые уже по-русски (или без букв);
//   3. пробует второй движок, если первый не ответил;
//   4. чистит машинный текст: тире, кавычки, пробелы, заглавные буквы.
import { readFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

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

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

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

async function googleTranslate(text, { sl = 'en', tl = 'ru', tries = 3 } = {}) {
  const url =
    'https://clients5.google.com/translate_a/t?client=dict-chrome-ex' +
    `&sl=${sl}&tl=${tl}&q=${encodeURIComponent(text)}`
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      const response = await fetch(url, {
        headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' },
        signal: AbortSignal.timeout(20000),
      })
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const body = await response.json()
      // Google отдаёт массив предложений; склеиваем их через пробел, иначе слова слипаются.
      const parts = Array.isArray(body) ? body.flat(3).filter((item) => typeof item === 'string') : []
      const out = parts.join(' ').replace(/\s+/g, ' ').trim()
      if (out) return out
      throw new Error('empty answer')
    } catch (error) {
      if (attempt === tries - 1) return ''
      await sleep(400 * (attempt + 1))
    }
  }
  return ''
}

async function myMemoryTranslate(text, { sl = 'en', tl = 'ru' } = {}) {
  const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${sl}|${tl}`
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
    if (!response.ok) return ''
    const body = await response.json()
    const out = body?.responseData?.translatedText
    if (typeof out !== 'string') return ''
    if (/MYMEMORY WARNING|QUERY LENGTH LIMIT/i.test(out)) return ''
    return out
  } catch {
    return ''
  }
}

/** Конфигурация «своей модели» из окружения профиля. */
export function llmConfig() {
  const base = process.env.MARKET_RU_LLM_BASE_URL
  const key = process.env.MARKET_RU_LLM_API_KEY
  if (!base || !key) return null
  return {
    base: base.replace(/\/+$/, ''),
    key,
    model: process.env.MARKET_RU_LLM_MODEL || 'GigaChat',
  }
}

const LLM_SYSTEM =
  'Ты технический переводчик. Переведи текст интерфейса плагина с английского на русский. ' +
  'Пиши естественным русским языком, без канцелярита, не добавляй пояснений. ' +
  'Названия продуктов, пакетов, команд, файлов и аббревиатуры оставляй как есть. ' +
  'Верни только перевод, без кавычек и без вступлений.'

async function llmTranslate(text, config) {
  try {
    const response = await fetch(`${config.base}/chat/completions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${config.key}`,
      },
      body: JSON.stringify({
        model: config.model,
        temperature: 0.2,
        messages: [
          { role: 'system', content: LLM_SYSTEM },
          { role: 'user', content: text },
        ],
      }),
      signal: AbortSignal.timeout(60000),
    })
    if (!response.ok) return ''
    const body = await response.json()
    const out = body?.choices?.[0]?.message?.content
    return typeof out === 'string' ? out.trim() : ''
  } catch {
    return ''
  }
}

/** Выбирает движок: своя модель (если настроена) или Google. */
export async function translate(text, { sl = 'en', tl = 'ru', engine = 'google' } = {}) {
  if (typeof text !== 'string' || !text.trim()) return ''
  if (engine === 'llm') {
    const config = llmConfig()
    if (config) {
      const result = await llmTranslate(text, config)
      if (result) return result
    }
  }
  const first = await googleTranslate(text, { sl, tl })
  if (first) return first
  const second = await myMemoryTranslate(text, { sl, tl })
  return second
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
export async function translateSmart(text, { polishOutput = true, engine = 'google' } = {}) {
  if (typeof text !== 'string' || !text.trim()) return ''
  if (isRussian(text)) return text.trim()
  if (!/[A-Za-z]{2}/.test(text)) return text.trim()
  const { masked, tokens } = maskText(text)
  const raw = await translate(masked, { engine })
  const restored = raw ? unmaskText(raw, tokens) : ''
  if (!restored) return ''
  return polishOutput ? polish(restored) : restored
}

/** Пакетный перевод с ограничением параллельности. */
export async function translateBatch(texts, { concurrency = 6, sl = 'en', engine = 'google' } = {}) {
  const out = new Map()
  const queue = [...new Set(texts)].filter((text) => typeof text === 'string' && text.trim())
  const worker = async () => {
    while (queue.length > 0) {
      const text = queue.shift()
      const ru = await translateSmart(text, { polishOutput: false, engine })
      if (ru) out.set(text, ru)
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, Math.max(queue.length, 1)) }, () => worker()),
  )
  return out
}
