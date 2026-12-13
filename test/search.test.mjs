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
  levenshtein,
  rankPlugins,
  explainMatch,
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

/* ------------------------------------------------------------------ */
/* Расширенное ядро: опечатки, ранжирование каталога, отладка           */
/* ------------------------------------------------------------------ */

// Плагин каталога в полной форме: name, owner, description по языкам,
// category, capabilities, звёзды и загрузки.
const entry = (overrides = {}) => ({
  name: 'plugin',
  owner: 'owner',
  description: { en: '', ru: '', zh: '' },
  category: [],
  capabilities: [],
  stars: 0,
  downloads: 0,
  ...overrides,
})

test('levenshtein: обрезанное расстояние с ранним выходом', () => {
  assert.equal(levenshtein('равный', 'равный'), 0)
  assert.equal(levenshtein('', ''), 0)
  // По умолчанию порог 2, поэтому всё, что дальше, схлопывается в 3 (max + 1).
  assert.equal(levenshtein('kitten', 'sitting'), 3)
  assert.equal(levenshtein('kitten', 'sitting', 5), 3)
  assert.equal(levenshtein('kitten', 'kitten', 5), 0)
  assert.equal(levenshtein('abc', 'abd', 0), 1)
  // Кириллица считается посимвольно, а не побайтово.
  assert.equal(levenshtein('таймер', 'таймеры'), 1)
  assert.equal(levenshtein('таймер', 'таймеры'), levenshtein('таймеры', 'таймер'))
  // Пустая строка — это расстояние до длины.
  assert.equal(levenshtein('', 'abc'), 3)
})

test('scorePlugin: перегрузка со строкой возвращает число, старый контракт — объект', () => {
  assert.equal(typeof scorePlugin(backupPlugin, 'backup'), 'number')
  assert.ok(scorePlugin(backupPlugin, 'backup') > 0)
  // Массив токенов работает так же, как строка.
  assert.ok(scorePlugin(backupPlugin, tokenize('backup')) > 0)

  // Третий аргумент-Map включает старый контракт: { score, matched }.
  const legacy = scorePlugin(backupPlugin, 'backup', index)
  assert.equal(typeof legacy, 'object')
  assert.ok(legacy.score > 0)
  assert.ok(Array.isArray(legacy.matched))
  assert.ok(legacy.matched.includes('backup'))

  // Пустая карта синонимов тоже даёт объект, а не число.
  const legacyEmpty = scorePlugin(backupPlugin, 'backup', new Map())
  assert.equal(typeof legacyEmpty.score, 'number')
  assert.ok(legacyEmpty.score > 0)
})

test('точное совпадение ранжируется выше частичного', () => {
  const exact = entry({ name: 'image-generation', description: { en: 'Generate images' } })
  const partial = entry({ name: 'image-gallery', description: { en: 'just pictures' } })
  const ranked = rankPlugins([partial, exact], 'image generation')
  assert.equal(ranked[0].plugin, exact)
  assert.ok(ranked[0].score > ranked[1].score, `${ranked[0].score} > ${ranked[1].score}`)
  // Оба плагина релевантны, поэтому оба попали в выдачу.
  assert.equal(ranked.length, 2)
})

test('морфология: «таймер» и «таймеров» находят друг друга', () => {
  const byWord = entry({ name: 'widget', description: { ru: 'Показывает таймеров обратного отсчёта' } })
  assert.ok(rankPlugins([byWord], 'таймер')[0].score > 0, 'запрос «таймер» не нашёл «таймеров»')

  const byStem = entry({ name: 'таймер' })
  assert.ok(rankPlugins([byStem], 'таймеров')[0].score > 0, 'запрос «таймеров» не нашёл «таймер»')
})

test('опечатка «резервное копироваие» находит плагины про backup', () => {
  const backup = entry({ name: 'backup-manager', description: { ru: 'Автоматическое резервное копирование файлов' } })
  const ranked = rankPlugins([backup], 'резервное копироваие', { index })
  assert.equal(ranked.length, 1)
  assert.ok(ranked[0].score > 0)
  assert.ok(ranked[0].matchedIn.includes('description'))

  // Чужой плагин по этому запросу не находится.
  const image = entry({ name: 'image-studio', description: { en: 'AI image generation plugin' } })
  assert.deepEqual(rankPlugins([image], 'резервное копироваие', { index }), [])
})

test('«генерация изображений» находит image generation через синонимы', () => {
  const image = entry({ name: 'image-studio', description: { en: 'AI image generation plugin' } })
  const withIndex = rankPlugins([image], 'генерация изображений', { index })
  assert.equal(withIndex.length, 1)
  assert.ok(withIndex[0].score > 0)
  assert.ok(withIndex[0].matchedIn.includes('description'))

  // Без словаря синонимов русская фраза не обязана находить английские слова.
  assert.deepEqual(rankPlugins([image], 'генерация изображений'), [])
})

test('имя важнее описания при равном совпадении', () => {
  const byName = entry({ name: 'backup', description: { en: 'utility' } })
  const byDescription = entry({ name: 'utility', description: { en: 'backup' } })
  const ranked = rankPlugins([byDescription, byName], 'backup')
  assert.equal(ranked[0].plugin, byName)
  assert.ok(ranked[0].score > ranked[1].score)
})

test('стоп-слова не влияют на счёт', () => {
  const backup = entry({ name: 'backup-manager', description: { ru: 'резервное копирование' } })
  const plain = rankPlugins([backup], 'резервное копирование', { index })
  const withStopWords = rankPlugins(
    [backup],
    'и в на с для как что это все или из по к о при без резервное копирование',
    { index },
  )
  assert.equal(withStopWords[0].score, plain[0].score)
  assert.equal(withStopWords[0].matchedIn, plain[0].matchedIn)

  // Запрос только из стоп-слов не даёт выдачи.
  assert.deepEqual(rankPlugins([backup], 'и в на с для как'), [])
})

test('пустой и односимвольный запрос дают пустую выдачу', () => {
  const sample = entry({ name: 'timer' })
  for (const query of ['', ' ', '   ', null, undefined, '?!', 'a', 'я', '1', 'x', '9']) {
    assert.deepEqual(rankPlugins([sample], query), [], `запрос ${JSON.stringify(query)}`)
  }
  assert.deepEqual(explainMatch(sample, ''), { score: 0, matchedIn: '', normalizedQuery: '' })
})

test('matchedIn перечисляет поля, где найдено слово', () => {
  const multi = entry({
    name: 'render-kit',
    owner: 'pixelworks',
    description: { en: '' },
    category: ['vector'],
    capabilities: ['pixel render'],
  })
  const result = rankPlugins([multi], 'pixel render vector')[0]
  const fields = result.matchedIn.split(',')
  for (const field of ['name', 'owner', 'category', 'capabilities']) {
    assert.ok(fields.includes(field), `в matchedIn нет поля ${field}: ${result.matchedIn}`)
  }
  // Описания у плагина нет — этого поля в matchedIn быть не должно.
  assert.equal(fields.includes('description'), false)
})

test('нет падений на плагинах без description/category/capabilities', () => {
  const catalog = [
    { name: 'timer' },
    { name: 'clock', description: null, category: null, capabilities: null },
    { name: 'cap', capabilities: 'timer' },
    'bad',
    null,
    42,
  ]
  const ranked = rankPlugins(catalog, 'timer')
  assert.ok(Array.isArray(ranked))
  // Совпадение только у первого: строковое поле capabilities не разворачивается.
  assert.equal(ranked.length, 1)
  assert.equal(ranked[0].plugin.name, 'timer')

  assert.deepEqual(rankPlugins(null, 'timer'), [])
  assert.deepEqual(rankPlugins(undefined, 'timer'), [])
  assert.deepEqual(rankPlugins([], 'timer'), [])
})

test('rankPlugins не мутирует исходные объекты', () => {
  const catalog = [
    entry({ name: 'backup', description: { en: 'backup' }, category: ['files'], capabilities: ['copy'] }),
    entry({ name: 'image', description: { en: 'image tool' }, stars: 10 }),
  ]
  const snapshot = structuredClone(catalog)
  const first = catalog[0]
  rankPlugins(catalog, 'backup')
  assert.deepEqual(catalog, snapshot)
  // Ссылки в результате — те же объекты, а не копии.
  assert.equal(catalog[0], first)
  assert.equal(rankPlugins(catalog, 'backup')[0].plugin, catalog[0])
})

test('популярность — малый бонус, релевантность важнее', () => {
  const plain = entry({ name: 'plain-tool', description: { en: 'backup utility' } })
  const popular = entry({ name: 'plain-tool', description: { en: 'backup utility' }, stars: 50000, downloads: 100000 })
  const plainScore = rankPlugins([plain], 'backup')[0].score
  const popularScore = rankPlugins([popular], 'backup')[0].score
  const ratio = popularScore / plainScore
  assert.ok(ratio > 1, 'популярность должна давать небольшой плюс')
  assert.ok(ratio < 1.1500001, `бонус популярности слишком большой: ${ratio}`)

  // Популярный, но нерелевантный плагин не обгоняет релевантный.
  const strong = entry({ name: 'backup' })
  const weakPopular = entry({ name: 'gallery', description: { en: 'backup' }, stars: 999999, downloads: 9999999 })
  const ranked = rankPlugins([weakPopular, strong], 'backup')
  assert.equal(ranked[0].plugin, strong)
})

test('пороги опечаток зависят от длины слова', () => {
  // Длинное латинское слово: две правки допустимы.
  assert.equal(rankPlugins([entry({ name: 'generation' })], 'generatoin').length, 1)
  // Средняя латинская длина: одна правка.
  assert.equal(rankPlugins([entry({ name: 'kittens' })], 'kittez').length, 1)
  // Короткие слова не «исправляем»: git и got — разные слова.
  assert.deepEqual(rankPlugins([entry({ name: 'got' })], 'git'), [])
  // Кириллица короче четырёх символов тоже не исправляется.
  assert.deepEqual(rankPlugins([entry({ name: 'кит' })], 'кот'), [])
})

test('explainMatch возвращает счёт, поля и нормализованный запрос', () => {
  const timer = entry({ name: 'Timer Tool', description: { en: 'countdown' } })
  const explained = explainMatch(timer, ' Timer ', { index })
  assert.ok(explained.score > 0)
  assert.ok(explained.matchedIn.includes('name'))
  assert.equal(explained.normalizedQuery, 'timer')

  // Тот же счёт, что и в общей выдаче.
  assert.equal(rankPlugins([timer], ' Timer ', { index })[0].score, explained.score)
  // Разбор мусора не падает.
  assert.deepEqual(explainMatch(timer, '?!', {}), { score: 0, matchedIn: '', normalizedQuery: '' })
})

test('каталог: учитываются все языки описания и строковые поля', () => {
  const multi = entry({ name: 'multi', description: { en: 'alpha', ru: 'бета', zh: '伽马' } })
  assert.ok(rankPlugins([multi], 'бета')[0].score > 0, 'русское описание не найдено')
  assert.ok(rankPlugins([multi], '伽马')[0].score > 0, 'китайское описание не найдено')

  const files = entry({ name: 'strings', category: ['files'] })
  assert.ok(rankPlugins([files], 'files')[0].matchedIn.includes('category'))
})
