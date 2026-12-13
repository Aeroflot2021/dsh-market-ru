/**
 * market-ru host side.
 *
 * Русификация Plugin Market + сопутствующие инструменты: поиск по-русски,
 * безопасность плагинов, история обновлений, проверка переводчиков.
 *
 * Маршруты:
 *   GET  /market-ru/cache              -> { descriptions, settings, labels, hints, engines, providers }
 *   GET  /market-ru/settings           -> текущие настройки + метаданные для формы
 *   POST /market-ru/settings           -> { patch } | { reset: true } -> сохранённые настройки
 *   GET  /market-ru/settings/export    -> файл резервной копии настроек (JSON, attachment)
 *   POST /market-ru/settings/import    -> { json } -> проверка и замена настроек с бэкапом
 *   POST /market-ru/settings/validate  -> { json } -> проверка без записи (dry-run)
 *   GET  /market-ru/stats              -> счётчики словаря, статистика переводчика, версия
 *   GET  /market-ru/health             -> быстрая диагностика
 *   POST /market-ru/translate          -> { texts: [...] } -> { items: [{src, dst, provider}] }
 *   POST /market-ru/engine-test        -> { id, config } -> { ok, ms, sample }
 *   POST /market-ru/cache/clear        -> очистка выученного словаря и кэшей анализа
 *   GET  /market-ru/data/search.json   -> словарь синонимов для клиентского поиска
 *   POST /market-ru/security           -> { plugin } -> отчёт о рисках
 *   POST /market-ru/changelog          -> { url } -> история версий из CHANGELOG.md
 *   GET  /market-ru/releases           -> история версий самого плагина (из CHANGELOG.md в бандле)
 *   GET  /market-ru/update-check       -> сравнение установленной версии с последним релизом GitHub
 *
 * Словарь перевода приходит из data/dictionary.json.gz, новые строки
 * переводятся на лету и складываются в профиль пользователя.
 */
import { readFile, writeFile, stat, rename, mkdir } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { polish, usage, chainFor, recordAttempt, maskText, unmaskText, isRussian } from './lib/ru.mjs'
import {
  exportJson as exportDictionary,
  importJson as importDictionary,
  stats as dictionaryStats,
  toObject as dictionaryToObject,
} from './lib/dictionary.mjs'
import {
  DEFAULTS,
  HINTS,
  LABELS,
  LIMITS,
  SETTINGS_BACKUP,
  SETTINGS_FILE,
  SETTINGS_SCHEMA,
  engineOptions,
  exportSettings,
  importSettings,
  loadSettings,
  loadSettingsDetailed,
  providerChain,
  providerMeta,
  providerReady,
  resetSettings,
  saveSettings,
  profileDir,
  validateImport,
} from './lib/settings.mjs'
import { testProvider, PROVIDER_IDS, translateBatchWithChain } from './lib/providers.mjs'
import { analyzePlugin, clearSecurityCache, LEVELS } from './lib/security.mjs'
import { loadChangelog, parseChangelog, clearChangelogCache } from './lib/changelog.mjs'
import { EMPTY_SYNONYMS } from './lib/search.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const BUNDLED_GZ = join(here, 'data', 'dictionary.json.gz')
const BUNDLED_DATA = join(here, 'data', 'dictionary.json')
const SEARCH_DATA = join(here, 'data', 'search-synonyms.json')
const CHANGELOG_FILE = join(here, 'CHANGELOG.md')
const CACHE_FILE = join(profileDir(), 'market-ru-cache.json')
const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
})()
const REPO_SLUG = 'Sonnet360/dsh-market-ru'
const STARTED_AT = Date.now()

let bundled = null
let bundledStamp = 0
let own = null
let searchData = null
let releasesCache = { at: 0, value: null }
let updateCache = { at: 0, value: null }

async function readJson(file, fallback) {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return fallback
  }
}

/** Настройки хранят словарь объектом «фраза → перевод»; модуль словаря — массивом записей. */
function dictionaryEntries(dictionary) {
  if (!dictionary || typeof dictionary !== 'object') return []
  return Object.entries(dictionary)
    .filter(([source, target]) => typeof source === 'string' && source.trim() && typeof target === 'string' && target.trim())
    .map(([source, target]) => ({ source, target }))
}

async function loadBundled() {
  try {
    const file = existsSync(BUNDLED_GZ) ? BUNDLED_GZ : BUNDLED_DATA
    const info = await stat(file)
    if (bundled && info.mtimeMs === bundledStamp) return bundled
    if (file.endsWith('.gz')) {
      const { gunzipSync } = await import('node:zlib')
      const data = JSON.parse(gunzipSync(await readFile(file)).toString('utf8'))
      bundled = data.descriptions ?? {}
    } else {
      const data = await readJson(file, { descriptions: {} })
      bundled = data.descriptions ?? {}
    }
    bundledStamp = info.mtimeMs
  } catch {
    bundled = bundled ?? {}
  }
  return bundled
}

/** Приводит файл кэша к безопасной форме: не падаем на null/массивах/строках. */
function normalizeOwn(raw) {
  const descriptions = raw && typeof raw === 'object' && raw.descriptions && typeof raw.descriptions === 'object' && !Array.isArray(raw.descriptions)
    ? raw.descriptions
    : {}
  const clean = {}
  for (const [key, value] of Object.entries(descriptions)) {
    if (typeof key !== 'string' || !key.trim() || typeof value !== 'string' || !value.trim()) continue
    clean[key.slice(0, 2000)] = value.slice(0, 8000)
  }
  return { descriptions: clean }
}

// Один общий промис загрузки: два параллельных первых запроса не должны
// прочитать файл дважды и разойтись разными объектами (иначе выученные
// переводы одного запроса теряются при сохранении из другого).
let ownPromise = null

async function loadOwn() {
  if (!ownPromise) {
    ownPromise = readJson(CACHE_FILE, null)
      .then((raw) => normalizeOwn(raw))
      .then((value) => {
        own = value
        return value
      })
  }
  return ownPromise
}

let saveTimer = null
// Запись кэша сериализована: дебаунс и прямой persistOwn() из очистки кэша
// не должны одновременно писать один и тот же temp-файл.
let saveQueue = Promise.resolve()
let saveSeq = 0

async function writeOwnSnapshot(snapshot) {
  const tmp = `${CACHE_FILE}.${process.pid}.${saveSeq++}.tmp`
  try {
    await mkdir(dirname(CACHE_FILE), { recursive: true })
    await writeFile(tmp, snapshot, 'utf8')
    await rename(tmp, CACHE_FILE)
  } catch {
    try {
      await writeFile(CACHE_FILE, snapshot, 'utf8')
    } catch {
      // диск недоступен — молчать нельзя, но и ронять плагин нельзя
    }
  }
}

/** Атомарная запись кэша: temp-файл + rename, чтобы не оставить обрезанный JSON. */
function persistOwn() {
  if (!own) return Promise.resolve()
  const snapshot = JSON.stringify(own)
  saveQueue = saveQueue.then(
    () => writeOwnSnapshot(snapshot),
    () => writeOwnSnapshot(snapshot),
  )
  return saveQueue
}

function scheduleSave() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    persistOwn().catch(() => {})
  }, 2000)
}

function sendJson(response, status, payload, request) {
  let body = Buffer.from(JSON.stringify(payload), 'utf8')
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  }
  const acceptsGzip = String(request?.headers?.['accept-encoding'] ?? '').includes('gzip')
  if (acceptsGzip && body.length > 65536) {
    body = gzipSync(body)
    headers['content-encoding'] = 'gzip'
  }
  headers['content-length'] = body.length
  response.writeHead(status, headers)
  response.end(body)
}

async function readBody(request, limit = 512 * 1024) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw new Error('body too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks).toString('utf8')
}

async function readJsonBody(request) {
  const text = await readBody(request)
  if (!text.trim()) return {}
  return JSON.parse(text)
}

function semverParts(version) {
  return String(version ?? '')
    .replace(/^v/, '')
    .split('.')
    .map((part) => Number.parseInt(part, 10) || 0)
}

function isNewer(candidate, current) {
  const a = semverParts(candidate)
  const b = semverParts(current)
  for (let index = 0; index < Math.max(a.length, b.length); index += 1) {
    if ((a[index] ?? 0) > (b[index] ?? 0)) return true
    if ((a[index] ?? 0) < (b[index] ?? 0)) return false
  }
  return false
}

const settingsPayload = async (settings) => {
  const providers = providerMeta()
  const ready = {}
  for (const id of PROVIDER_IDS) ready[id] = providerReady(id, settings)
  return {
    settings,
    labels: LABELS,
    hints: HINTS,
    defaults: DEFAULTS,
    engines: engineOptions(),
    providers,
    ready,
    levels: LEVELS,
    chain: providerChain(settings),
    file: SETTINGS_FILE,
    version: VERSION,
    schemaVersion: SETTINGS_SCHEMA,
    limits: LIMITS,
    backupFile: SETTINGS_BACKUP,
  }
}

export const name = 'market-ru'

export const inject = ['webServer']

// HEAD по контракту HTTP обслуживается тем же обработчиком, что GET.
const isGet = (method) => method === 'GET' || method === 'HEAD'

// Повторный apply (HMR) не должен регистрировать маршруты дважды.
let applied = false

export function apply(ctx) {
  if (applied) return
  applied = true

  const routes = []
  const register = (route) => {
    routes.push(route)
  }

  // Все регистрации снимаются при выгрузке плагина.
  ctx.effect?.(() => () => {
    applied = false
    for (const route of routes) {
      try {
        route?.dispose?.()
      } catch {
        // маршрут мог быть уже снят хостом
      }
    }
    routes.length = 0
    if (saveTimer) clearTimeout(saveTimer)
    // Сбрасываем отложенную запись ДО выгрузки: иначе до 2 секунд
    // выученных переводов теряются при каждом горячем обновлении плагина.
    if (own) persistOwn().catch(() => {})
  })

  // --- кэш словаря и настроек ------------------------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/cache',
      handler: async (request, response) => {
        if (!isGet(request.method)) {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const [base, mine, settings] = await Promise.all([loadBundled(), loadOwn(), loadSettings()])
          // Кураторский словарь важнее машинного перевода, накопленного на лету.
          const payload = { descriptions: { ...mine.descriptions, ...base }, ...(await settingsPayload(settings)) }
          sendJson(response, 200, payload, request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- настройки -------------------------------------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/settings',
      handler: async (request, response) => {
        try {
          if (request.method === 'GET') {
            const { settings, migrated, notes, backupFile } = await loadSettingsDetailed()
            sendJson(response, 200, { ...(await settingsPayload(settings)), migrated, migrationNotes: notes, migratedBackup: backupFile }, request)
            return
          }
          if (request.method !== 'POST') {
            sendJson(response, 405, { error: 'method not allowed' }, request)
            return
          }
          const body = await readJsonBody(request)
          const patch = body?.patch && typeof body.patch === 'object' ? body.patch : body
          const saved = body?.reset === true || patch?.reset === true ? await resetSettings() : await saveSettings(patch)
          sendJson(response, 200, await settingsPayload(saved), request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- резервное копирование и восстановление настроек ------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/settings/export',
      handler: async (request, response) => {
        if (!isGet(request.method)) {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const settings = await loadSettings()
          sendJson(response, 200, exportSettings(settings), request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/settings/validate',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const text = await readBody(request)
          const result = validateImport(text)
          sendJson(response, 200, {
            ok: result.ok,
            errors: result.errors,
            warnings: result.warnings,
            preview: result.settings,
            schemaVersion: SETTINGS_SCHEMA,
          }, request)
        } catch (error) {
          sendJson(response, 400, { ok: false, errors: [String(error?.message ?? error)], warnings: [] }, request)
        }
      },
    }),
  )

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/settings/import',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const text = await readBody(request)
          let payload = text
          try {
            const parsed = JSON.parse(text)
            payload = parsed?.json ?? parsed?.settings ?? parsed
          } catch {
            // строка — validateImport сам сообщит, что это не JSON
          }
          const result = await importSettings(payload)
          if (!result.ok) {
            sendJson(response, 400, { ok: false, errors: result.errors, warnings: result.warnings }, request)
            return
          }
          sendJson(response, 200, {
            ok: true,
            warnings: result.warnings,
            backupFile: result.backupFile,
            ...(await settingsPayload(result.settings)),
          }, request)
        } catch (error) {
          sendJson(response, 500, { ok: false, errors: [String(error?.message ?? error)], warnings: [] }, request)
        }
      },
    }),
  )

  // --- статистика и диагностика ----------------------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/settings/reset',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const settings = await resetSettings()
          sendJson(response, 200, { ok: true, ...(await settingsPayload(settings)) }, request)
        } catch (error) {
          sendJson(response, 500, { ok: false, error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- пользовательский словарь ------------------------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/dictionary/export',
      handler: async (request, response) => {
        if (!isGet(request.method)) {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const settings = await loadSettings()
          sendJson(response, 200, exportDictionary(dictionaryEntries(settings.userDictionary)), request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/dictionary/import',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const text = await readBody(request)
          let payload = text
          try {
            payload = JSON.parse(text)?.json ?? text
          } catch {
            // строка — importJson сам сообщит, что это не JSON
          }
          const result = importDictionary(typeof payload === 'string' ? payload : JSON.stringify(payload))
          if (!result.ok) {
            sendJson(response, 400, { ok: false, errors: result.errors, warnings: result.warnings }, request)
            return
          }
          const entries = dictionaryEntries(result.dictionary)
          const settings = await saveSettings({ userDictionary: dictionaryToObject(entries) })
          sendJson(response, 200, {
            ok: true,
            added: entries.length,
            warnings: result.warnings,
            dictionary: dictionaryStats(entries),
            ...(await settingsPayload(settings)),
          }, request)
        } catch (error) {
          sendJson(response, 500, { ok: false, errors: [String(error?.message ?? error)], warnings: [] }, request)
        }
      },
    }),
  )

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/stats',
      handler: async (request, response) => {
        if (!isGet(request.method)) {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const [base, mine, settings] = await Promise.all([loadBundled(), loadOwn(), loadSettings()])
          let cacheBytes = 0
          let cacheMtime = 0
          try {
            const info = await stat(CACHE_FILE)
            cacheBytes = info.size
            cacheMtime = info.mtimeMs
          } catch {
            cacheBytes = 0
            cacheMtime = 0
          }
          sendJson(
            response,
            200,
            {
              bundled: Object.keys(base).length,
              learned: Object.keys(mine.descriptions).length,
              cacheBytes,
              cacheMtime,
              cacheFile: CACHE_FILE,
              settingsFile: SETTINGS_FILE,
              profileDir: profileDir(),
              version: VERSION,
              engine: settings.engine,
              engines: engineOptions(),
              chain: providerChain(settings),
              requests: usage.requests,
              hits: usage.hits,
              failures: usage.failures,
              byProvider: usage.byProvider,
              lastError: usage.lastError,
              language: settings.language ?? null,
              startedAt: STARTED_AT,
              uptimeMs: Date.now() - STARTED_AT,
            },
            request,
          )
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/usage/reset',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        usage.requests = 0
        usage.hits = 0
        usage.failures = 0
        usage.byProvider = {}
        usage.lastError = null
        sendJson(response, 200, { ok: true }, request)
      },
    }),
  )

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/health',
      handler: async (request, response) => {
        if (!isGet(request.method)) {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const [base, mine, settings] = await Promise.all([loadBundled(), loadOwn(), loadSettings()])
          sendJson(
            response,
            200,
            {
              ok: true,
              version: VERSION,
              enabled: settings.enabled,
              bundled: Object.keys(base).length,
              learned: Object.keys(mine.descriptions).length,
              engine: settings.engine,
              chain: providerChain(settings),
              engineReady: providerReady(settings.engine, settings),
              autoTranslate: settings.autoTranslate,
              polish: settings.polish,
              searchRu: settings.searchRu,
              security: settings.security,
              settingsFile: SETTINGS_FILE,
            },
            request,
          )
        } catch (error) {
          sendJson(response, 500, { ok: false, error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- перевод ---------------------------------------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/translate',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const payload = await readJsonBody(request)
          // Два формата: { texts: [...] } (клиент v1–v3) и { items: [{ id, src, kind }] }
          // (документированный контракт). Для items сохраняем id в ответе.
          const itemsForm = Array.isArray(payload?.items)
          const itemIds = itemsForm ? payload.items.map((item) => (item && typeof item === 'object' ? item.id ?? null : null)) : null
          const rawTexts = itemsForm
            ? payload.items.map((item) => (item && typeof item === 'object' ? item.src : item))
            : Array.isArray(payload?.texts)
              ? payload.texts
              : []
          const uniqueTexts = [...new Set(rawTexts.filter((text) => typeof text === 'string' && text.trim()))].slice(0, 40)
          const settings = await loadSettings()
          const [base, mine] = await Promise.all([loadBundled(), loadOwn()])
          const items = []
          const pending = []
          const from = payload?.from === 'ru' ? 'ru' : 'en'
          const to = payload?.to === 'en' ? 'en' : 'ru'
          const resolveKnown = (src) =>
            Object.hasOwn(base, src) ? base[src] : Object.hasOwn(mine.descriptions, src) ? mine.descriptions[src] : undefined
          for (const src of uniqueTexts) {
            const known = resolveKnown(src)
            if (known) {
              items.push({ src, dst: settings.polish ? polish(known) : known, provider: 'cache' })
              continue
            }
            // Свой словарь важнее машинного перевода и кэша.
            const own = settings.userDictionary && typeof settings.userDictionary === 'object'
              ? settings.userDictionary[src]
              : null
            if (typeof own === 'string' && own.trim()) {
              items.push({ src, dst: own, provider: 'dictionary' })
              continue
            }
            // Уже русский текст не гоняем через перевод повторно — иначе портится
            // грамматика и тратятся запросы к провайдерам.
            if (from === 'en' && isRussian(src)) {
              items.push({ src, dst: src, provider: 'source' })
              continue
            }
            if (!settings.autoTranslate || settings.enabled === false) {
              items.push({ src, dst: null, skipped: true })
              continue
            }
            // Слишком длинные строки режем и помечаем флагом, чтобы клиент мог
            // показать «перевод неполный», а не выдавать обрубок за норму.
            const source = src.length > 4000 ? src.slice(0, 4000) : src
            pending.push({
              src,
              index: items.length,
              mask: maskText(source, { terms: settings.protectTerms !== false }),
              truncated: src.length > 4000,
            })
            items.push(null)
          }
          if (pending.length) {
            // Один пакетный запрос вместо N последовательных: в разы быстрее.
            // Бренды и технические имена маскируются до перевода и возвращаются
            // после — иначе Mermaid превращается в «русалок».
            const batch = await translateBatchWithChain(
              pending.map((entry) => entry.mask.masked),
              { chain: chainFor(settings), configs: settings.providers ?? {}, sl: from, tl: to },
            )
            pending.forEach((entry, position) => {
              const raw = batch.texts[position]
              const owner = batch.owners?.[position] ?? (raw ? batch.provider : null)
              const restored = raw ? unmaskText(raw, entry.mask.tokens, entry.mask.prefix) : ''
              const value = restored ? (settings.polish ? polish(restored) : restored) : null
              if (value) {
                mine.descriptions[entry.src] = value
                scheduleSave()
              }
              recordAttempt(owner ?? chainFor(settings)[0] ?? 'google', Boolean(value))
              items[entry.index] = { src: entry.src, dst: value, failed: !value, provider: owner ?? undefined, truncated: entry.truncated || undefined }
            })
          }
          const result = itemsForm
            ? {
                items: items.map((item, index) => ({
                  id: itemIds[index] ?? null,
                  src: item?.src ?? uniqueTexts[index] ?? '',
                  dst: item?.dst ?? null,
                  failed: item?.failed ?? false,
                  provider: item?.provider,
                  truncated: item?.truncated,
                })),
                chain: chainFor(settings),
              }
            : { items, chain: chainFor(settings) }
          sendJson(response, 200, result, request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- проверка переводчика ---------------------------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/engine-test',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const payload = await readJsonBody(request)
          const id = String(payload?.id ?? '')
          const settings = await loadSettings()
          const config = { ...(settings.providers?.[id] ?? {}), ...(payload?.config ?? {}) }
          const result = await testProvider(id, config)
          sendJson(response, 200, result, request)
        } catch (error) {
          sendJson(response, 500, { ok: false, error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- очистка кэшей ----------------------------------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/cache/clear',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const data = await loadOwn()
          const removed = Object.keys(data.descriptions).length
          own = { descriptions: {} }
          // Сбрасываем и промис загрузки: следующий запрос обязан перечитать
          // файл, а не отдать устаревший снимок из памяти.
          ownPromise = Promise.resolve(own)
          await persistOwn()
          clearSecurityCache()
          clearChangelogCache()
          usage.reset()
          sendJson(response, 200, { ok: true, removed }, request)
        } catch (error) {
          sendJson(response, 500, { ok: false, error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- словарь синонимов для клиентского поиска -------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/data/search.json',
      handler: async (request, response) => {
        if (!isGet(request.method)) {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          if (!searchData) searchData = await readJson(SEARCH_DATA, EMPTY_SYNONYMS)
          sendJson(response, 200, searchData, request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- безопасность плагина ---------------------------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/security',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const payload = await readJsonBody(request)
          const plugin = payload?.plugin
          if (!plugin || typeof plugin !== 'object') {
            sendJson(response, 400, { error: 'plugin required' }, request)
            return
          }
          const result = await analyzePlugin(plugin, { withSource: payload?.withSource !== false })
          sendJson(response, 200, result, request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- история обновлений плагина из CHANGELOG --------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/changelog',
      handler: async (request, response) => {
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          const payload = await readJsonBody(request)
          const raw = String(payload?.url ?? '')
          const match = raw.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i) ?? raw.match(/^([\w.-]+)\/([\w.-]+)$/)
          if (!match) {
            sendJson(response, 200, { available: false, reason: 'no-github-repo' }, request)
            return
          }
          const owner = match[1]
          const repo = match[2].replace(/\.git$/, '')
          const result = await loadChangelog(owner, repo)
          sendJson(response, 200, { ...result, repo: `${owner}/${repo}` }, request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- релизы самого плагина (из CHANGELOG.md бандла) -------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/releases',
      handler: async (request, response) => {
        if (!isGet(request.method)) {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          if (releasesCache.value && Date.now() - releasesCache.at < 60_000) {
            sendJson(response, 200, releasesCache.value, request)
            return
          }
          let releases = []
          try {
            releases = parseChangelog(await readFile(CHANGELOG_FILE, 'utf8'))
          } catch {
            releases = []
          }
          const value = { version: VERSION, releases }
          releasesCache = { at: Date.now(), value }
          sendJson(response, 200, value, request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  // --- проверка обновлений ----------------------------------------------------

  register(
    ctx.webServer.register({
      kind: 'exact',
      path: '/market-ru/update-check',
      handler: async (request, response) => {
        if (!isGet(request.method)) {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        try {
          if (updateCache.value && Date.now() - updateCache.at < 30 * 60 * 1000) {
            sendJson(response, 200, updateCache.value, request)
            return
          }
          let latest = null
          try {
            const api = await fetch(`https://api.github.com/repos/${REPO_SLUG}/releases/latest`, {
              headers: { 'user-agent': 'dsh-market-ru-update-check', accept: 'application/vnd.github+json' },
              signal: AbortSignal.timeout(10000),
            })
            if (api.ok) {
              const body = await api.json()
              latest = { tag: body.tag_name ?? null, name: body.name ?? null, url: body.html_url ?? null, published: body.published_at ?? null }
            }
          } catch {
            latest = null
          }
          const value = {
            current: VERSION,
            latest,
            updateAvailable: Boolean(latest?.tag && isNewer(latest.tag, VERSION)),
            checkedAt: new Date().toISOString(),
          }
          updateCache = { at: Date.now(), value }
          sendJson(response, 200, value, request)
        } catch (error) {
          sendJson(response, 500, { error: String(error?.message ?? error) }, request)
        }
      },
    }),
  )

  for (const route of routes) ctx.effect(() => route)
}
