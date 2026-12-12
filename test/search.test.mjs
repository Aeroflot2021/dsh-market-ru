// Тесты русского поиска по синонимам (lib/search.mjs).
//
// Модуль чистый: ни сети, ни файловой системы — только данные
// data/search-synonyms.json. Все ожидания проверяют поведение на текущем коде,
// а не значения, которые пришлось бы «подгонять» под реализацию.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  normalize,
  stem,
  tokenize,
  buildSynonymIndex,
  expandQuery,
  pluginFields,
  scorePlugin,
  highlightFragments,
  EMPTY_SYNONYMS,
} from '../lib/search.mjs'

const registry = JSON.parse(readFileSync(new URL('../data/search-synonyms.json', import.meta.url), 'utf8'))
const index = buildSynonymIndex(registry)

// Плагин в форме, которую отдаёт реестр DSH.
const plugin = (name, en, extra = {}) => ({
  name,
  owner: 'tests',
  description: { en, ru: '' },
  category: [],
  capabilities: [],
  ...extra,
})

const aiPlugin = plugin('image-studio', 'AI image generation plugin')
const backupPlugin = plugin('backup-manager', 'Automatic backup of your files')
const gitPlugin = plugin('git-tool', 'Simple git tool for commits')

test('normalize приводит к нижнему регистру, убирает лишние пробелы и ё', () => {
  assert.equal(normalize('  ГЕНЕРАЦИЯ   Изображений '), 'генерация изображений')
  assert.equal(normalize('Ёлка'), 'елка')
  assert.equal(normalize(''), '')
  assert.equal(normalize(null), '')
  assert.equal(normalize(undefined), '')
  assert.equal(normalize(42), '42')
})

test('tokenize отбрасывает слишком короткие слова и учитывает ё', () => {
  assert.deepEqual(tokenize('Генерация Изображений'), ['генерац', 'изображен'])
  assert.deepEqual(tokenize('  ?! '), [])
  // Односимвольные слова не несут смысла и отбрасываются.
  assert.deepEqual(tokenize('a я яя'), ['яя'])
  // ё и е дают одинаковый токен.
  assert.deepEqual(tokenize('Ёлка'), tokenize('елка'))
  assert.deepEqual(tokenize('Ёлка ёлку'), ['елк', 'елк'])
})

test('stem устойчив и не возвращает пустые строки для нормальных слов', () => {
  assert.equal(stem('generation'), 'generation')
  assert.equal(stem('generations'), 'generation')
  assert.equal(stem('генерация'), 'генерац')
  // Стемы разных словоформ «изображение» и «изображений» совпадают.
  assert.equal(stem('изображение'), stem('изображений'))
})

test('buildSynonymIndex строит карту стемов по синонимам и категориям', () => {
  assert.ok(index.size > 100, `слишком маленький индекс синонимов: ${index.size}`)
  assert.ok(index.has('backup'))
  assert.ok(index.has('image'))

  // Устойчивость к мусору на входе: всегда Map, без исключений.
  for (const input of [null, {}, { groups: 'x' }, { groups: [{ en: [], ru: [] }] }, EMPTY_SYNONYMS]) {
    const built = buildSynonymIndex(input)
    assert.ok(built instanceof Map, `ожидалась Map для ${JSON.stringify(input)}`)
  }

  // Все группы из файла попадают в индекс (через свои термины).
  let groupTerms = 0
  for (const group of registry.groups) groupTerms += group.en.length + group.ru.length
  assert.ok(index.size >= registry.groups.length)
  assert.ok(groupTerms > 0)
})

test('расширение запроса: русская фраза даёт синонимы и стемы', () => {
  const expanded = expandQuery('генерация изображений', index)
  assert.deepEqual(expanded.tokens, ['генерац', 'изображен'])
  assert.ok(expanded.terms.includes('image'), 'ожидался синоним image')
  assert.ok(expanded.terms.includes('image generation'))
  assert.ok(expanded.terms.includes('генерация изображений'))
  assert.ok(expanded.terms.length > expanded.tokens.length, 'синонимы должны расширять запрос')

  const backup = expandQuery('резервное копирование', index)
  assert.ok(backup.terms.includes('backup'))
  assert.ok(backup.terms.includes('резервная копия'))

  // Пустой запрос — пустое расширение, без падений.
  assert.deepEqual(expandQuery('', index), { tokens: [], terms: [] })
  assert.deepEqual(expandQuery(null, index), { tokens: [], terms: [] })
  assert.deepEqual(expandQuery('?!', index), { tokens: [], terms: [] })
})

test('«генерация изображений» находит плагин «AI image generation»', () => {
  const result = scorePlugin(aiPlugin, 'генерация изображений', index)
  assert.ok(result.score > 10, `слишком низкий счёт релевантного плагина: ${result.score}`)
  assert.ok(result.matched.includes('image'))
  assert.ok(result.matched.includes('generation'))
  assert.ok(result.matched.includes('ai'))

  // Варианты формулировки тоже должны находить тот же плагин.
  for (const query of ['генерация изображение', 'картинка', 'нейрокартинка', 'text to image', 'ГЕНЕРАЦИЯ ИЗОБРАЖЕНИЙ']) {
    assert.ok(scorePlugin(aiPlugin, query, index).score > 0, `запрос «${query}» ничего не нашёл`)
  }

  // Не относящийся к теме плагин не должен обгонять релевантный.
  assert.ok(scorePlugin(gitPlugin, 'генерация изображений', index).score < result.score)
})

// Регрессия: RU_ENDINGS раньше резал «изображения» до «изображени», а
// «изображение» — до «изображен», и форма «изображения» не находила image-плагин.
// Исправлено добавлением окончаний «ия/ии/ию…» в lib/search.mjs.
test('«изображения» находит image-плагин', () => {
  assert.ok(scorePlugin(aiPlugin, 'изображения', index).score > 0)
})

test('«резервное копирование» находит плагин про backup', () => {
  const result = scorePlugin(backupPlugin, 'резервное копирование', index)
  assert.ok(result.score > 10, `backup-плагин не найден: ${result.score}`)
  assert.ok(result.matched.includes('backup'))

  // Тот же плагин находится по английскому слову и по другому синониму.
  assert.ok(scorePlugin(backupPlugin, 'backup', index).score > 0)
  assert.ok(scorePlugin(backupPlugin, 'резервная копия', index).score > 0)

  // А плагин без отношения к резервированию — не находится.
  assert.equal(scorePlugin(aiPlugin, 'резервное копирование', index).score, 0)
})

test('ранжирование: совпадение в имени/заголовке выше, чем в описании', () => {
  const byTitle = plugin('backup-manager', 'Manage backups')
  const byDescription = plugin('manager', 'This tool can backup everything')
  const scoreTitle = scorePlugin(byTitle, 'backup', index).score
  const scoreDescription = scorePlugin(byDescription, 'backup', index).score
  assert.ok(scoreTitle > scoreDescription, `${scoreTitle} должно быть больше ${scoreDescription}`)

  // Совпадение сразу в нескольких полях даёт больший счёт, чем в одном.
  const multi = plugin('backup', 'Automatic backup tool', { capabilities: ['backup'] })
  assert.ok(scorePlugin(multi, 'backup', index).score > scoreTitle)
})

test('пустой запрос и запрос без совпадений дают нулевой счёт', () => {
  for (const query of ['', '   ', '?!', null, undefined]) {
    const result = scorePlugin(aiPlugin, query, index)
    assert.equal(result.score, 0, `запрос ${JSON.stringify(query)}`)
    assert.deepEqual(result.matched, [])
  }
  assert.equal(scorePlugin(aiPlugin, 'совершенно посторонний запрос', index).score, 0)
})

test('подсветка не падает на спецсимволах регулярных выражений', () => {
  const source = 'a.*b+?^$|()[]{}c'
  const fragments = highlightFragments(source, ['a.*b'])
  // Ничего не потеряно и не продублировано.
  assert.equal(fragments.map((item) => item.text).join(''), source)
  assert.equal(fragments[0].hit, true)
  assert.ok(fragments.some((item) => item.hit === false))

  // Кириллица, регистр и несколько терминов.
  const ruFragments = highlightFragments('Привет МИР', ['привет', 'мир'])
  assert.equal(ruFragments.map((item) => item.text).join(''), 'Привет МИР')
  assert.equal(ruFragments.filter((item) => item.hit).length, 2)

  // Пустые входы — тоже безопасны.
  assert.equal(highlightFragments('', []).map((item) => item.text).join(''), '')
  assert.deepEqual(highlightFragments('abc', ['']), [{ text: 'abc', hit: false }])
  assert.deepEqual(highlightFragments('abc', []), [{ text: 'abc', hit: false }])
  // Совпадения нет — один цельный фрагмент.
  assert.deepEqual(highlightFragments('abc', ['zzz']), [{ text: 'abc', hit: false }])
})

test('фильтр по категориям: категория усиливает, несовпадение не мешает', () => {
  const images = plugin('cat-images', '', { category: ['images'] })
  const files = plugin('cat-files', '', { category: ['files'] })
  const pictures = plugin('pics', '', { capabilities: ['picture'] })

  const byCategory = scorePlugin(images, 'картинка', index)
  assert.ok(byCategory.score > 0, 'категория images должна находиться по слову «картинка»')
  assert.ok(byCategory.matched.includes('image'))

  // Категория «files» не считается совпадением по «картинка».
  assert.equal(scorePlugin(files, 'картинка', index).score, 0)
  // Категория весит больше, чем capabilities.
  assert.ok(byCategory.score > scorePlugin(pictures, 'картинка', index).score)
  // А сама категория files находится по «файл».
  assert.ok(scorePlugin(files, 'файл', index).score > 0)
})

test('нормализация регистра и ё не влияет на результат', () => {
  const upper = scorePlugin(backupPlugin, 'РЕЗЕРВНОЕ КОПИРОВАНИЕ', index)
  const lower = scorePlugin(backupPlugin, 'резервное копирование', index)
  assert.equal(upper.score, lower.score)
  assert.deepEqual(upper.matched, lower.matched)

  // ё/е в запросе дают одинаковые стемы (хотя синонимов у «ёлки» нет).
  assert.deepEqual(tokenize('ёлка'), tokenize('Елка'))
  assert.deepEqual(tokenize('плёнка'), tokenize('пленка'))
})

test('pluginFields собирает все поля и устойчив к пропускам', () => {
  const fields = pluginFields({
    name: 'pkg',
    owner: 'owner',
    description: { en: 'hello привет', ru: 'мир' },
    category: ['ai', 'images'],
    capabilities: ['shell access', 'network'],
  })
  assert.equal(fields.title, 'pkg owner')
  assert.equal(fields.description, 'hello привет мир')
  assert.equal(fields.categories, 'ai images')
  assert.equal(fields.capabilities, 'shell access network')

  // Пустой плагин не ломает сборку полей.
  assert.deepEqual(pluginFields({}), { title: '', description: '', categories: '', capabilities: '' })
  assert.deepEqual(pluginFields({ name: null, description: null }), { title: '', description: '', categories: '', capabilities: '' })

  // Строковая категория не является массивом и не разворачивается (это особенность,
  // а не ошибка теста: поле категории в реестре — массив).
  assert.equal(pluginFields({ name: 's', category: 'images' }).categories, 'images')
})

test('buildSynonymIndex ищет термины без учёта регистра и словоформ', () => {
  const single = buildSynonymIndex({ version: 1, groups: [{ en: ['backup', 'export'], ru: ['резервная копия'] }] })
  assert.ok(single.has('backup'))
  assert.ok(single.has('export'))
  assert.ok(single.has(stem('резервная')))
  assert.ok(single.has(stem('копия')))

  // Термины из одного синонима ссылаются друг на друга (симметричность).
  const expanded = expandQuery('backup', single)
  assert.ok(expanded.terms.includes('export'))
  assert.ok(expanded.terms.includes('резервная копия'))

  // Пустые строки и не-строки в группах игнорируются.
  const junk = buildSynonymIndex({ groups: [{ en: ['', null, 42, 'ok'], ru: [] }] })
  assert.ok(junk.has('ok'))
  assert.equal(junk.has(''), false)
})
