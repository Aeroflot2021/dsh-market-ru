// Self-check for CI: manifest, dictionary and locale sanity.
import { readFile, stat } from 'node:fs/promises'
import { gunzipSync } from 'node:zlib'

const fail = (message) => {
  console.error('FAIL:', message)
  process.exit(1)
}

const pkg = JSON.parse(await readFile('package.json', 'utf8'))
for (const key of ['name', 'version', 'description', 'license', 'dsh']) {
  if (!pkg[key]) fail('package.json: missing ' + key)
}
if (!pkg.dsh?.bundle?.patch) fail('package.json: dsh.bundle.patch')
if (!pkg.dsh?.client) fail('package.json: dsh.client')

const gz = await readFile('data/dictionary.json.gz')
const data = JSON.parse(gunzipSync(gz).toString('utf8'))
const entries = Object.keys(data.descriptions ?? {})
if (entries.length < 10000) fail('dictionary: too few entries: ' + entries.length)

for (const locale of ['en', 'ru']) {
  const meta = JSON.parse(await readFile('locale/' + locale + '.json', 'utf8'))
  if (!meta.meta?.title) fail('locale/' + locale + '.json: meta.title')
}

await stat('docs/DETAIL.md')
await stat('assets/icon-512.png')
await stat('lib/ru.mjs')
await stat('lib/settings.mjs')
console.log('OK: v' + pkg.version + ', dictionary entries:', entries.length)
