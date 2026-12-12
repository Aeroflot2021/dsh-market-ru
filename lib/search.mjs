// Поисковое ядро: нормализация запроса, расширение синонимами и скоринг.
//
// Модуль чистый (без Node API), чтобы его алгоритм можно было тестировать
// отдельно. Клиент использует ту же логику, а словарь синонимов приходит
// из data/search-synonyms.json через /market-ru/data/search.json.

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

/** Расширяет запрос: возвращает токены запроса и связанные термины (RU+EN). */
export function expandQuery(query, index) {
  const tokens = tokenize(query)
  const related = new Map() // нормализованный термин -> вес
  for (const token of tokens) {
    const groups = index.get(token) ?? []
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
 * Оценка релевантности плагина запросу.
 * Совпадение по началу слова ценится выше, чем внутри слова.
 */
export function scorePlugin(plugin, query, index) {
  const { tokens, terms } = expandQuery(query, index)
  if (!tokens.length) return { score: 0, matched: [] }
  const fields = pluginFields(plugin)
  const allTerms = [...new Set([...tokens, ...tokenize(terms.join(' '))])]
  let score = 0
  const matched = new Set()
  for (const term of allTerms) {
    for (const [field, value] of Object.entries(fields)) {
      if (!value || !value.includes(term)) continue
      const weight = FIELD_WEIGHTS[field] ?? 1
      const bonus = value.startsWith(term) || value.includes(` ${term}`) ? 1.35 : 1
      score += weight * bonus
      matched.add(term)
    }
  }
  // Бонус за полное совпадение запроса (все токены найдены).
  if (tokens.every((token) => fields.description.includes(token) || fields.title.includes(token))) score += 6
  return { score: Math.round(score * 10) / 10, matched: [...matched] }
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
