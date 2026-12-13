// Настройки русификации и поиска: что переводить, чем переводить, как искать.
// Файл лежит в профиле пользователя, поэтому его видят и хост, и скрипты сборки.
import { readFile, writeFile, mkdir, rename, copyFile, unlink } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { PROVIDERS, PROVIDER_IDS } from './providers.mjs'

export function profileDir() {
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR
  const profile = process.env.DSH_PROFILE || 'desktop'
  return join(homedir(), '.dsh', 'profiles', profile)
}

export const SETTINGS_FILE = join(profileDir(), 'market-ru-settings.json')
export const CACHE_FILE = join(profileDir(), 'market-ru-cache.json')
export const USAGE_FILE = join(profileDir(), 'market-ru-usage.json')
export const SETTINGS_SCHEMA = 2
export const SETTINGS_BACKUP = join(profileDir(), 'market-ru-settings.v1.bak.json')

/** Максимумы для пользовательских данных — чтобы импорт не принёс гигабайты. */
export const LIMITS = Object.freeze({
  favorites: 1000,
  favoriteLength: 160,
  history: 50,
  historyLength: 80,
  dictionary: 2000,
  dictionaryKey: 120,
  dictionaryValue: 240,
  providerField: 500,
  providers: 20,
})

/** Что именно русифицировать и как. По умолчанию — всё текстовое. */
export const DEFAULTS = Object.freeze({
  // --- общий выключатель плагина ---
  enabled: true,
  // --- язык интерфейса плагина ---
  language: 'ru',
  // --- интерфейс рынка ---
  descriptions: true,
  categories: true,
  capabilities: true,
  names: false,
  autoTranslate: true,
  polish: true,
  // --- переводчик ---
  engine: 'google',
  fallbacks: ['gtx', 'mymemory', 'llm'],
  providers: {},
  // --- поиск ---
  searchRu: true,
  searchSynonyms: true,
  searchHighlight: true,
  // --- безопасность ---
  security: true,
  securityBadges: true,
  // --- оформление ---
  animations: true,
  // --- локаль DSH ---
  autoLocale: true,
  // --- схема и данные пользователя (v4) ---
  schemaVersion: SETTINGS_SCHEMA,
  translationMode: 'translated',
  favorites: [],
  searchHistory: [],
  searchHistoryEnabled: true,
  searchHistoryLimit: 20,
  typoTolerance: true,
  morphology: true,
  protectTerms: true,
  dictionaryEnabled: true,
  userDictionary: {},
})

export const LABELS = Object.freeze({
  enabled: 'Плагин включён',
  language: 'Язык интерфейса плагина',
  descriptions: 'Описания плагинов',
  categories: 'Категории',
  capabilities: 'Технические метки (возможности, ограничения)',
  names: 'Названия плагинов (идентификаторы)',
  autoTranslate: 'Переводить новые строки на лету',
  polish: 'Причёсывать текст (тире, кавычки, термины)',
  engine: 'Основной переводчик',
  fallbacks: 'Резервные переводчики',
  searchRu: 'Русскоязычный поиск',
  searchSynonyms: 'Искать по синонимам',
  searchHighlight: 'Подсвечивать совпадения',
  security: 'Анализировать безопасность плагинов',
  securityBadges: 'Показывать отметку риска в карточках',
  animations: 'Анимации интерфейса',
  autoLocale: 'Автоматически включать русский язык DSH',
  translationMode: 'Показывать текст',
  favorites: 'Избранные плагины',
  searchHistoryEnabled: 'Хранить историю поиска',
  searchHistoryLimit: 'Сколько запросов хранить',
  typoTolerance: 'Терпеть опечатки в поиске',
  morphology: 'Учитывать словоформы',
  protectTerms: 'Защищать термины и код при переводе',
  dictionaryEnabled: 'Пользовательский словарь',
  userDictionary: 'Свои термины',
})

export const HINTS = Object.freeze({
  enabled: 'Полностью выключает русификацию и поиск, не удаляя настройки и кэш.',
  language: 'Язык подписей самого раздела «Русификация» (рынок переводится на русский независимо).',
  descriptions: 'Основной текст карточек — то, что видно под названием.',
  categories: 'Заголовки разделов рынка.',
  capabilities: 'Строки про доступ к файлам, сети и т.п. в карточке.',
  names: 'Оставь выключенным, если хочешь видеть оригинальные имена пакетов.',
  autoTranslate: 'Выключи, чтобы использовать только заранее переведённый словарь.',
  polish: 'Меняет оформление перевода, не сами слова.',
  engine: 'Первый переводчик, к которому обращается плагин.',
  fallbacks: 'Если основной не ответил, плагин пробует эти по порядку. Порядок задаётся стрелками.',
  searchRu: 'Позволяет искать «генерация изображений» и находить плагины про image generation.',
  searchSynonyms: 'Расширяет запрос связанными английскими словами и синонимами.',
  searchHighlight: 'Закрашивает найденные слова прямо в результатах.',
  security: 'Статический разбор метаданных и package.json: скрипты, сеть, файлы, внешние API.',
  securityBadges: '🟢 низкий / 🟡 внимание / 🔴 опасно / ⚪ нет данных.',
  animations: 'Плавные появления и переходы. Выключите, если интерфейс тормозит.',
  autoLocale: 'Один раз переключает локаль DSH на русскую, если интерфейс открыт на английском.',
  translationMode: 'Перевод, оригинал или оба сразу — для карточек каталога.',
  favorites: 'Плагины, отмеченные звёздочкой. Хранятся в профиле и не теряются после обновления.',
  searchHistoryEnabled: 'Локальный список последних запросов в панели поиска. Никуда не отправляется.',
  searchHistoryLimit: 'Верхняя граница списка: от 5 до 50 запросов.',
  typoTolerance: 'Находить «резервное копироваие», если написали с ошибкой.',
  morphology: '«Таймер», «таймеры», «таймеров» считаются одним словом.',
  protectTerms: 'Код, команды, ссылки, API и названия моделей остаются как в оригинале.',
  dictionaryEnabled: 'Ваши переводы применяются раньше машинного перевода.',
  userDictionary: 'Пары «английское выражение → русский перевод» с приоритетом над авто-переводом.',
})

/** Список провайдеров для выпадающих списков в интерфейсе. */
export function engineOptions() {
  const out = {}
  for (const id of PROVIDER_IDS) out[id] = PROVIDERS[id].label
  return out
}

/** Провайдеры с описанием полей — для формы настройки. */
export function providerMeta() {
  const out = {}
  for (const id of PROVIDER_IDS) {
    const provider = PROVIDERS[id]
    out[id] = {
      id,
      label: provider.label,
      short: provider.short,
      note: provider.note,
      needsKey: provider.needsKey,
      fields: provider.fields,
    }
  }
  return out
}

/** Настроен ли движок «своя нейросеть» (env или настройки). */
export function llmConfigured(settings) {
  if (process.env.MARKET_RU_LLM_BASE_URL && process.env.MARKET_RU_LLM_API_KEY) return true
  const config = settings?.providers?.llm
  return Boolean(config?.base && config?.apiKey)
}

/** Доступен ли провайдер по его настройкам (без сетевой проверки). */
export function providerReady(id, settings) {
  if (!PROVIDERS[id]) return false
  const config = settings?.providers?.[id] ?? {}
  if (id === 'llm') return llmConfigured(settings)
  if (id === 'yandex') return Boolean(config.apiKey && config.folderId)
  if (id === 'libretranslate') return Boolean(config.base || config.apiKey)
  return true
}

const STRING_FIELDS = ['base', 'apiKey', 'email', 'model', 'folderId']

function sanitizeProviders(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object') return out
  for (const id of PROVIDER_IDS) {
    const value = raw[id]
    if (!value || typeof value !== 'object') continue
    const config = {}
    for (const key of STRING_FIELDS) {
      if (typeof value[key] === 'string' && value[key].trim()) config[key] = value[key].trim().slice(0, 500)
    }
    if (Object.keys(config).length) out[id] = config
  }
  return out
}

/** Чистый список коротких строк: обрезает, дедуплицирует и ограничивает длину. */
function sanitizeList(raw, max, maxLength) {
  if (!Array.isArray(raw)) return []
  const out = []
  const seen = new Set()
  for (const item of raw) {
    if (typeof item !== 'string') continue
    const value = item.trim().replace(/\s+/g, ' ')
    if (!value || value.length > maxLength) continue
    const key = value.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(value)
    if (out.length >= max) break
  }
  return out
}

/** Пользовательский словарь: «фраза → перевод», ограниченный по размеру. */
function sanitizeDictionary(raw) {
  const out = {}
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out
  let count = 0
  for (const [key, value] of Object.entries(raw)) {
    if (count >= LIMITS.dictionary) break
    if (typeof key !== 'string' || typeof value !== 'string') continue
    const cleanKey = key.trim().replace(/\s+/g, ' ')
    const cleanValue = value.trim().replace(/\s+/g, ' ')
    if (!cleanKey || !cleanValue) continue
    if (cleanKey.length > LIMITS.dictionaryKey || cleanValue.length > LIMITS.dictionaryValue) continue
    if (Object.hasOwn(out, cleanKey)) continue
    out[cleanKey] = cleanValue
    count += 1
  }
  return out
}

function sanitize(raw) {
  const out = { ...DEFAULTS, providers: {} }
  if (!raw || typeof raw !== 'object') return out
  for (const key of Object.keys(DEFAULTS)) {
    if (key === 'engine') {
      if (typeof raw.engine === 'string' && Object.hasOwn(PROVIDERS, raw.engine)) out.engine = raw.engine
      continue
    }
    if (key === 'fallbacks') {
      if (Array.isArray(raw.fallbacks)) {
        out.fallbacks = [...new Set(raw.fallbacks.filter((id) => typeof id === 'string' && Object.hasOwn(PROVIDERS, id)))].slice(0, 6)
      }
      continue
    }
    if (key === 'providers') {
      out.providers = sanitizeProviders(raw.providers)
      continue
    }
    if (key === 'language') {
      if (raw.language === 'ru' || raw.language === 'en') out.language = raw.language
      continue
    }
    if (key === 'translationMode') {
      if (['translated', 'original', 'both'].includes(raw.translationMode)) out.translationMode = raw.translationMode
      continue
    }
    if (key === 'favorites') {
      out.favorites = sanitizeList(raw.favorites, LIMITS.favorites, LIMITS.favoriteLength)
      continue
    }
    if (key === 'searchHistory') {
      out.searchHistory = sanitizeList(raw.searchHistory, LIMITS.history, LIMITS.historyLength)
      continue
    }
    if (key === 'searchHistoryLimit') {
      const value = Number(raw.searchHistoryLimit)
      if (Number.isFinite(value)) out.searchHistoryLimit = Math.min(Math.max(Math.round(value), 5), LIMITS.history)
      continue
    }
    if (key === 'userDictionary') {
      out.userDictionary = sanitizeDictionary(raw.userDictionary)
      continue
    }
    if (key === 'schemaVersion') continue
    if (typeof raw[key] === 'boolean') out[key] = raw[key]
  }
  // Старые версии могли писать engine: 'llm' — он уже есть в PROVIDERS, миграция не нужна.
  out.fallbacks = out.fallbacks.filter((id) => id !== out.engine)
  // Поля схемы всегда наши: старый файл получит актуальную версию.
  out.schemaVersion = SETTINGS_SCHEMA
  return out
}

/** Приводит файл любой версии к актуальной схеме и сообщает, была ли миграция. */
function migrateRaw(raw) {
  const notes = []
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { settings: sanitize(DEFAULTS), migrated: false, notes: ['файл не является объектом'] }
  }
  const version = Number(raw.schemaVersion ?? 1)
  const settings = sanitize(raw)
  if (version !== SETTINGS_SCHEMA) {
    notes.push(`схема ${version} → ${SETTINGS_SCHEMA}`)
    if (version < SETTINGS_SCHEMA) {
      // Поля v1 сохраняются как есть: sanitize переносит совпадающие ключи.
      notes.push('старые настройки сохранены, добавлены значения по умолчанию для новых')
    }
  }
  return { settings, migrated: version !== SETTINGS_SCHEMA, notes }
}

/** Загружает настройки; при смене схемы один раз делает резервную копию файла. */
export async function loadSettingsDetailed() {
  if (!existsSync(SETTINGS_FILE)) {
    return { settings: sanitize(DEFAULTS), migrated: false, backupFile: null, notes: [] }
  }
  try {
    const raw = JSON.parse(await readFile(SETTINGS_FILE, 'utf8'))
    const result = migrateRaw(raw)
    let backupFile = null
    if (result.migrated) {
      if (!existsSync(SETTINGS_BACKUP)) {
        await copyFile(SETTINGS_FILE, SETTINGS_BACKUP)
        backupFile = SETTINGS_BACKUP
        result.notes.push(`резервная копия: ${SETTINGS_BACKUP}`)
      }
      await atomicWrite(SETTINGS_FILE, `${JSON.stringify(result.settings, null, 2)}\n`)
      result.notes.push('файл настроек обновлён до схемы 2')
    }
    return { settings: result.settings, migrated: result.migrated, backupFile, notes: result.notes }
  } catch {
    return { settings: sanitize(DEFAULTS), migrated: false, backupFile: null, notes: ['файл не читается, взяты значения по умолчанию'] }
  }
}

export async function loadSettings() {
  const { settings } = await loadSettingsDetailed()
  return settings
}

// Очередь записи: параллельные saveSettings не теряют изменения, а файл
// всегда заменяется атомарно (temp + rename), чтобы не оставить обрезанный JSON.
let settingsQueue = Promise.resolve()

async function atomicWrite(file, text) {
  await mkdir(dirname(file), { recursive: true })
  const tmp = `${file}.tmp`
  await writeFile(tmp, text, 'utf8')
  await rename(tmp, file)
}

export function saveSettings(patch) {
  const job = async () => {
    const current = await loadSettings()
    const next = sanitize({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) })
    await atomicWrite(SETTINGS_FILE, `${JSON.stringify(next, null, 2)}\n`)
    return next
  }
  settingsQueue = settingsQueue.then(job, job)
  return settingsQueue
}

/**
 * Сброс к значениям по умолчанию.
 * Пользовательские данные (избранное, свой словарь, история поиска) не стираются:
 * это данные, а не настройки. Тумблеры и переводчики возвращаются к исходным.
 */
export async function resetSettings() {
  const current = await loadSettings()
  return saveSettings({
    ...DEFAULTS,
    providers: {},
    favorites: current.favorites,
    userDictionary: current.userDictionary,
    searchHistory: current.searchHistory,
    searchHistoryLimit: current.searchHistoryLimit,
  })
}

/** Валидная цепочка провайдеров: основной + резервные, без дублей. */
export function providerChain(settings) {
  const chain = [settings.engine, ...(settings.fallbacks ?? [])].filter((id) => Object.hasOwn(PROVIDERS, id))
  return [...new Set(chain)]
}

// --- импорт и экспорт настроек ----------------------------------------------

/**
 * Проверяет JSON перед импортом.
 * Возвращает { ok, settings, errors, warnings, backupFile } и никогда не пишет файл.
 */
export function validateImport(raw) {
  const errors = []
  const warnings = []
  let payload = raw
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload)
    } catch {
      return { ok: false, settings: null, errors: ['файл не является корректным JSON'], warnings }
    }
  }
  if (payload && typeof payload === 'object' && payload.settings && typeof payload.settings === 'object' && !Array.isArray(payload.settings)) {
    payload = payload.settings
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, settings: null, errors: ['ожидался объект с настройками'], warnings }
  }

  const known = new Set(Object.keys(DEFAULTS))
  const unknown = Object.keys(payload).filter((key) => !known.has(key))
  if (unknown.length) warnings.push(`неизвестные поля пропущены: ${unknown.slice(0, 8).join(', ')}`)

  const version = Number(payload.schemaVersion ?? 1)
  if (version > SETTINGS_SCHEMA) errors.push(`файл создан более новой версией плагина (схема ${version})`)
  if (version < SETTINGS_SCHEMA) warnings.push(`старая схема ${version} будет перенесена в ${SETTINGS_SCHEMA}`)

  const settings = sanitize(payload)
  const dropped = Object.keys(payload).filter((key) => known.has(key) && key !== 'schemaVersion' && !isSameValue(payload[key], settings[key]))
  if (dropped.length) warnings.push(`значения приведены к допустимым: ${dropped.slice(0, 8).join(', ')}`)

  const dict = Object.keys(settings.userDictionary ?? {})
  if (dict.length >= LIMITS.dictionary) warnings.push(`словарь обрезан до ${LIMITS.dictionary} записей`)

  if (errors.length) return { ok: false, settings: null, errors, warnings }
  return { ok: true, settings, errors, warnings }
}

function isSameValue(a, b) {
  try {
    return JSON.stringify(a) === JSON.stringify(b)
  } catch {
    return false
  }
}

/** Данные для кнопки «Сохранить в файл»: настройки + служебная шапка. */
export function exportSettings(settings) {
  return {
    plugin: 'dsh-market-ru',
    schemaVersion: SETTINGS_SCHEMA,
    exportedAt: new Date().toISOString(),
    settings: sanitize(settings ?? DEFAULTS),
  }
}

/** Полная замена настроек (используется импортом), с резервной копией текущих. */
async function replaceSettings(next) {
  await atomicWrite(SETTINGS_FILE, `${JSON.stringify(sanitize(next), null, 2)}\n`)
  return sanitize(next)
}

/**
 * Импорт: проверка → резервная копия текущего файла → атомарная замена.
 * Возвращает { ok, settings, errors, warnings, backupFile }.
 */
export async function importSettings(raw) {
  const checked = validateImport(raw)
  if (!checked.ok) return { ...checked, backupFile: null }
  let backupFile = null
  if (existsSync(SETTINGS_FILE)) {
    backupFile = `${SETTINGS_FILE}.before-import.json`
    await copyFile(SETTINGS_FILE, backupFile)
  }
  const saved = await replaceSettings(checked.settings)
  return { ok: true, settings: saved, errors: [], warnings: checked.warnings, backupFile }
}
