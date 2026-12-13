// Пользовательский словарь плагина «DSH Market RU»: пары «фраза → перевод»,
// которые применяются раньше машинного перевода.
//
// Модуль чистый: ни файловой системы, ни сети, ни глобального состояния, поэтому
// его можно звать и из хоста, и из браузерного клиента. Входные форматы:
//   • объект { «фраза»: «перевод» } — как в настройках userDictionary
//   • массив пар ['фраза', 'перевод'], массив строк 'фраза=перевод',
//     массив объектов { source, target }
//   • JSON-строка с любым из этих вариантов (или с конвертом exportJson)
//
// Границы слов Unicode-aware: «API» меняется в «API-клиент», но не внутри
// «APIClient» и не внутри русской «апишка». Для кириллицы «таймер» не ломает
// «таймерами» — каждую словоформу пользователь добавляет отдельной записью.
//
// Замены идут одним проходом слева направо по исходной строке (String.replace
// с одной сборной регуляркой не пересканирует результат), поэтому запись вида
// «API → API-интерфейс» вместе с «API-интерфейс → интерфейс» не зацикливается.

/** Те же лимиты, что в lib/settings.mjs, но продублированы ради чистоты модуля. */
export const DICTIONARY_LIMITS = Object.freeze({
  entries: 2000,
  key: 120,
  value: 240,
  bytes: 1024 * 1024,
})

const PLUGIN_ID = 'dsh-market-ru'
const DICTIONARY_KIND = 'dictionary'
const EXPORT_VERSION = 1
const MAX_WARNINGS = 50

// Класс «буква, цифра или подчёркивание» — то, что не должно разрываться заменой.
const WORD = '\\p{L}\\p{N}_'
const LEFT_EDGE = `(?<![${WORD}])`
const RIGHT_EDGE = `(?![${WORD}])`

/** trim + схлопывание пробелов; регистр сохраняется. Не-строки дают ''. */
export function normalizeKey(source) {
  if (typeof source !== 'string') return ''
  return source.trim().replace(/\s+/g, ' ')
}

/**
 * Приводит одну запись к { source, target } или null.
 * Поддерживает {source,target}, ['фраза','перевод'] и 'фраза=перевод'.
 * Лимиты длины здесь не проверяются — это делает parseEntries().
 */
export function normalizeEntry(entry) {
  let source
  let target
  if (typeof entry === 'string') {
    const eq = entry.indexOf('=')
    if (eq <= 0) return null
    source = entry.slice(0, eq)
    target = entry.slice(eq + 1)
  } else if (Array.isArray(entry)) {
    if (entry.length < 2) return null
    source = entry[0]
    target = entry[1]
  } else if (entry && typeof entry === 'object') {
    source = entry.source
    target = entry.target
  } else {
    return null
  }
  const cleanSource = normalizeKey(source)
  const cleanTarget = normalizeKey(target)
  if (!cleanSource || !cleanTarget) return null
  return { source: cleanSource, target: cleanTarget }
}

/** Пара из двух строк без '=' — это одна запись, а не список из двух. */
function isPair(value) {
  return value.length === 2
    && typeof value[0] === 'string'
    && typeof value[1] === 'string'
    && !value[0].includes('=')
    && !value[1].includes('=')
}

/** Объект { «фраза»: «перевод» } → массив сырых записей. */
function fromObject(raw) {
  return Object.entries(raw).map(([source, target]) => ({ source, target }))
}

/**
 * Разбирает вход в { entries, rejected }.
 * Дедупликация — по source без учёта регистра (первая запись выигрывает);
 * пустые, нестроковые, слишком длинные и лишние записи отбрасываются.
 */
export function parseEntries(input) {
  const entries = []
  const seen = new Set()
  let rejected = 0

  let list
  if (typeof input === 'string') {
    const trimmed = input.trim()
    if (!trimmed) return { entries, rejected }
    try {
      list = JSON.parse(trimmed)
    } catch {
      // Строка — это JSON по контракту; не разобрали — отбросили весь ввод.
      return { entries, rejected: 1 }
    }
  } else {
    list = input
  }

  if (list == null) return { entries, rejected }
  if (typeof list !== 'object') return { entries, rejected: 1 }

  let rawList
  if (Array.isArray(list)) {
    rawList = isPair(list) ? [list] : list
  } else if (Array.isArray(list.entries)) {
    // Конверт exportJson: { plugin, kind, version, exportedAt, entries }.
    rawList = list.entries
  } else if (list.entries && typeof list.entries === 'object') {
    rawList = fromObject(list.entries)
  } else {
    rawList = fromObject(list)
  }

  for (const raw of rawList) {
    if (entries.length >= DICTIONARY_LIMITS.entries) {
      rejected += 1
      continue
    }
    const entry = normalizeEntry(raw)
    if (!entry) {
      rejected += 1
      continue
    }
    if (entry.source.length > DICTIONARY_LIMITS.key || entry.target.length > DICTIONARY_LIMITS.value) {
      rejected += 1
      continue
    }
    const key = entry.source.toLowerCase()
    if (seen.has(key)) {
      rejected += 1
      continue
    }
    seen.add(key)
    entries.push(entry)
  }

  return { entries, rejected }
}

/** Экранирование всех спецсимволов регулярных выражений. */
function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/** «API клиент» → «API\s+клиент»: слова фразы могут разделять любые пробелы. */
function phrasePattern(source) {
  return normalizeKey(source)
    .split(' ')
    .map((word) => escapeRegExp(word))
    .join('\\s+')
}

/**
 * Индекс словаря: длинные фразы раньше коротких, у каждой — готовая регулярка
 * с Unicode-границами слов. Флаг g: после test() сбрасывайте lastIndex.
 */
export function createIndex(dictionary) {
  const { entries } = parseEntries(dictionary)
  return entries
    .map((entry) => ({
      source: entry.source,
      target: entry.target,
      regex: new RegExp(`${LEFT_EDGE}${phrasePattern(entry.source)}${RIGHT_EDGE}`, 'giu'),
    }))
    .sort((a, b) => b.source.length - a.source.length || a.source.localeCompare(b.source, 'ru'))
}

/**
 * Применяет словарь к тексту. Регистронезависимо, самые длинные фразы первыми,
 * только целые слова, один проход. applied — реально сработавшие записи
 * в порядке появления в тексте, без повторов.
 */
export function applyDictionary(text, dictionary) {
  const unchanged = { text: typeof text === 'string' ? text : '', applied: [] }
  if (typeof text !== 'string' || text.length === 0) return unchanged

  const { entries } = parseEntries(dictionary)
  if (entries.length === 0) return unchanged

  // Одна сборная регулярка: альтернативы от длинных к коротким, поэтому
  // «API клиент» выигрывает у «API», а результат replace не пересканируется.
  const pattern = entries
    .slice()
    .sort((a, b) => b.source.length - a.source.length)
    .map((entry) => phrasePattern(entry.source))
    .join('|')
  const regex = new RegExp(`${LEFT_EDGE}(?:${pattern})${RIGHT_EDGE}`, 'giu')
  const byKey = new Map(entries.map((entry) => [entry.source.toLowerCase(), entry]))
  const applied = []
  const seen = new Set()

  const result = text.replace(regex, (match) => {
    const entry = byKey.get(normalizeKey(match).toLowerCase())
    if (!entry) return match
    const key = entry.source.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      applied.push({ source: entry.source, target: entry.target })
    }
    return entry.target
  })

  return { text: result, applied }
}

/** Словарь в форме для настроек: { «фраза»: «перевод» }. */
export function toObject(dictionary) {
  const out = {}
  for (const entry of parseEntries(dictionary).entries) out[entry.source] = entry.target
  return out
}

/** Короткая версия строки для текста предупреждения. */
function shorten(text, max = 40) {
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

/**
 * Строгий импорт JSON-файла словаря.
 * errors — то, из-за чего ok=false; warnings — что пропущено, но импорт жив.
 * На выходе dictionary — массив { source, target }.
 */
export function importJson(text) {
  const errors = []
  const warnings = []
  let hidden = 0
  const warn = (message) => {
    if (warnings.length < MAX_WARNINGS) warnings.push(message)
    else hidden += 1
  }
  const fail = (message) => {
    errors.push(message)
    return { ok: false, dictionary: [], errors, warnings }
  }

  if (typeof text !== 'string' || !text.trim()) return fail('пустой файл: ожидался JSON словаря')
  if (text.length > DICTIONARY_LIMITS.bytes) {
    return fail(`файл слишком большой: ${text.length} символов (лимит ${DICTIONARY_LIMITS.bytes})`)
  }

  let raw
  try {
    raw = JSON.parse(text)
  } catch (error) {
    return fail(`неверный JSON: ${error.message}`)
  }
  if (Array.isArray(raw)) return fail('ожидался объект с полем entries, а не массив')
  if (!raw || typeof raw !== 'object') return fail('ожидался объект словаря')

  let list
  if (Object.hasOwn(raw, 'entries')) {
    if (Array.isArray(raw.entries)) {
      list = raw.entries
    } else if (raw.entries && typeof raw.entries === 'object') {
      list = fromObject(raw.entries)
      warn('поле entries задано объектом — прочитано как пары «фраза: перевод»')
    } else {
      return fail('поле entries должно быть массивом записей')
    }
    if (raw.plugin !== undefined && raw.plugin !== PLUGIN_ID) {
      warn(`файл создан плагином «${raw.plugin}», ожидался «${PLUGIN_ID}»`)
    }
    if (raw.kind !== undefined && raw.kind !== DICTIONARY_KIND) {
      warn(`неизвестный тип файла «${raw.kind}», ожидался «${DICTIONARY_KIND}»`)
    }
    if (raw.version !== undefined && Number(raw.version) !== EXPORT_VERSION) {
      warn(`версия файла ${raw.version}, ожидалась ${EXPORT_VERSION}`)
    }
  } else if (raw.kind === DICTIONARY_KIND || Object.hasOwn(raw, 'plugin') || Object.hasOwn(raw, 'exportedAt')) {
    return fail('в файле нет поля entries с записями')
  } else {
    list = fromObject(raw)
  }

  const dictionary = []
  const seen = new Set()
  let limitHit = false
  for (let i = 0; i < list.length; i += 1) {
    const entry = normalizeEntry(list[i])
    if (!entry) {
      warn(`запись №${i + 1} пропущена: нужны две непустые строки`)
      continue
    }
    if (entry.source.length > DICTIONARY_LIMITS.key) {
      warn(`запись №${i + 1} пропущена: ключ длиннее ${DICTIONARY_LIMITS.key} символов`)
      continue
    }
    if (entry.target.length > DICTIONARY_LIMITS.value) {
      warn(`запись №${i + 1} пропущена: перевод длиннее ${DICTIONARY_LIMITS.value} символов`)
      continue
    }
    const key = entry.source.toLowerCase()
    if (seen.has(key)) {
      warn(`запись №${i + 1} пропущена: повтор «${shorten(entry.source)}»`)
      continue
    }
    if (dictionary.length >= DICTIONARY_LIMITS.entries) {
      limitHit = true
      break
    }
    seen.add(key)
    dictionary.push(entry)
  }
  if (limitHit) {
    errors.push(`словарь превышает лимит ${DICTIONARY_LIMITS.entries} записей — лишние отброшены`)
  }
  if (hidden > 0) warnings.push(`ещё ${hidden} замечаний не показано`)

  return { ok: errors.length === 0, dictionary, errors, warnings }
}

/** Красивый JSON-файл для обмена словарём (и для резервной копии). */
export function exportJson(dictionary) {
  const payload = {
    plugin: PLUGIN_ID,
    kind: DICTIONARY_KIND,
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    entries: parseEntries(dictionary).entries,
  }
  return `${JSON.stringify(payload, null, 2)}\n`
}

/** Сводка для интерфейса: число записей и суммарная длина фраз и переводов. */
export function stats(dictionary) {
  const { entries } = parseEntries(dictionary)
  let chars = 0
  for (const entry of entries) chars += entry.source.length + entry.target.length
  return { count: entries.length, chars }
}
