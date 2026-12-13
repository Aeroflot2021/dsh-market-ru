// Провайдеры машинного перевода.
//
// Каждый провайдер — объект с одинаковым интерфейсом:
//   id, label, short, note, needsKey, fields[], translate(text, options), test(config)
// опционально translateBatch(texts, options) — быстрый пакетный перевод.
//
// Никаких ключей в коде: только публичные эндпоинты либо настройки пользователя
// (settings.providers) и переменные окружения профиля.
//
// Про «бесплатность»: условия сервисов меняются. В UI пишем честно — «по
// состоянию на момент проверки», и всегда оставляем резервную цепочку.
// Проверено в декабре 2026: живы clients5, gtx, MyMemory, Bing; Lingva мертва;
// публичный LibreTranslate требует ключ; Яндекс — платный.

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function request(url, { method = 'GET', headers = {}, body, timeout = 20000, tries = 1 } = {}) {
  let lastError = null
  for (let attempt = 0; attempt < tries; attempt += 1) {
    try {
      const response = await fetch(url, {
        method,
        headers: { 'user-agent': UA, ...headers },
        body,
        signal: AbortSignal.timeout(timeout),
      })
      if (!response.ok) {
        const detail = await response.text().catch(() => '')
        const snippet = detail.replace(/\s+/g, ' ').trim().slice(0, 160)
        throw new Error(`HTTP ${response.status}${snippet ? `: ${snippet}` : ''}`)
      }
      return response
    } catch (error) {
      lastError = error
      if (attempt < tries - 1) await sleep(350 * (attempt + 1))
    }
  }
  throw lastError ?? new Error('request failed')
}

const hasLetters = (text) => /\p{L}/u.test(text)

/** Чистит ответ сервиса от служебных приписок. */
function cleanAnswer(value) {
  if (typeof value !== 'string') return ''
  const out = value.replace(/\s+/g, ' ').trim()
  if (!out) return ''
  if (/MYMEMORY WARNING|QUERY LENGTH LIMIT|INVALID LANGUAGE PAIR|NO TRANSLATION|MAX ALLOWED QUERY/i.test(out)) return ''
  return out
}

/** Режет текст на строки — некоторые эндпоинты не любят \n внутри q. */
function splitLines(text, limit = 40) {
  const lines = String(text)
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  if (!lines.length) return []
  return lines.slice(0, limit)
}

async function measure(task) {
  const started = Date.now()
  try {
    const value = await task()
    return { ok: Boolean(value), ms: Date.now() - started, sample: value ?? '' }
  } catch (error) {
    return { ok: false, ms: Date.now() - started, sample: '', error: String(error?.message ?? error) }
  }
}

const TEXT = 'This plugin turns screenshots into text.'

// --- Google clients5 (батч, основной) ---------------------------------------

const GOOGLE_BATCH_URL = 'https://clients5.google.com/translate_a/t?client=dict-chrome-ex'

function googleParse(body, expected) {
  if (!Array.isArray(body)) return []
  // ["Привет"]  |  [{"trans":"Привет","orig":"Hello"}]  |  [["Привет","Hello"]]
  return body.map((item) => {
    if (typeof item === 'string') return item
    if (item && typeof item === 'object') return String(item.trans ?? item[0] ?? item.text ?? '')
    return ''
  }).filter((value, index) => index < expected || value)
}

async function googleBatch(texts, { sl = 'en', tl = 'ru', timeout = 25000 } = {}) {
  const body = new URLSearchParams()
  for (const text of texts) body.append('q', text)
  const response = await request(`${GOOGLE_BATCH_URL}&sl=${sl}&tl=${tl}`, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body,
    timeout,
    tries: 2,
  })
  const json = await response.json()
  const values = googleParse(json, texts.length)
  if (!values.length) throw new Error('пустой ответ Google')
  return values
}

// --- Bing -------------------------------------------------------------------

async function bingToken() {
  const response = await request('https://www.bing.com/translator?from=en&to=ru', {
    headers: { accept: 'text/html', 'accept-language': 'en-US,en;q=0.9' },
    timeout: 15000,
  })
  const html = await response.text()
  const ig = /IG:"([^"]+)"/.exec(html)?.[1]
  const iid = /data-iid="([^"]+)"/.exec(html)?.[1]
  const m = /params_AbusePreventionHelper\s*=\s*\[(\d+),"([^"]+)"/.exec(html)
  if (!ig || !iid || !m) throw new Error('не удалось получить токен Bing')
  return { ig, iid, key: m[1], token: m[2] }
}

// --- провайдеры -------------------------------------------------------------

export const PROVIDERS = {
  google: {
    id: 'google',
    label: 'Google Translate (clients5, без ключа)',
    short: 'Google',
    note:
      'Публичный endpoint Google без ключа. Быстро (десятки миллисекунд, пакетами до ~30 строк). ' +
      'Лимиты не объявлены, при злоупотреблении возможна временная блокировка IP. Неофициальный.',
    needsKey: false,
    fields: [],
    async translate(text, options = {}) {
      const [value] = await googleBatch([text], options)
      return cleanAnswer(value)
    },
    async translateBatch(texts, options = {}) {
      const out = []
      for (let index = 0; index < texts.length; index += 25) {
        const chunk = texts.slice(index, index + 25)
        const values = await googleBatch(chunk, options)
        for (let position = 0; position < chunk.length; position += 1) out.push(cleanAnswer(values[position] ?? ''))
      }
      return out
    },
    test: (config) => measure(() => PROVIDERS.google.translate(TEXT, config)),
  },

  gtx: {
    id: 'gtx',
    label: 'Google gtx (резервный, без ключа)',
    short: 'Google gtx',
    note:
      'Официальный Translate-эндпоинт Google без ключа. Медленнее clients5 и не умеет пакеты, ' +
      'зато корректно держит переводы строк. Резерв на случай, если clients5 не отвечает.',
    needsKey: false,
    fields: [],
    async translate(text, { sl = 'en', tl = 'ru' } = {}) {
      const response = await request(
        `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`,
        { timeout: 20000, tries: 2 },
      )
      const json = await response.json()
      const segments = Array.isArray(json?.[0]) ? json[0] : []
      const value = segments.map((segment) => (Array.isArray(segment) ? segment[0] ?? '' : '')).join('')
      return cleanAnswer(value)
    },
    test: (config) => measure(() => PROVIDERS.gtx.translate(TEXT, config)),
  },

  mymemory: {
    id: 'mymemory',
    label: 'MyMemory (бесплатный тариф, без ключа)',
    short: 'MyMemory',
    note:
      'Бесплатно около 5000 символов в день на IP без email (с email — 50 000). ' +
      'Один запрос — максимум 500 символов. Память переводов: качество зависит от пары фраз. Данные уходят третьей стороне.',
    needsKey: false,
    fields: [{ key: 'email', label: 'Email для повышенного лимита (необязательно)', type: 'text' }],
    async translate(text, { sl = 'en', tl = 'ru', config = {} } = {}) {
      const chunk = String(text)
      // MyMemory молча обрезает длинные строки до 500 символов — лучше отказаться,
      // чтобы цепочка взяла следующий провайдер и не отдала половину перевода.
      if (chunk.length > 500) throw new Error('mymemory: строка длиннее 500 символов')
      const de = config.email ? `&de=${encodeURIComponent(config.email)}` : ''
      const response = await request(
        `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${sl}|${tl}${de}`,
        { timeout: 15000 },
      )
      const body = await response.json()
      // MyMemory отвечает 200 и кладёт текст ошибки в translatedText —
      // такой ответ нельзя отдавать как перевод и тем более кэшировать.
      if (String(body?.responseStatus ?? '200') !== '200') {
        throw new Error(String(body?.responseData?.translatedText ?? 'mymemory: ошибка сервиса').slice(0, 200))
      }
      return cleanAnswer(body?.responseData?.translatedText)
    },
    async translateBatch(texts, options = {}) {
      const out = []
      for (const text of texts) {
        out.push(await PROVIDERS.mymemory.translate(text, options).catch(() => ''))
        await sleep(120)
      }
      return out
    },
    test: (config) => measure(() => PROVIDERS.mymemory.translate(TEXT, { config })),
  },

  bing: {
    id: 'bing',
    label: 'Bing Translator (без ключа, медленный)',
    short: 'Bing',
    note:
      'Веб-переводчик Bing без ключа: сначала берём токен со страницы, потом платный endpoint. ' +
      'Около секунды на запрос, лимит 1000 символов. Последний резерв перед нейросетью.',
    needsKey: false,
    fields: [],
    async translate(text, { sl = 'en', tl = 'ru' } = {}) {
      const chunk = String(text)
      if (chunk.length > 1000) throw new Error('bing: строка длиннее 1000 символов')
      const { ig, iid, key, token } = await bingToken()
      const body = new URLSearchParams({
        fromLang: sl,
        to: tl,
        text: chunk,
        token,
        key,
      })
      const response = await request(
        `https://www.bing.com/ttranslatev3?isVertical=1&IG=${ig}&IID=${iid}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/x-www-form-urlencoded',
            origin: 'https://www.bing.com',
            referer: 'https://www.bing.com/translator',
          },
          body,
          timeout: 20000,
        },
      )
      const json = await response.json()
      return cleanAnswer(json?.[0]?.translations?.[0]?.text)
    },
    test: (config) => measure(() => PROVIDERS.bing.translate(TEXT, config)),
  },

  yandex: {
    id: 'yandex',
    label: 'Яндекс Переводчик (нужен ключ, платный тариф)',
    short: 'Яндекс',
    note:
      'Официальный API Yandex Cloud: бесплатного тарифа нет. Нужны folderId и IAM- или API-ключ. ' +
      'Цена около 4 $ за 1 млн символов. Лучшее качество для русскоязычных текстов.',
    needsKey: true,
    fields: [
      { key: 'apiKey', label: 'API-ключ', type: 'password' },
      { key: 'folderId', label: 'Folder ID (каталог Yandex Cloud)', type: 'text' },
    ],
    async translate(text, { sl = 'en', tl = 'ru', config = {} } = {}) {
      const apiKey = config.apiKey || process.env.MARKET_RU_YANDEX_API_KEY
      const folderId = config.folderId || process.env.MARKET_RU_YANDEX_FOLDER_ID
      if (!apiKey || !folderId) throw new Error('не заданы ключ и folderId')
      const response = await request('https://translate.api.cloud.yandex.net/translate/v2/translate', {
        method: 'POST',
        headers: { authorization: `Api-Key ${apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          folderId,
          sourceLanguageCode: sl,
          targetLanguageCode: tl,
          texts: [String(text)],
          format: 'PLAIN_TEXT',
        }),
        timeout: 20000,
      })
      const json = await response.json()
      return cleanAnswer(json?.translations?.[0]?.text)
    },
    test: (config) => measure(() => PROVIDERS.yandex.translate(TEXT, { config })),
  },

  libretranslate: {
    id: 'libretranslate',
    label: 'LibreTranslate (свой инстанс или ключ)',
    short: 'LibreTranslate',
    note:
      'Открытый движок перевода. Публичный libretranslate.com с 2025 года требует ключ (от 14 $/мес). ' +
      'Можно указать свой self-hosted инстанс. Ключ хранится в настройках профиля.',
    needsKey: true,
    fields: [
      { key: 'base', label: 'Адрес инстанса', type: 'text', placeholder: 'http://localhost:5000' },
      { key: 'apiKey', label: 'API-ключ (если требуется)', type: 'password' },
    ],
    async translate(text, { sl = 'en', tl = 'ru', config = {} } = {}) {
      const base = String(config.base || 'https://libretranslate.com').replace(/\/+$/, '')
      const response = await request(`${base}/translate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          q: String(text),
          source: sl,
          target: tl,
          format: 'text',
          ...(config.apiKey ? { api_key: config.apiKey } : {}),
        }),
        timeout: 20000,
      })
      const body = await response.json()
      return cleanAnswer(body?.translatedText)
    },
    test: (config) => measure(() => PROVIDERS.libretranslate.translate(TEXT, { config })),
  },

  llm: {
    id: 'llm',
    label: 'Своя нейросеть (OpenAI-совместимый API)',
    short: 'Нейросеть',
    note:
      'Любой OpenAI-совместимый сервер: локальный шлюз, GigaChat, OpenRouter и т.п. ' +
      'Ключ хранится в настройках профиля или в переменных окружения MARKET_RU_LLM_*. Точнее всего переводит интерфейсные тексты.',
    needsKey: true,
    fields: [
      { key: 'base', label: 'Base URL', type: 'text', placeholder: 'https://api.openai.com/v1' },
      { key: 'apiKey', label: 'API-ключ', type: 'password' },
      { key: 'model', label: 'Модель', type: 'text', placeholder: 'gpt-4o-mini' },
    ],
    async translate(text, { config = {} } = {}) {
      const base = String(config.base || process.env.MARKET_RU_LLM_BASE_URL || '').replace(/\/+$/, '')
      const key = config.apiKey || process.env.MARKET_RU_LLM_API_KEY
      const model = config.model || process.env.MARKET_RU_LLM_MODEL || 'GigaChat'
      if (!base || !key) throw new Error('не задан base URL или ключ')
      const response = await request(`${base}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            {
              role: 'system',
              content:
                'Ты технический переводчик. Переведи текст интерфейса плагина с английского на русский. ' +
                'Пиши естественным русским языком, без канцелярита и пояснений. Названия продуктов, команд, ' +
                'файлов и аббревиатуры оставляй как есть. Верни только перевод.',
            },
            { role: 'user', content: String(text) },
          ],
        }),
        timeout: 45000,
      })
      const body = await response.json()
      return cleanAnswer(body?.choices?.[0]?.message?.content)
    },
    test: (config) => measure(() => PROVIDERS.llm.translate(TEXT, { config })),
  },
}

export const PROVIDER_IDS = Object.keys(PROVIDERS)

/** Подпись провайдера для UI. */
export function providerLabel(id) {
  return PROVIDERS[id]?.label ?? id
}

/**
 * Переводит текст, перебирая основного провайдера и резервные.
 * Возвращает { text, provider } — provider может быть null, если все упали.
 */
export async function translateWithChain(text, { chain = ['google'], configs = {}, sl = 'en', tl = 'ru' } = {}) {
  if (typeof text !== 'string' || !text.trim() || !hasLetters(text)) return { text: '', provider: null }
  for (const id of chain) {
    const provider = PROVIDERS[id]
    if (!provider) continue
    try {
      const value = await provider.translate(text, { sl, tl, config: configs[id] ?? {} })
      if (value) return { text: value, provider: id }
    } catch {
      // переходим к следующему провайдеру
    }
  }
  return { text: '', provider: null }
}

/**
 * Пакетный перевод: сначала пробуем быстрый translateBatch, недостающие строки
 * добиваем следующими провайдерами по одной.
 */
export async function translateBatchWithChain(texts, { chain = ['google'], configs = {}, sl = 'en', tl = 'ru' } = {}) {
  const out = new Array(texts.length).fill('')
  const owners = new Array(texts.length).fill(null)
  for (const id of chain) {
    const provider = PROVIDERS[id]
    if (!provider) continue
    const missing = texts.map((text, index) => (text && !out[index] && hasLetters(text) ? index : -1)).filter((index) => index >= 0)
    if (!missing.length) break
    const config = configs[id] ?? {}
    try {
      if (typeof provider.translateBatch === 'function') {
        const values = await provider.translateBatch(missing.map((index) => texts[index]), { sl, tl, config })
        if (!Array.isArray(values) || values.length !== missing.length) {
          // Короткий/битый ответ батча: не доверяем порядку, добиваем по одной ниже.
          throw new Error('batch length mismatch')
        }
        values.forEach((value, position) => {
          if (value) {
            out[missing[position]] = value
            owners[missing[position]] = id
          }
        })
      } else {
        for (const index of missing) {
          try {
            const value = await provider.translate(texts[index], { sl, tl, config })
            if (value) {
              out[index] = value
              owners[index] = id
            }
          } catch {
            // следующая строка
          }
        }
      }
    } catch {
      // следующий провайдер
    }
  }
  const provider = owners.find((id) => id) ?? null
  return { texts: out, provider, owners }
}

/** Проверка соединения с провайдером: живой запрос и замер времени. */
export async function testProvider(id, config = {}) {
  const provider = PROVIDERS[id]
  if (!provider) return { id, ok: false, ms: 0, sample: '', error: 'unknown provider' }
  const result = await provider.test(config)
  return { id, ok: result.ok, ms: result.ms, sample: result.sample, error: result.error }
}
