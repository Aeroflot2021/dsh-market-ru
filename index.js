/**
 * market-ru host side.
 *
 * Serves the Russian translation dictionary used by the Plugin Market card
 * descriptions (dshmarket renders `description[lang] || description.en`, so
 * replacing `description.en` is enough for every non-Chinese UI locale).
 *
 * Routes:
 *   GET  /market-ru/cache      -> { descriptions, settings, labels, hints }
 *   GET  /market-ru/settings   -> { settings, labels, hints, defaults, file }
 *   POST /market-ru/settings   -> patch -> saved settings
 *   GET  /market-ru/stats      -> counters for the settings dialog
 *   GET  /market-ru/health     -> version and diagnostics for a quick check
 *   POST /market-ru/translate  -> { texts: [en, ...] } -> { items: [{src, dst}] }
 *
 * The shipped data.json holds the pre-translated catalog; anything the user
 * browses afterwards is translated on demand and persisted per profile.
 */
import { readFile, writeFile, stat } from 'node:fs/promises'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { translateSmart, polish } from './lib/ru.mjs'
import { DEFAULTS, ENGINES, HINTS, LABELS, SETTINGS_FILE, llmConfigured, loadSettings, saveSettings, profileDir } from './lib/settings.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const BUNDLED_DATA = join(here, 'data', 'dictionary.json')
const BUNDLED_GZ = join(here, 'data', 'dictionary.json.gz')
const CACHE_FILE = join(profileDir(), 'market-ru-cache.json')
const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(join(here, 'package.json'), 'utf8')).version ?? '0.0.0'
  } catch {
    return '0.0.0'
  }
})()

let bundled = null
let bundledStamp = 0
let own = null

async function readJson(file, fallback) {
  try {
    if (!existsSync(file)) return fallback
    return JSON.parse(await readFile(file, 'utf8'))
  } catch {
    return fallback
  }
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

async function loadOwn() {
  if (!own) own = await readJson(CACHE_FILE, { descriptions: {} })
  if (!own.descriptions) own.descriptions = {}
  return own
}

let saveTimer = null
function scheduleSave() {
  if (saveTimer) return
  saveTimer = setTimeout(() => {
    saveTimer = null
    const snapshot = JSON.stringify(own)
    writeFile(CACHE_FILE, snapshot, 'utf8').catch(() => {})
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

const settingsPayload = (settings) => ({
  settings,
  labels: LABELS,
  hints: HINTS,
  defaults: DEFAULTS,
  engines: ENGINES,
  file: SETTINGS_FILE,
})

export const name = 'market-ru'

export const inject = ['webServer']

export function apply(ctx) {
  const cacheRoute = ctx.webServer.register({
    kind: 'exact',
    path: '/market-ru/cache',
    handler: async (request, response) => {
      if (request.method !== 'GET') {
        sendJson(response, 405, { error: 'method not allowed' }, request)
        return
      }
      try {
        const [base, mine, settings] = await Promise.all([loadBundled(), loadOwn(), loadSettings()])
        // Кураторский словарь важнее машинного перевода, накопленного на лету.
        sendJson(response, 200, { descriptions: { ...mine.descriptions, ...base }, ...settingsPayload(settings) }, request)
      } catch (error) {
        sendJson(response, 500, { error: String(error?.message ?? error) }, request)
      }
    },
  })

  ctx.effect(() => cacheRoute)

  const settingsRoute = ctx.webServer.register({
    kind: 'exact',
    path: '/market-ru/settings',
    handler: async (request, response) => {
      try {
        if (request.method === 'GET') {
          sendJson(response, 200, settingsPayload(await loadSettings()), request)
          return
        }
        if (request.method !== 'POST') {
          sendJson(response, 405, { error: 'method not allowed' }, request)
          return
        }
        const patch = JSON.parse((await readBody(request)) || '{}')
        const saved = await saveSettings(patch)
        sendJson(response, 200, settingsPayload(saved), request)
      } catch (error) {
        sendJson(response, 500, { error: String(error?.message ?? error) }, request)
      }
    },
  })

  ctx.effect(() => settingsRoute)

  const statsRoute = ctx.webServer.register({
    kind: 'exact',
    path: '/market-ru/stats',
    handler: async (request, response) => {
      try {
        const [base, mine] = await Promise.all([loadBundled(), loadOwn()])
        sendJson(
          response,
          200,
          {
            bundled: Object.keys(base).length,
            learned: Object.keys(mine.descriptions).length,
            settingsFile: SETTINGS_FILE,
            llmConfigured: llmConfigured(),
          },
          request,
        )
      } catch (error) {
        sendJson(response, 500, { error: String(error?.message ?? error) }, request)
      }
    },
  })

  ctx.effect(() => statsRoute)

  const healthRoute = ctx.webServer.register({
    kind: 'exact',
    path: '/market-ru/health',
    handler: async (request, response) => {
      try {
        const [base, mine, settings] = await Promise.all([loadBundled(), loadOwn(), loadSettings()])
        sendJson(
          response,
          200,
          {
            ok: true,
            version: VERSION,
            bundled: Object.keys(base).length,
            learned: Object.keys(mine.descriptions).length,
            engine: settings.engine,
            engineReady: settings.engine === 'llm' ? llmConfigured() : true,
            autoTranslate: settings.autoTranslate,
            polish: settings.polish,
            settingsFile: SETTINGS_FILE,
          },
          request,
        )
      } catch (error) {
        sendJson(response, 500, { ok: false, error: String(error?.message ?? error) }, request)
      }
    },
  })

  ctx.effect(() => healthRoute)

  const translateRoute = ctx.webServer.register({
    kind: 'exact',
    path: '/market-ru/translate',
    handler: async (request, response) => {
      if (request.method !== 'POST') {
        sendJson(response, 405, { error: 'method not allowed' }, request)
        return
      }
      try {
        const payload = JSON.parse(await readBody(request))
        const texts = Array.isArray(payload?.texts)
          ? payload.texts
              .filter((text) => typeof text === 'string' && text.trim())
              .map((text) => (text.length > 4000 ? text.slice(0, 4000) : text))
              .slice(0, 40)
          : []
        const settings = await loadSettings()
        const [base, mine] = await Promise.all([loadBundled(), loadOwn()])
        const items = []
        for (const src of texts) {
          const known = mine.descriptions[src] ?? base[src]
          if (known) {
            items.push({ src, dst: settings.polish ? polish(known) : known })
            continue
          }
          if (!settings.autoTranslate) {
            items.push({ src, dst: null, skipped: true })
            continue
          }
          const dst = await translateSmart(src, { polishOutput: settings.polish, engine: settings.engine })
          if (dst) {
            mine.descriptions[src] = dst
            scheduleSave()
          }
          items.push({ src, dst })
        }
        sendJson(response, 200, { items }, request)
      } catch (error) {
        sendJson(response, 500, { error: String(error?.message ?? error) }, request)
      }
    },
  })

  ctx.effect(() => translateRoute)

}
