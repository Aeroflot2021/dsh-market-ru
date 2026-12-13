// Тесты пользовательского словаря (lib/dictionary.mjs).
//
// Модуль чистый и не зависит от DSH: проверяем нормализацию, разбор входных
// форматов, границы слов (латиница и кириллица), приоритет длинных фраз,
// защиту от циклов и строгий импорт/экспорт JSON.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  DICTIONARY_LIMITS,
  normalizeKey,
  normalizeEntry,
  parseEntries,
  createIndex,
  applyDictionary,
  toObject,
  importJson,
  exportJson,
  stats,
} from '../lib/dictionary.mjs'

test('normalizeKey: trim, схлопывание пробелов, регистр сохраняется', () => {
  assert.equal(normalizeKey('  API   клиент '), 'API клиент')
  assert.equal(normalizeKey('Таймер'), 'Таймер')
  assert.equal(normalizeKey('a\n\tb'), 'a b')
  assert.equal(normalizeKey('   '), '')
  assert.equal(normalizeKey(null), '')
  assert.equal(normalizeKey(undefined), '')
  assert.equal(normalizeKey(42), '')
})

test('normalizeEntry: объект, пара и строка «фраза=перевод»', () => {
  assert.deepEqual(normalizeEntry({ source: '  API  ', target: ' интерфейс ' }), {
    source: 'API',
    target: 'интерфейс',
  })
  assert.deepEqual(normalizeEntry(['API', 'интерфейс']), { source: 'API', target: 'интерфейс' })
  assert.deepEqual(normalizeEntry('API=интерфейс'), { source: 'API', target: 'интерфейс' })
  assert.deepEqual(normalizeEntry('API = интерфейс'), { source: 'API', target: 'интерфейс' })
  // В переводе знак «=» допустим — делим только по первому.
  assert.deepEqual(normalizeEntry('a=b=c'), { source: 'a', target: 'b=c' })
})

test('normalizeEntry: мусор и пустые половины дают null', () => {
  assert.equal(normalizeEntry('API'), null)
  assert.equal(normalizeEntry('=интерфейс'), null)
  assert.equal(normalizeEntry({ source: '', target: 'интерфейс' }), null)
  assert.equal(normalizeEntry({ source: 'API', target: '' }), null)
  assert.equal(normalizeEntry({ source: 'API' }), null)
  assert.equal(normalizeEntry(['API']), null)
  assert.equal(normalizeEntry(['API', 42]), null)
  assert.equal(normalizeEntry(null), null)
  assert.equal(normalizeEntry(42), null)
})

test('parseEntries: объект, массив пар и строк, JSON-строка', () => {
  const fromObj = parseEntries({ API: 'интерфейс', таймер: 'счётчик' })
  assert.equal(fromObj.entries.length, 2)
  assert.equal(fromObj.rejected, 0)
  assert.equal(fromObj.entries[0].source, 'API')

  const fromArray = parseEntries([['API', 'интерфейс'], 'a=b', ['c', 'd']])
  assert.deepEqual(fromArray.entries.map((entry) => entry.source), ['API', 'a', 'c'])
  assert.equal(fromArray.rejected, 0)

  const fromJson = parseEntries(JSON.stringify({ API: 'интерфейс' }))
  assert.deepEqual(fromJson.entries, [{ source: 'API', target: 'интерфейс' }])

  // Одна пара строк на верхнем уровне — тоже допустимый вход.
  assert.deepEqual(parseEntries(['API', 'интерфейс']).entries, [{ source: 'API', target: 'интерфейс' }])
})

test('parseEntries: пустой и битый ввод не приносит записей', () => {
  assert.deepEqual(parseEntries(''), { entries: [], rejected: 0 })
  assert.deepEqual(parseEntries(null), { entries: [], rejected: 0 })
  assert.deepEqual(parseEntries('не json'), { entries: [], rejected: 1 })
  assert.deepEqual(parseEntries(42), { entries: [], rejected: 1 })
  assert.deepEqual(parseEntries([['', 'x'], ['a', 2]]), { entries: [], rejected: 2 })
})

test('parseEntries: дедупликация по source без учёта регистра, первая запись выигрывает', () => {
  const { entries, rejected } = parseEntries([
    { source: 'API', target: 'интерфейс' },
    { source: 'api', target: 'программный интерфейс' },
    { source: 'Api', target: 'апи' },
  ])
  assert.deepEqual(entries, [{ source: 'API', target: 'интерфейс' }])
  assert.equal(rejected, 2)
})

test('parseEntries: лимиты длины ключа и значения', () => {
  const longKey = 'k'.repeat(DICTIONARY_LIMITS.key + 1)
  const longValue = 'v'.repeat(DICTIONARY_LIMITS.value + 1)
  assert.deepEqual(parseEntries([[longKey, 'x']]), { entries: [], rejected: 1 })
  assert.deepEqual(parseEntries([['x', longValue]]), { entries: [], rejected: 1 })
  // Ровно по лимиту — уже допустимо.
  assert.equal(parseEntries([['k'.repeat(DICTIONARY_LIMITS.key), 'x']]).entries.length, 1)
  assert.equal(parseEntries([['x', 'v'.repeat(DICTIONARY_LIMITS.value)]]).entries.length, 1)
})

test('parseEntries: лимит количества записей', () => {
  const many = Array.from({ length: DICTIONARY_LIMITS.entries + 5 }, (_, i) => [`k${i}`, `v${i}`])
  const { entries, rejected } = parseEntries(many)
  assert.equal(entries.length, DICTIONARY_LIMITS.entries)
  assert.equal(rejected, 5)
})

test('parseEntries: читает конверт из exportJson', () => {
  const envelope = exportJson([['API', 'интерфейс']])
  assert.deepEqual(parseEntries(envelope).entries, [{ source: 'API', target: 'интерфейс' }])
})

test('createIndex: длинные фразы раньше, регекс с Unicode-границами', () => {
  const index = createIndex({ API: 'интерфейс', 'API клиент': 'клиент API', a: 'б' })
  assert.deepEqual(index.map((entry) => entry.source), ['API клиент', 'API', 'a'])
  for (const item of index) assert.ok(item.regex instanceof RegExp)

  const api = index.find((entry) => entry.source === 'API')
  api.regex.lastIndex = 0
  assert.equal(api.regex.test('API-клиент'), true)
  api.regex.lastIndex = 0
  assert.equal(api.regex.test('APIClient'), false)
  api.regex.lastIndex = 0
  assert.equal(api.regex.test('апишка'), false)
  api.regex.lastIndex = 0
  assert.equal(api.regex.test('api'), true)
})

test('applyDictionary: многословная фраза важнее короткой', () => {
  const dictionary = [['API', 'интерфейс'], ['API клиент', 'клиент API']]
  const result = applyDictionary('API клиент', dictionary)
  assert.equal(result.text, 'клиент API')
  assert.deepEqual(result.applied, [{ source: 'API клиент', target: 'клиент API' }])
  // Промежутки между словами фразы могут быть любыми пробелами.
  assert.equal(applyDictionary('API   клиент', dictionary).text, 'клиент API')
})

test('applyDictionary: латиница меняется на границе слова, но не внутри слова', () => {
  const result = applyDictionary('API-клиент, APIClient, апишка и myAPI', { API: 'интерфейс' })
  assert.equal(result.text, 'интерфейс-клиент, APIClient, апишка и myAPI')
  assert.deepEqual(result.applied, [{ source: 'API', target: 'интерфейс' }])
})

test('applyDictionary: кириллица не ломает словоформы', () => {
  const result = applyDictionary('таймер, таймеры, таймерами и таймер2', { таймер: 'счётчик' })
  assert.equal(result.text, 'счётчик, таймеры, таймерами и таймер2')
  assert.equal(result.applied.length, 1)

  const forms = applyDictionary('таймеры', { таймер: 'счётчик', таймеры: 'счётчики' })
  assert.equal(forms.text, 'счётчики')
})

test('applyDictionary: регистронезависимость и applied без дублей', () => {
  const result = applyDictionary('API, api и Api', { API: 'интерфейс' })
  assert.equal(result.text, 'интерфейс, интерфейс и интерфейс')
  assert.deepEqual(result.applied, [{ source: 'API', target: 'интерфейс' }])
})

test('applyDictionary: один проход, цикл «источник уже в переводе» не зацикливается', () => {
  const result = applyDictionary('кот и пёс', { кот: 'пёс', пёс: 'кот' })
  assert.equal(result.text, 'пёс и кот')
  assert.equal(result.applied.length, 2)
  // Замена не пересканирует собственный результат.
  assert.equal(applyDictionary('API', { API: 'API' }).text, 'API')
})

test('applyDictionary: пустой словарь и пустой текст', () => {
  assert.deepEqual(applyDictionary('API', {}), { text: 'API', applied: [] })
  assert.deepEqual(applyDictionary('API', []), { text: 'API', applied: [] })
  assert.deepEqual(applyDictionary('', { API: 'интерфейс' }), { text: '', applied: [] })
  assert.deepEqual(applyDictionary(null, { API: 'интерфейс' }), { text: '', applied: [] })
})

test('applyDictionary: спецсимволы в фразах и переводах безопасны', () => {
  const special = applyDictionary('C++', { 'C++': 'C++ (язык)' })
  assert.equal(special.text, 'C++ (язык)')
  // Символы $&, $1 в переводе не должны подставляться как группы замены.
  const dollar = applyDictionary('цена', { цена: '$& и $1' })
  assert.equal(dollar.text, '$& и $1')
})

test('applyDictionary: принимает объект, массив и JSON-строку', () => {
  assert.equal(applyDictionary('API', { API: 'интерфейс' }).text, 'интерфейс')
  assert.equal(applyDictionary('API', [['API', 'интерфейс']]).text, 'интерфейс')
  assert.equal(applyDictionary('API', JSON.stringify({ API: 'интерфейс' })).text, 'интерфейс')
})

test('toObject: словарь для настроек без дублей и мусора', () => {
  assert.deepEqual(toObject([{ source: 'API', target: 'интерфейс' }]), { API: 'интерфейс' })
  assert.deepEqual(
    toObject([{ source: 'API', target: 'интерфейс' }, { source: 'api', target: 'апи' }]),
    { API: 'интерфейс' },
  )
  assert.deepEqual(toObject([['', 'x'], ['a', 'b']]), { a: 'b' })
  assert.deepEqual(toObject({}), {})
})

test('importJson: экспорт и импорт сходятся (roundtrip)', () => {
  const source = [['API', 'интерфейс'], ['таймер', 'таймер']]
  const imported = importJson(exportJson(source))
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.errors, [])
  assert.deepEqual(imported.warnings, [])
  assert.deepEqual(imported.dictionary, [
    { source: 'API', target: 'интерфейс' },
    { source: 'таймер', target: 'таймер' },
  ])
})

test('importJson: простой объект «фраза: перевод» тоже принимается', () => {
  const imported = importJson('{"API":"интерфейс"}')
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.dictionary, [{ source: 'API', target: 'интерфейс' }])
})

test('importJson: ошибки — не JSON, массив, конверт без entries, лимит', () => {
  const broken = importJson('не json')
  assert.equal(broken.ok, false)
  assert.equal(broken.errors.length, 1)
  assert.match(broken.errors[0], /JSON/)

  const array = importJson('[["a","b"]]')
  assert.equal(array.ok, false)
  assert.match(array.errors[0], /массив/)

  const emptyEnvelope = importJson('{"plugin":"dsh-market-ru","kind":"dictionary"}')
  assert.equal(emptyEnvelope.ok, false)
  assert.match(emptyEnvelope.errors[0], /entries/)

  const entries = Array.from({ length: DICTIONARY_LIMITS.entries + 1 }, (_, i) => [`k${i}`, `v${i}`])
  const tooMany = importJson(JSON.stringify({ entries }))
  assert.equal(tooMany.ok, false)
  assert.match(tooMany.errors[0], /лимит/)
  assert.equal(tooMany.dictionary.length, DICTIONARY_LIMITS.entries)
})

test('importJson: нестроки, длинные записи и повторы — предупреждения, а не отказ', () => {
  const imported = importJson(JSON.stringify({
    entries: [
      ['API', 42],
      ['x', ''],
      ['y', 'z'],
      ['k'.repeat(DICTIONARY_LIMITS.key + 1), 'v'],
      ['API', 'интерфейс'],
      ['api', 'апи'],
    ],
  }))
  assert.equal(imported.ok, true)
  assert.deepEqual(imported.errors, [])
  assert.ok(imported.warnings.length >= 4)
  assert.deepEqual(imported.dictionary, [
    { source: 'y', target: 'z' },
    { source: 'API', target: 'интерфейс' },
  ])
})

test('exportJson: конверт с метаданными и красивым форматированием', () => {
  const text = exportJson([['API', 'интерфейс']])
  assert.equal(typeof text, 'string')
  assert.ok(text.endsWith('\n'))
  assert.match(text, /^  "entries":/m)
  const parsed = JSON.parse(text)
  assert.equal(parsed.plugin, 'dsh-market-ru')
  assert.equal(parsed.kind, 'dictionary')
  assert.equal(parsed.version, 1)
  assert.match(parsed.exportedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/)
  assert.deepEqual(parsed.entries, [{ source: 'API', target: 'интерфейс' }])
})

test('stats: число записей и суммарная длина', () => {
  const data = [
    { source: 'API', target: 'интерфейс' },
    { source: 'таймер', target: 'таймер' },
  ]
  const chars = data.reduce((sum, item) => sum + item.source.length + item.target.length, 0)
  assert.deepEqual(stats(data), { count: 2, chars })
  assert.deepEqual(stats({}), { count: 0, chars: 0 })
  assert.deepEqual(stats([['', 'x']]), { count: 0, chars: 0 })
})
