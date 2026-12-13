// Тесты настроек: нормализация, санитизация и цепочка переводчиков.
//
// lib/settings.mjs читает путь профиля из окружения на этапе импорта,
// поэтому DSH_PROFILE_DIR выставляется до динамического import ниже —
// тесты никогда не трогают настоящий профиль пользователя.
import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir, homedir } from 'node:os'
import { join } from 'node:path'

const tmpRoot = mkdtempSync(join(tmpdir(), 'dsh-market-ru-settings-'))
process.env.DSH_PROFILE_DIR = tmpRoot

const settings = await import(new URL('../lib/settings.mjs', import.meta.url).href)
const { DEFAULTS, LABELS, HINTS, SETTINGS_FILE } = settings

// Настоящий профиль не должен фигурировать в путях ни при каких условиях.
assert.ok(SETTINGS_FILE.startsWith(tmpRoot), `settings-файл вне временной папки: ${SETTINGS_FILE}`)

const providerIds = Object.keys(settings.engineOptions())
const cleanFile = () => rmSync(SETTINGS_FILE, { force: true })
const readSaved = () => JSON.parse(readFileSync(SETTINGS_FILE, 'utf8'))

beforeEach(() => {
  cleanFile()
})

after(() => {
  rmSync(tmpRoot, { recursive: true, force: true })
})

test('DEFAULTS заморожены и описывают известных провайдеров', () => {
  assert.equal(Object.isFrozen(DEFAULTS), true)
  assert.equal(Object.isFrozen(LABELS), true)
  assert.equal(Object.isFrozen(HINTS), true)

  assert.equal(DEFAULTS.engine, 'google')
  assert.ok(Array.isArray(DEFAULTS.fallbacks))
  assert.ok(DEFAULTS.fallbacks.length > 0, 'по умолчанию должен быть хотя бы один резерв')
  assert.equal(new Set(DEFAULTS.fallbacks).size, DEFAULTS.fallbacks.length, 'в дефолтах не должно быть дублей')
  for (const id of DEFAULTS.fallbacks) {
    assert.ok(providerIds.includes(id), `дефолтный fallback «${id}» отсутствует в PROVIDERS`)
    assert.notEqual(id, DEFAULTS.engine, 'основной движок не должен дублироваться в fallbacks')
  }
  assert.deepEqual(DEFAULTS.providers, {})
})

test('loadSettings без файла отдаёт значения по умолчанию', async () => {
  assert.equal(readFileIsMissing(), true)
  const loaded = await settings.loadSettings()
  assert.deepEqual(loaded, { ...DEFAULTS, providers: {} })
})

function readFileIsMissing() {
  try {
    readFileSync(SETTINGS_FILE)
    return false
  } catch {
    return true
  }
}

test('неизвестные ключи отбрасываются и не попадают в файл', async () => {
  const saved = await settings.saveSettings({ bogus: 1, alsoUnknown: { nested: true }, descriptions: false })
  assert.equal('bogus' in saved, false)
  assert.equal('alsoUnknown' in saved, false)
  assert.equal(saved.descriptions, false)
  assert.equal('bogus' in readSaved(), false)

  // Даже если мусор уже лежит в файле — loadSettings его вычищает.
  writeFileSync(
    SETTINGS_FILE,
    JSON.stringify({ descriptions: false, injected: 'evil', engine: 'nope', fallbacks: ['gtx', 'nope'] }),
    'utf8',
  )
  const loaded = await settings.loadSettings()
  assert.equal('injected' in loaded, false)
  assert.equal(loaded.descriptions, false)
  assert.equal(loaded.engine, 'google')
  assert.deepEqual(loaded.fallbacks, ['gtx'])
})

test('невалидные типы не проходят: bool-поля принимают только boolean', async () => {
  const saved = await settings.saveSettings({
    descriptions: 'yes',
    categories: 1,
    capabilities: 0,
    names: null,
    animations: [],
    security: { on: true },
  })

  // Все поля остаются дефолтными: строки/числа/объекты не приводятся к boolean молча.
  assert.equal(saved.descriptions, DEFAULTS.descriptions)
  assert.equal(saved.categories, DEFAULTS.categories)
  assert.equal(saved.capabilities, DEFAULTS.capabilities)
  assert.equal(saved.names, DEFAULTS.names)
  assert.equal(saved.animations, DEFAULTS.animations)
  assert.equal(saved.security, DEFAULTS.security)

  // Настоящие boolean сохраняются.
  const real = await settings.saveSettings({ descriptions: false, names: true, autoLocale: false })
  assert.equal(real.descriptions, false)
  assert.equal(real.names, true)
  assert.equal(real.autoLocale, false)
})

test('невалидный engine откатывается к google, валидный — сохраняется', async () => {
  for (const bad of ['nope', '', 'GOOGLE', 42, null, {}, ['google']]) {
    const saved = await settings.saveSettings({ engine: bad })
    assert.equal(saved.engine, 'google', `engine=${JSON.stringify(bad)} должен откатиться к google`)
  }

  for (const id of providerIds) {
    const saved = await settings.saveSettings({ engine: id })
    assert.equal(saved.engine, id)
  }
})

test('fallbacks: только известные провайдеры, без дублей, не больше шести, без основного', async () => {
  const saved = await settings.saveSettings({
    fallbacks: ['google', 'google', 'nope', 42, null, 'gtx', 'bing', 'yandex', 'llm', 'libretranslate', 'gtx'],
  })

  assert.ok(Array.isArray(saved.fallbacks))
  assert.ok(saved.fallbacks.length <= 6, `слишком длинная цепочка: ${saved.fallbacks.join(',')}`)
  assert.equal(new Set(saved.fallbacks).size, saved.fallbacks.length, 'дубли должны быть убраны')
  for (const id of saved.fallbacks) {
    assert.ok(providerIds.includes(id), `неизвестный провайдер «${id}» в fallbacks`)
    assert.notEqual(id, saved.engine, 'основной движок не должен повторяться в fallbacks')
  }

  // Не-массив игнорируется и остаются дефолтные резервы.
  const notArray = await settings.saveSettings({ fallbacks: 'gtx,google' })
  assert.deepEqual(notArray.fallbacks, DEFAULTS.fallbacks)

  // Массив из неизвестных значений даёт пустой список, но не падает.
  const empty = await settings.saveSettings({ fallbacks: ['nope', 'lingva'] })
  assert.deepEqual(empty.fallbacks, [])
})

test('providers нормализуются: известные id, обрезка строк, лимит длины', async () => {
  const saved = await settings.saveSettings({
    providers: {
      google: { apiKey: '  secret  ', base: '   ' },
      nope: { apiKey: 'x' },
      bing: 'bad-value',
      yandex: { apiKey: 'k', folderId: 'f', model: '   ', email: 42, extra: 'ignored' },
      llm: { base: 'https://api.example/v1', apiKey: 'sk-1', model: '' },
    },
  })

  assert.deepEqual(saved.providers, {
    google: { apiKey: 'secret' },
    yandex: { apiKey: 'k', folderId: 'f' },
    llm: { base: 'https://api.example/v1', apiKey: 'sk-1' },
  })

  const long = await settings.saveSettings({ providers: { yandex: { apiKey: 'x'.repeat(600) } } })
  assert.equal(long.providers.yandex.apiKey.length, 500)

  // Не-объект целиком отбрасывается.
  const junk = await settings.saveSettings({ providers: 'not-an-object' })
  assert.deepEqual(junk.providers, {})
})

test('providerChain: основной первым, только известные, без дублей', () => {
  assert.deepEqual(settings.providerChain({ engine: 'gtx', fallbacks: ['mymemory', 'gtx', 'nope'] }), ['gtx', 'mymemory'])
  assert.deepEqual(settings.providerChain({ engine: 'google', fallbacks: [] }), ['google'])
  assert.deepEqual(settings.providerChain({ engine: 'google' }), ['google'])
  assert.deepEqual(settings.providerChain({ engine: 'google', fallbacks: ['google', 'google'] }), ['google'])

  // Цепочка из мусора — всё равно массив (возможно пустой), но не исключение.
  for (const input of [{}, { engine: 'nope', fallbacks: ['nope', 42] }, { engine: null }, { fallbacks: null }]) {
    const chain = settings.providerChain(input)
    assert.ok(Array.isArray(chain), `ожидался массив для ${JSON.stringify(input)}`)
    for (const id of chain) assert.ok(providerIds.includes(id), `неизвестный провайдер «${id}»`)
  }

  const chain = settings.providerChain({ engine: 'llm', fallbacks: ['gtx'] })
  assert.equal(chain[0], 'llm')
  assert.equal(new Set(chain).size, chain.length)
})

test('providerReady и llmConfigured учитывают обязательные поля', () => {
  // У google/gtx/mymemory/bing нет обязательных настроек.
  for (const id of ['google', 'gtx', 'mymemory', 'bing']) {
    assert.equal(settings.providerReady(id, {}), true, id)
  }

  assert.equal(settings.providerReady('yandex', {}), false)
  assert.equal(settings.providerReady('yandex', { providers: { yandex: { apiKey: 'k' } } }), false)
  assert.equal(settings.providerReady('yandex', { providers: { yandex: { apiKey: 'k', folderId: 'f' } } }), true)

  assert.equal(settings.providerReady('libretranslate', {}), false)
  assert.equal(settings.providerReady('libretranslate', { providers: { libretranslate: { base: 'http://localhost:5000' } } }), true)

  assert.equal(settings.providerReady('llm', {}), false)
  assert.equal(settings.providerReady('llm', { providers: { llm: { base: 'http://x', apiKey: 'k' } } }), true)

  assert.equal(settings.providerReady('nope', {}), false)

  // llmConfigured: env или настройки профиля.
  const previous = {
    base: process.env.MARKET_RU_LLM_BASE_URL,
    key: process.env.MARKET_RU_LLM_API_KEY,
  }
  try {
    delete process.env.MARKET_RU_LLM_BASE_URL
    delete process.env.MARKET_RU_LLM_API_KEY
    assert.equal(settings.llmConfigured({}), false)
    assert.equal(settings.llmConfigured({ providers: { llm: { base: 'http://x' } } }), false)
    assert.equal(settings.llmConfigured({ providers: { llm: { base: 'http://x', apiKey: 'k' } } }), true)

    process.env.MARKET_RU_LLM_BASE_URL = 'http://env'
    process.env.MARKET_RU_LLM_API_KEY = 'env-key'
    assert.equal(settings.llmConfigured({}), true)
  } finally {
    for (const [key, value] of [
      ['MARKET_RU_LLM_BASE_URL', previous.base],
      ['MARKET_RU_LLM_API_KEY', previous.key],
    ]) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})

test('resetSettings возвращает дефолты и чистит провайдеров', async () => {
  await settings.saveSettings({
    descriptions: false,
    engine: 'llm',
    fallbacks: ['gtx'],
    providers: { llm: { base: 'http://x', apiKey: 'k' } },
  })
  const reset = await settings.resetSettings()
  assert.deepEqual(reset, { ...DEFAULTS, providers: {} })
  assert.deepEqual(readSaved(), { ...DEFAULTS, providers: {} })
})

test('saveSettings пишет нормализованный JSON с переводом строки', async () => {
  const saved = await settings.saveSettings({ engine: 'gtx' })
  const raw = readFileSync(SETTINGS_FILE, 'utf8')
  assert.ok(raw.endsWith('\n'), 'файл настроек должен заканчиваться переводом строки')
  assert.deepEqual(JSON.parse(raw), saved)
})

test('битый или пустой файл настроек не роняет загрузку', async () => {
  for (const content of ['{ not json', '', 'null', '[]', '"string"']) {
    writeFileSync(SETTINGS_FILE, content, 'utf8')
    const loaded = await settings.loadSettings()
    assert.deepEqual(loaded, { ...DEFAULTS, providers: {} }, `содержимое ${JSON.stringify(content)}`)
  }
})

test('частичный файл дополняется дефолтами, а неизвестный engine вычищается', async () => {
  writeFileSync(SETTINGS_FILE, JSON.stringify({ descriptions: false, engine: 'llm', fallbacks: ['lingva', 'google'] }), 'utf8')
  const loaded = await settings.loadSettings()
  assert.equal(loaded.descriptions, false)
  assert.equal(loaded.engine, 'llm')
  assert.deepEqual(loaded.fallbacks, ['google'])
  assert.equal(loaded.polish, DEFAULTS.polish)
  assert.equal(loaded.autoLocale, DEFAULTS.autoLocale)
})

test('engineOptions/providerMeta покрывают всех провайдеров', () => {
  const options = settings.engineOptions()
  const meta = settings.providerMeta()
  assert.deepEqual(Object.keys(options).sort(), providerIds.slice().sort())
  assert.deepEqual(Object.keys(meta).sort(), providerIds.slice().sort())

  for (const id of providerIds) {
    assert.equal(typeof options[id], 'string')
    assert.ok(options[id].length > 0)
    const item = meta[id]
    assert.equal(item.id, id)
    assert.equal(typeof item.label, 'string')
    assert.equal(typeof item.short, 'string')
    assert.equal(typeof item.note, 'string')
    assert.equal(typeof item.needsKey, 'boolean')
    assert.ok(Array.isArray(item.fields))
  }
})

test('LABELS и HINTS описывают все пользовательские настройки', () => {
  // providers — служебный объект, schemaVersion — техполе, searchHistory — данные.
  const internal = new Set(['providers', 'schemaVersion', 'searchHistory'])
  const expected = Object.keys(DEFAULTS).filter((key) => !internal.has(key)).sort()
  assert.deepEqual(Object.keys(LABELS).sort(), expected)
  assert.deepEqual(Object.keys(HINTS).sort(), expected)
  for (const key of expected) {
    assert.ok(String(LABELS[key]).trim().length > 0, `пустая подпись для ${key}`)
    assert.ok(String(HINTS[key]).trim().length > 0, `пустая подсказка для ${key}`)
  }
})

test('profileDir уважает DSH_PROFILE_DIR и DSH_PROFILE', () => {
  const previousDir = process.env.DSH_PROFILE_DIR
  const previousProfile = process.env.DSH_PROFILE
  try {
    process.env.DSH_PROFILE_DIR = 'D:/custom-profile'
    assert.equal(settings.profileDir(), 'D:/custom-profile')

    delete process.env.DSH_PROFILE_DIR
    process.env.DSH_PROFILE = 'my-profile'
    assert.equal(settings.profileDir(), join(homedir(), '.dsh', 'profiles', 'my-profile'))

    delete process.env.DSH_PROFILE
    assert.equal(settings.profileDir(), join(homedir(), '.dsh', 'profiles', 'desktop'))
  } finally {
    if (previousDir === undefined) delete process.env.DSH_PROFILE_DIR
    else process.env.DSH_PROFILE_DIR = previousDir
    if (previousProfile === undefined) delete process.env.DSH_PROFILE
    else process.env.DSH_PROFILE = previousProfile
  }
})

// --- схема v2: миграция, бэкапы, импорт/экспорт -----------------------------

const backupFile = settings.SETTINGS_BACKUP
const beforeImport = `${SETTINGS_FILE}.before-import.json`

test('миграция v1→v2 сохраняет старые значения и делает резервную копию', async () => {
  rmSync(backupFile, { force: true })
  const legacy = {
    enabled: false,
    descriptions: false,
    engine: 'mymemory',
    fallbacks: ['gtx'],
    animations: false,
    bogus: 'ignore-me',
  }
  writeFileSync(SETTINGS_FILE, JSON.stringify(legacy), 'utf8')

  const result = await settings.loadSettingsDetailed()
  assert.equal(result.migrated, true)
  assert.equal(result.settings.enabled, false)
  assert.equal(result.settings.descriptions, false)
  assert.equal(result.settings.engine, 'mymemory')
  assert.deepEqual(result.settings.fallbacks, ['gtx'])
  assert.equal(result.settings.schemaVersion, 2)
  assert.equal(result.settings.animations, false)
  assert.equal('bogus' in result.settings, false)

  const backup = JSON.parse(readFileSync(backupFile, 'utf8'))
  assert.equal(backup.enabled, false, 'бэкап должен содержать оригинал')
  assert.equal(backup.bogus, 'ignore-me')
  const saved = readSaved()
  assert.equal(saved.schemaVersion, 2)
  assert.equal(saved.enabled, false)

  const again = await settings.loadSettingsDetailed()
  assert.equal(again.migrated, false, 'повторная загрузка не должна мигрировать снова')
})

test('validateImport отклоняет мусор и будущие схемы', () => {
  const notJson = settings.validateImport('{ не json')
  assert.equal(notJson.ok, false)
  assert.match(notJson.errors.join(' '), /JSON/)

  const array = settings.validateImport([1, 2, 3])
  assert.equal(array.ok, false)

  const future = settings.validateImport({ schemaVersion: 99, enabled: true })
  assert.equal(future.ok, false)
  assert.match(future.errors.join(' '), /схема 99/)
})

test('validateImport принимает обёртку settings и предупреждает о мусоре', () => {
  const result = settings.validateImport({
    plugin: 'dsh-market-ru',
    schemaVersion: 2,
    settings: { enabled: false, unknownField: 1, favorites: ['a', 'a', 'b'] },
  })
  assert.equal(result.ok, true)
  assert.equal(result.settings.enabled, false)
  assert.deepEqual(result.settings.favorites, ['a', 'b'])
  assert.match(result.warnings.join(' '), /неизвестные поля/)
})

test('importSettings делает бэкап текущего файла и заменяет, а не сливает', async () => {
  await settings.saveSettings({ enabled: false, userDictionary: { 'old key': 'старое' } })
  const result = await settings.importSettings({ schemaVersion: 2, enabled: true, descriptions: false })
  assert.equal(result.ok, true)
  assert.equal(result.settings.enabled, true)
  assert.equal(result.settings.descriptions, false)
  assert.deepEqual(result.settings.userDictionary, {}, 'импорт — замена, старый словарь не остаётся')
  assert.ok(result.backupFile && result.backupFile.endsWith('.before-import.json'))
  assert.ok(readFileSync(result.backupFile, 'utf8').includes('"enabled": false'))
})

test('экспорт содержит шапку и текущие настройки', async () => {
  await settings.saveSettings({ enabled: false, favorites: ['x/y'] })
  const data = settings.exportSettings(await settings.loadSettings())
  assert.equal(data.plugin, 'dsh-market-ru')
  assert.equal(data.schemaVersion, 2)
  assert.equal(typeof data.exportedAt, 'string')
  assert.equal(data.settings.enabled, false)
  assert.deepEqual(data.settings.favorites, ['x/y'])
})

test('сброс настроек сохраняет избранное, словарь и историю поиска', async () => {
  await settings.saveSettings({
    enabled: false,
    descriptions: false,
    favorites: ['owner/repo'],
    userDictionary: { widget: 'виджет' },
    searchHistory: ['таймер'],
    searchHistoryLimit: 10,
  })
  const reset = await settings.resetSettings()
  assert.equal(reset.enabled, true)
  assert.equal(reset.descriptions, true)
  assert.deepEqual(reset.favorites, ['owner/repo'])
  assert.deepEqual(reset.userDictionary, { widget: 'виджет' })
  assert.deepEqual(reset.searchHistory, ['таймер'])
  assert.equal(reset.searchHistoryLimit, 10)
})

test('пользовательские данные чистятся по лимитам', async () => {
  const many = Array.from({ length: 1200 }, (_, index) => `owner/repo-${index}`)
  const dict = {}
  for (let index = 0; index < 2100; index += 1) dict[`key-${index}`] = `значение-${index}`
  const saved = await settings.saveSettings({
    favorites: [...many, 'owner/repo-0'],
    searchHistory: ['а', 'б', 'а'],
    searchHistoryLimit: 500,
    userDictionary: dict,
  })
  assert.equal(saved.favorites.length, settings.LIMITS.favorites)
  assert.equal(new Set(saved.favorites).size, saved.favorites.length)
  assert.deepEqual(saved.searchHistory, ['а', 'б'])
  assert.equal(saved.searchHistoryLimit, 50, 'лимит истории ограничен максимумом')
  assert.equal(Object.keys(saved.userDictionary).length, settings.LIMITS.dictionary)
})
