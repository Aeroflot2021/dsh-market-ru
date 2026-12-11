/**
 * market-ru host side.
 *
 * Serves the Russian translation dictionary used by the Plugin Market card
 * descriptions (dshmarket renders `description[lang] || description.en`, so
 * replacing `description.en` is enough for every non-Chinese UI locale).
 *
 * Routes:
 *   GET  /market-ru/cache      -> merged dictionary { descriptions: {en: ru} }
 *   POST /market-ru/translate  -> { texts: [en, ...] } -> { items: [{src, dst}] }
 *
 * The shipped data.json holds the pre-translated catalog; anything the user
 * browses afterwards is translated on demand and persisted per profile.
 */
import { readFile, writeFile, stat } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { gzipSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const BUNDLED_DATA = join(here, 'data', 'dictionary.json')
const BUNDLED_GZ = join(here, 'data', 'dictionary.json.gz')
const GOOGLE_ENDPOINT =
  'https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=en&tl=ru&q='

function profileDir() {
  if (process.env.DSH_PROFILE_DIR) return process.env.DSH_PROFILE_DIR
  const profile = process.env.DSH_PROFILE || 'desktop'
  return join(homedir(), '.dsh', 'profiles', profile)
}

const CACHE_FILE = join(profileDir(), 'market-ru-cache.json')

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

async function translateOne(text) {
  const url = GOOGLE_ENDPOINT + encodeURIComponent(text)
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(15000) })
      if (!response.ok) throw new Error('HTTP ' + response.status)
      const json = await response.json()
      const pieces = Array.isArray(json) ? json.flat(3) : []
      const out = pieces.filter((item) => typeof item === 'string').join('').trim()
      if (out) return out
      throw new Error('empty')
    } catch (error) {
      if (attempt === 3) return null
      await new Promise((resolve) => setTimeout(resolve, 300 * attempt))
    }
  }
  return null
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
        const [base, mine] = await Promise.all([loadBundled(), loadOwn()])
        sendJson(response, 200, { descriptions: { ...base, ...mine.descriptions } }, request)
      } catch (error) {
        sendJson(response, 500, { error: String(error?.message ?? error) }, request)
      }
    },
  })

  ctx.effect(() => cacheRoute)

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
          ? payload.texts.filter((text) => typeof text === 'string' && text.trim()).slice(0, 40)
          : []
        const [base, mine] = await Promise.all([loadBundled(), loadOwn()])
        const items = []
        for (const src of texts) {
          const known = mine.descriptions[src] ?? base[src]
          if (known) {
            items.push({ src, dst: known })
            continue
          }
          const dst = await translateOne(src)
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
