// Настройки русификации: какие части Plugin Market переводить.
// Файл лежит в профиле пользователя, поэтому его видит и сторона хоста,
// и скрипты сборки словаря.
import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

export function profileDir() {
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR
  const profile = process.env.DSH_PROFILE || 'desktop'
  return join(homedir(), '.dsh', 'profiles', profile)
}

export const SETTINGS_FILE = join(profileDir(), 'market-ru-settings.json')

/** Что именно русифицировать. По умолчанию — всё текстовое. */
export const DEFAULTS = Object.freeze({
  // описания плагинов в карточках и списке установленных
  descriptions: true,
  // названия категорий («ui», «model», … -> «интерфейс», «модели», …)
  categories: true,
  // технические метки в карточке (capabilities, красные линии)
  capabilities: true,
  // подписи кнопок и меню самого плагина рынка
  ui: true,
  // имена плагинов (обычно это идентификаторы, поэтому выключено)
  names: false,
  // переводить новые строки на лету, когда они встречаются впервые
  autoTranslate: true,
  // причёсывать машинный перевод: тире, кавычки, пробелы, термины
  polish: true,
  // движок перевода: 'google' (быстро, без ключей) или 'llm' (качественнее,
  // нужен OpenAI-совместимый эндпоинт в MARKET_RU_LLM_*)
  engine: 'google',
})

export const ENGINES = Object.freeze({
  google: 'Google Translate (быстро, без ключей)',
  llm: 'Своя модель через OpenAI-совместимый API (качественнее)',
})

export const LABELS = Object.freeze({
  descriptions: 'Описания плагинов',
  categories: 'Категории',
  capabilities: 'Технические метки (возможности, ограничения)',
  ui: 'Подписи кнопок и меню рынка',
  names: 'Названия плагинов (идентификаторы)',
  autoTranslate: 'Переводить новые строки на лету',
  polish: 'Причёсывать текст (тире, кавычки, термины)',
  engine: 'Движок перевода',
})

export const HINTS = Object.freeze({
  descriptions: 'Основной текст карточек — то, что видно под названием.',
  categories: 'Заголовки разделов рынка.',
  capabilities: 'Строки про доступ к файлам, сети и т.п. в карточке.',
  ui: 'Словари самого интерфейса рынка: «Установить», «Обновить» и прочее.',
  names: 'Оставь выключенным, если хочешь видеть оригинальные имена пакетов.',
  autoTranslate: 'Выключи, чтобы использовать только заранее переведённый словарь.',
  polish: 'Меняет оформление перевода, не сами слова.',
  engine:
    'Для «своей модели» задайте MARKET_RU_LLM_BASE_URL, MARKET_RU_LLM_API_KEY и MARKET_RU_LLM_MODEL. ' +
    'Подойдёт и локальный шлюз GigaChat, и любой OpenAI-совместимый сервер.',
})

/** Настроен ли LLM-движок (используется в статистике и в окне настроек). */
export function llmConfigured() {
  return Boolean(process.env.MARKET_RU_LLM_BASE_URL && process.env.MARKET_RU_LLM_API_KEY)
}

function sanitize(raw) {
  const out = { ...DEFAULTS }
  if (!raw || typeof raw !== 'object') return out
  for (const key of Object.keys(DEFAULTS)) {
    if (key === 'engine') {
      if (typeof raw.engine === 'string' && raw.engine in ENGINES) out.engine = raw.engine
      continue
    }
    if (typeof raw[key] === 'boolean') out[key] = raw[key]
  }
  return out
}

export async function loadSettings() {
  try {
    if (!existsSync(SETTINGS_FILE)) return { ...DEFAULTS }
    return sanitize(JSON.parse(await readFile(SETTINGS_FILE, 'utf8')))
  } catch {
    return { ...DEFAULTS }
  }
}

export async function saveSettings(patch) {
  const current = await loadSettings()
  const next = sanitize({ ...current, ...(patch && typeof patch === 'object' ? patch : {}) })
  await mkdir(dirname(SETTINGS_FILE), { recursive: true })
  await writeFile(SETTINGS_FILE, JSON.stringify(next, null, 2) + '\n', 'utf8')
  return next
}
