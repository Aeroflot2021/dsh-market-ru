// Поисковое ядро: нормализация запроса, расширение синонимами, скоринг
// и ранжирование каталога.
//
// Модуль чистый (без Node API), чтобы его алгоритм можно было тестировать
// отдельно. Клиент использует ту же логику, а словарь синонимов приходит
// из data/search-synonyms.json через /market-ru/data/search.json.
//
// Публичный API:
//   normalize, stem, tokenize, buildSynonymIndex, expandQuery, pluginFields,
//   scorePlugin, highlightFragments, EMPTY_SYNONYMS — исходное ядро;
//   levenshtein                                    — обрезанное расстояние;
//   rankPlugins, explainMatch                      — ранжирование каталога.
//
// scorePlugin сохраняет старый контракт: scorePlugin(plugin, query, index: Map)
// по-прежнему возвращает { score, matched }. Если второго аргумента-индекса
// нет (второй аргумент — строка или массив токенов, третий — опции),
// работает перегрузка: возвращается число — тот же счёт, что у rankPlugins
// для одного плагина.

const RU_ENDINGS = ['иями', 'иях', 'иям', 'ией', 'ию', 'ии', 'ия', 'ами', 'ями', 'ого', 'его', 'ому', 'ему', 'ыми', 'ими', 'ах', 'ях', 'ов', 'ев', 'ой', 'ей', 'ий', 'ый', 'ая', 'яя', 'ое', 'ее', 'ые', 'ие', 'ам', 'ям', 'ом', 'ем', 'у', 'ю', 'а', 'я', 'ы', 'и', 'е', 'о', 'ь']

export function normalize(text) {
  return String(text ?? '')
    .toLowerCase()
    .replace(/ё/g, 'е')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/** Грубый стеммер: срезает частые русские окончания и английское множественное. */
export function stem(word) {
  const value = String(word ?? '')
  if (!value) return ''
  if (/^[a-z0-9]+$/i.test(value)) {
    return value.length > 4 ? value.replace(/(ies|es|s)$/, '') : value
  }
  if (value.length > 3) {
    for (const ending of RU_ENDINGS) {
      if (value.length - ending.length >= 3 && value.endsWith(ending)) return value.slice(0, -ending.length)
    }
  }
  return value
}

export function tokenize(text) {
  return normalize(text)
    .split(' ')
    .filter((token) => token.length > 1)
    .map(stem)
}

/** Строит индекс «токен -> группа синонимов» из словаря. */
export function buildSynonymIndex(synonyms) {
  const index = new Map()
  const groups = Array.isArray(synonyms?.groups) ? synonyms.groups : []
  for (const group of groups) {
    const terms = [
      ...(group.en ?? []).map(normalize),
      ...(group.ru ?? []).map(normalize),
    ].filter(Boolean)
    const all = new Set()
    for (const term of terms) for (const token of tokenize(term)) all.add(token)
    for (const token of all) {
      if (!index.has(token)) index.set(token, [])
      const bucket = index.get(token)
      if (!bucket.includes(group)) bucket.push(group)
    }
  }
  return index
}

/* ------------------------------------------------------------------ */
/* Нечёткое сравнение: опечатки и словоформы                            */
/* ------------------------------------------------------------------ */

/** Служебные слова, которые не должны влиять на счёт. */
const STOP_WORDS = new Set(['и', 'в', 'на', 'с', 'для', 'как', 'что', 'это', 'все', 'или', 'из', 'по', 'к', 'о', 'при', 'без'])

/** Максимум кандидатов для нечёткого сравнения одного слова. */
const MAX_FUZZY_CANDIDATES = 60

/**
 * Обрезанное расстояние Левенштейна с ранним выходом.
 * Возвращает точное расстояние, если оно не больше max, иначе max + 1.
 */
export function levenshtein(a, b, max = 2) {
  const left = [...String(a ?? '').toLowerCase()]
  const right = [...String(b ?? '').toLowerCase()]
  const limit = Number.isFinite(max) ? Math.max(0, Math.trunc(max)) : 2
  const overflow = limit + 1
  if (!left.length) return Math.min(right.length, overflow)
  if (!right.length) return Math.min(left.length, overflow)
  if (Math.abs(left.length - right.length) > limit) return overflow
  if (a === b) return 0

  let previous = new Array(right.length + 1)
  for (let column = 0; column <= right.length; column += 1) previous[column] = column

  for (let row = 1; row <= left.length; row += 1) {
    const current = new Array(right.length + 1)
    current[0] = row
    let rowMinimum = current[0]
    for (let column = 1; column <= right.length; column += 1) {
      const cost = left[row - 1] === right[column - 1] ? 0 : 1
      let value = Math.min(previous[column] + 1, current[column - 1] + 1, previous[column - 1] + cost)
      if (value > limit) value = overflow
      current[column] = value
      if (value < rowMinimum) rowMinimum = value
    }
    if (rowMinimum > limit) return overflow
    previous = current
  }
  return Math.min(previous[right.length], overflow)
}

function isCyrillicWord(word) {
  return /[а-я]/u.test(word)
}

/** Порог опечаток: латиница/кириллица длиной 5–7 — 1, от 8 — 2, короче — 0. */
function typoThreshold(word) {
  const length = [...String(word ?? '')].length
  if (!length) return 0
  // Короткие кириллические слова не «исправляем», чтобы не путать их друг с другом.
  if (isCyrillicWord(word) && length < 4) return 0
  if (length >= 8) return 2
  if (length >= 5) return 1
  return 0
}

/** Готовит поле к сравнению: слова, стемы и стемы по первой букве. */
function buildFieldMeta(text) {
  const normalized = normalize(text)
  const words = normalized ? normalized.split(' ') : []
  const wordSet = new Set(words)
  const stemSet = new Set()
  const byFirst = new Map()
  for (const word of words) {
    const value = stem(word)
    if (!value || stemSet.has(value)) continue
    stemSet.add(value)
    const first = [...value][0] ?? ''
    if (!byFirst.has(first)) byFirst.set(first, [])
    byFirst.get(first).push(value)
  }
  return { text: normalized, words, wordSet, stemSet, byFirst }
}

/**
 * Ищет токен (уже стеммированный) в подготовленном поле.
 * 0 — нет совпадения, 0.6 — опечатка, 0.9 — начало слова (словоформа),
 * 0.95 — тот же стем, 1 — точное слово.
 */
function matchTokenInField(token, meta) {
  if (!token || !meta?.text) return 0
  if (meta.wordSet.has(token)) return 1
  if (meta.stemSet.has(token)) return 0.95
  if (token.length >= 3) {
    for (const word of meta.words) {
      if (word.length > token.length && word.startsWith(token)) return 0.9
    }
  }
  const threshold = typoThreshold(token)
  if (!threshold) return 0
  const length = [...token].length
  // Сначала экономный фильтр по первой букве и разнице длин, потом расстояние.
  const candidates = []
  for (const candidate of meta.byFirst.get([...token][0]) ?? []) {
    if (Math.abs([...candidate].length - length) <= threshold) candidates.push(candidate)
  }
  if (!candidates.length || candidates.length > MAX_FUZZY_CANDIDATES) return 0
  for (const candidate of candidates) {
    if (levenshtein(token, candidate, threshold) <= threshold) return 0.6
  }
  return 0
}

/** Нечёткий поиск группы синонимов по ключу индекса (для опечаток в запросе). */
function fuzzyIndexGroups(token, index) {
  const threshold = typoThreshold(token)
  if (!threshold) return []
  const length = [...token].length
  const first = [...token][0]
  const candidates = []
  for (const key of index.keys()) {
    if ([...key][0] !== first) continue
    if (Math.abs([...key].length - length) > threshold) continue
    candidates.push(key)
  }
  if (!candidates.length || candidates.length > MAX_FUZZY_CANDIDATES) return []
  const groups = []
  for (const key of candidates) {
    if (levenshtein(token, key, threshold) > threshold) continue
    for (const group of index.get(key) ?? []) if (!groups.includes(group)) groups.push(group)
  }
  return groups.slice(0, 5)
}

/** Расширяет запрос: возвращает токены запроса и связанные термины (RU+EN). */
export function expandQuery(query, index) {
  const tokens = tokenize(query)
  const related = new Map() // нормализованный термин -> вес
  for (const token of tokens) {
    let groups = index?.get(token) ?? []
    // Опечатка в слове запроса: ищем близкий ключ индекса (не больше 60 кандидатов).
    if (!groups.length && index instanceof Map) groups = fuzzyIndexGroups(token, index)
    for (const group of groups) {
      for (const term of [...(group.en ?? []), ...(group.ru ?? [])]) {
        const normalized = normalize(term)
        if (!normalized) continue
        related.set(normalized, (related.get(normalized) ?? 0) + 1)
      }
    }
  }
  return {
    tokens,
    terms: [...related.entries()].sort((a, b) => b[1] - a[1]).map(([term]) => term),
  }
}

/** Приводит плагин к полям, по которым ищем. */
export function pluginFields(plugin) {
  const description = plugin?.description ?? {}
  const categories = Array.isArray(plugin?.category)
    ? plugin.category
    : typeof plugin?.category === 'string'
      ? [plugin.category]
      : []
  const capabilities = [
    ...(Array.isArray(plugin?.capabilities) ? plugin.capabilities : []),
    ...(Array.isArray(plugin?.capabilityRedLines) ? plugin.capabilityRedLines : []),
  ]
  return {
    title: normalize([plugin?.name, plugin?.owner].filter(Boolean).join(' ')),
    description: normalize(`${description.en ?? ''} ${description.ru ?? ''}`),
    categories: normalize(categories.join(' ')),
    capabilities: normalize(capabilities.join(' ')),
  }
}

const FIELD_WEIGHTS = { title: 6, categories: 4, description: 3, capabilities: 1 }

/**
 * Оценка релевантности плагина запросу (старый контракт).
 * Совпадение по началу слова ценится выше, чем внутри слова;
 * опечатки и словоформы добавляются только если точного совпадения нет.
 */
function scorePluginLegacy(plugin, query, index) {
  const { tokens, terms } = expandQuery(query, index)
  if (!tokens.length) return { score: 0, matched: [] }
  const fields = pluginFields(plugin)
  const metas = {}
  for (const [field, value] of Object.entries(fields)) metas[field] = buildFieldMeta(value)
  const allTerms = [...new Set([...tokens, ...tokenize(terms.join(' '))])]
  let score = 0
  const matched = new Set()
  for (const term of allTerms) {
    let exact = false
    for (const [field, value] of Object.entries(fields)) {
      if (!value || !value.includes(term)) continue
      exact = true
      const weight = FIELD_WEIGHTS[field] ?? 1
      const bonus = value.startsWith(term) || value.includes(` ${term}`) ? 1.35 : 1
      score += weight * bonus
      matched.add(term)
    }
    if (exact) continue
    // Словоформа или опечатка: счёт с меньшим весом, чем точное совпадение.
    for (const [field, meta] of Object.entries(metas)) {
      const quality = matchTokenInField(term, meta)
      if (!quality) continue
      score += (FIELD_WEIGHTS[field] ?? 1) * quality
      matched.add(term)
    }
  }
  // Бонус за полное совпадение запроса (все токены найдены).
  if (tokens.every((token) => fields.description.includes(token) || fields.title.includes(token))) score += 6
  return { score: Math.round(score * 10) / 10, matched: [...matched] }
}

/* ------------------------------------------------------------------ */
/* Ранжирование каталога                                                */
/* ------------------------------------------------------------------ */

// Имя: 3, owner: 1.2, описания: 1.5, категория: 0.8, возможности: 0.6.
const RANK_FIELD_WEIGHTS = { name: 3, owner: 1.2, description: 1.5, category: 0.8, capabilities: 0.6 }
const PHRASE_NAME_BONUS = 6
const SYNONYM_FACTOR = 0.65
const MAX_POPULARITY_BONUS = 0.15

function popularityBonus(plugin) {
  const stars = Math.max(0, Number(plugin?.stars) || 0)
  const downloads = Math.max(0, Number(plugin?.downloads) || 0)
  const signal = Math.log10(1 + stars + downloads / 10)
  return Math.min(MAX_POPULARITY_BONUS, Math.max(0, signal * 0.03))
}

/** Поля каталога для ранжирования; description — все языки ({en,zh,ru,...}). */
function rankFields(plugin) {
  const description = plugin?.description
  const descriptionText = typeof description === 'string'
    ? description
    : description && typeof description === 'object'
      ? Object.values(description).filter((value) => typeof value === 'string').join(' ')
      : ''
  const categories = Array.isArray(plugin?.category)
    ? plugin.category
    : typeof plugin?.category === 'string'
      ? [plugin.category]
      : []
  const capabilities = [
    ...(Array.isArray(plugin?.capabilities) ? plugin.capabilities : []),
    ...(Array.isArray(plugin?.capabilityRedLines) ? plugin.capabilityRedLines : []),
  ]
  return {
    name: normalize(plugin?.name ?? plugin?.title ?? ''),
    owner: normalize(plugin?.owner ?? ''),
    description: normalize(descriptionText),
    category: normalize(categories.join(' ')),
    capabilities: normalize(capabilities.join(' ')),
  }
}

/** Индекс синонимов из опций (Map или сырой словарь). */
function resolveOptionsIndex(options) {
  if (options?.index instanceof Map) return options.index
  if (options?.synonyms) return buildSynonymIndex(options.synonyms)
  return new Map()
}

/**
 * Готовит запрос к ранжированию: нормализует, убирает стоп-слова,
 * стеммирует и при наличии индекса добавляет синонимы.
 */
function prepareRankQuery(query, index) {
  const normalized = normalize(query)
  if ([...normalized].length < 2) return null
  const words = normalized.split(' ').filter((word) => word.length > 1 && !STOP_WORDS.has(word))
  if (!words.length) return null
  const phrase = words.join(' ')
  const tokens = [...new Set(words.map(stem).filter((token) => token.length > 1))]
  if (!tokens.length) return null
  const expansion = expandQuery(phrase, index)
  const related = [...new Set(tokenize(expansion.terms.join(' ')).filter((token) => !tokens.includes(token)))]
  return { normalized, phrase, tokens, related }
}

function hasPhrase(text, phrase) {
  if (!text || !phrase) return false
  return ` ${text} `.includes(` ${phrase} `)
}

function scoreRankedPlugin(plugin, state) {
  const fields = rankFields(plugin)
  const metas = {}
  for (const [field, value] of Object.entries(fields)) metas[field] = buildFieldMeta(value)
  let score = 0
  const matched = new Set()
  for (const [field, weight] of Object.entries(RANK_FIELD_WEIGHTS)) {
    const meta = metas[field]
    if (!meta.text) continue
    for (const token of state.tokens) {
      const quality = matchTokenInField(token, meta)
      if (!quality) continue
      score += weight * quality
      matched.add(field)
    }
    for (const token of state.related) {
      const quality = matchTokenInField(token, meta)
      if (!quality) continue
      score += weight * quality * SYNONYM_FACTOR
      matched.add(field)
    }
  }
  // Точная фраза в имени ценится отдельно и выше остальных полей.
  if (hasPhrase(metas.name.text, state.phrase)) {
    score += PHRASE_NAME_BONUS
    matched.add('name')
  }
  if (score > 0) score *= 1 + popularityBonus(plugin)
  return {
    score: Math.round(score * 100) / 100,
    matchedIn: [...matched].join(','),
    normalizedQuery: state.normalized,
  }
}

/**
 * Ранжирует плагины каталога по запросу.
 * Возвращает [{ plugin, score, matchedIn }], отсортированный по убыванию счёта.
 * Исходные объекты не изменяются.
 */
export function rankPlugins(plugins, query, options = {}) {
  if (!Array.isArray(plugins) || !plugins.length) return []
  const state = prepareRankQuery(query, resolveOptionsIndex(options))
  if (!state) return []
  const results = []
  for (const plugin of plugins) {
    if (!plugin || typeof plugin !== 'object') continue
    const result = scoreRankedPlugin(plugin, state)
    if (result.score > 0) results.push({ plugin, score: result.score, matchedIn: result.matchedIn })
  }
  results.sort((a, b) => b.score - a.score)
  return results
}

/**
 * Отладочная информация о совпадении одного плагина с запросом.
 * Возвращает { score, matchedIn, normalizedQuery }.
 */
export function explainMatch(plugin, query, options = {}) {
  const state = prepareRankQuery(query, resolveOptionsIndex(options))
  if (!state) return { score: 0, matchedIn: '', normalizedQuery: normalize(query) }
  return scoreRankedPlugin(plugin, state)
}

/**
 * Оценка релевантности плагина.
 * scorePlugin(plugin, query, index) — старый API: { score, matched }.
 * scorePlugin(plugin, query | tokens, options?) — перегрузка: число.
 */
export function scorePlugin(plugin, query, indexOrOptions) {
  if (indexOrOptions instanceof Map) return scorePluginLegacy(plugin, query, indexOrOptions)
  const options = indexOrOptions && typeof indexOrOptions === 'object' ? indexOrOptions : {}
  const text = Array.isArray(query) ? query.join(' ') : query
  return explainMatch(plugin, text, options).score
}

/** Разбивает текст на фрагменты для подсветки найденных терминов. */
export function highlightFragments(text, terms) {
  const source = String(text ?? '')
  if (!source || !terms?.length) return [{ text: source, hit: false }]
  const stemsUpTo = [...new Set(terms.filter(Boolean).map((term) => String(term)))].slice(0, 40)
  const pattern = stemsUpTo.map((term) => term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
  if (!pattern) return [{ text: source, hit: false }]
  const regex = new RegExp(`(${pattern})`, 'i')
  const parts = source.split(new RegExp(`(${pattern})`, 'gi'))
  return parts
    .filter(Boolean)
    .map((part) => ({ text: part, hit: regex.test(part) }))
}

/** Датасет синонимов по умолчанию; настоящий словарь лежит в data/search-synonyms.json. */
export const EMPTY_SYNONYMS = { version: 1, groups: [] }
