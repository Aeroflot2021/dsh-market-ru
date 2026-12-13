// Настройки русификации и поиска: что переводить, чем переводить, как искать.
// Файл лежит в профиле пользователя, поэтому его видят и хост, и скрипты сборки.
import { readFile, writeFile, mkdir, rename } from 'node:fs/promises'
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
    if (typeof raw[key] === 'boolean') out[key] = raw[key]
  }
  // Старые версии могли писать engine: 'llm' — он уже есть в PROVIDERS, миграция не нужна.
  out.fallbacks = out.fallbacks.filter((id) => id !== out.engine)
  return out
}

export async function loadSettings() {
  try {
    if (!existsSync(SETTINGS_FILE)) return sanitize(DEFAULTS)
    return sanitize(JSON.parse(await readFile(SETTINGS_FILE, 'utf8')))
  } catch {
    return sanitize(DEFAULTS)
  }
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

/** Сброс к значениям по умолчанию (файл перезаписывается). */
export async function resetSettings() {
  return saveSettings({ ...DEFAULTS, providers: {} })
}

/** Валидная цепочка провайдеров: основной + резервные, без дублей. */
export function providerChain(settings) {
  const chain = [settings.engine, ...(settings.fallbacks ?? [])].filter((id) => Object.hasOwn(PROVIDERS, id))
  return [...new Set(chain)]
}
