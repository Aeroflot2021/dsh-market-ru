// Тесты парсинга CHANGELOG (lib/changelog.mjs).
//
// Сеть подменяется заглушкой fetch: проверяются и разбор markdown, и загрузка
// с GitHub (включая фолбэк по именам файлов и кэш).
import { test, beforeEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { parseChangelog, loadChangelog, clearChangelogCache } from '../lib/changelog.mjs'

const realFetch = globalThis.fetch
let fetched = []

function stubNetwork(routes = {}) {
  fetched = []
  globalThis.fetch = async (url) => {
    fetched.push(String(url))
    const body = Object.hasOwn(routes, String(url)) ? routes[String(url)] : null
    return { ok: body !== null, status: body === null ? 404 : 200, text: async () => body ?? '' }
  }
}

const raw = (owner, repo, path) => `https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${path}`

const SAMPLE = `# Changelog

Все заметные изменения проекта.

## [2.0.0] — 2026-03-01

### Added

- New \`--json\` flag
- Поддержка [ссылок](https://example.com)

### Improved

- Faster startup

### Fixed

- Crash on empty input

### Removed

- Legacy API

## 1.5.0 (2026-02-01)

### Security

- Patched XSS

### Changed

- Internal refactor
`

beforeEach(() => {
  globalThis.fetch = realFetch
  fetched = []
  clearChangelogCache()
})

after(() => {
  globalThis.fetch = realFetch
})

test('parseChangelog разбирает версии, даты и секции', () => {
  const releases = parseChangelog(SAMPLE)
  assert.equal(releases.length, 2)

  const [latest, previous] = releases
  assert.equal(latest.version, '2.0.0')
  assert.equal(latest.date, '2026-03-01')
  assert.deepEqual(latest.sections.map((section) => section.kind), ['added', 'changed', 'fixed', 'removed'])
  assert.deepEqual(latest.sections.map((section) => section.label), ['Новое', 'Улучшения', 'Исправления', 'Удалено'])
  assert.deepEqual(latest.sections[0].items, ['New --json flag', 'Поддержка ссылок'])
  assert.equal(latest.sections[1].items[0], 'Faster startup')
  assert.equal(latest.sections[2].items[0], 'Crash on empty input')
  assert.equal(latest.sections[3].items[0], 'Legacy API')

  assert.equal(previous.version, '1.5.0')
  assert.equal(previous.date, '2026-02-01')
  assert.deepEqual(previous.sections.map((section) => section.kind), ['security', 'changed'])
  assert.equal(previous.sections[1].items[0], 'Internal refactor')

  // Каждая секция несёт эмодзи и непустые пункты.
  for (const release of releases) {
    for (const section of release.sections) {
      assert.equal(typeof section.emoji, 'string')
      assert.ok(section.emoji.length > 0)
      assert.ok(section.items.length > 0)
      for (const item of section.items) {
        assert.equal(typeof item, 'string')
        assert.ok(item.trim().length > 0)
      }
    }
  }
})

test('parseChangelog понимает разные форматы заголовков и дат', () => {
  const text = `
## 3.0.0 — 2026-04-01
### Added
- тройка

## [2.1.0] — 2026-03-01
### Fixed
- двойка

## v4.1.2 (2026-02-01)
### Removed
- v-версия

## [1.0.0]
### Added
- без даты

## Unreleased
### Added
- ещё не выпущено
`
  const releases = parseChangelog(text)
  // Список отдаётся по убыванию semver, а не в порядке появления в файле.
  assert.deepEqual(releases.map((release) => release.version), ['4.1.2', '3.0.0', '2.1.0', '1.0.0'])
  assert.deepEqual(releases.map((release) => release.date), ['2026-02-01', '2026-04-01', '2026-03-01', null])

  // «## Unreleased» не считается релизом, но его пункты попадают к предыдущему.
  assert.equal(releases.length, 4)
  assert.ok(releases[3].sections.some((section) => section.items.includes('ещё не выпущено')))
})

test('parseChangelog склеивает перенесённые строки пункта', () => {
  const text = `
## [3.1.0] — 2026-12-13
### Исправлено
- **Автор в LICENSE.** В строке копирайта теперь
  \`Sonnet360\` вместо старого ника,
  текст лицензии не менялся.
- Короткий пункт
`
  const releases = parseChangelog(text)
  assert.equal(releases.length, 1)
  const items = releases[0].sections[0].items
  assert.equal(items.length, 2)
  assert.equal(
    items[0],
    'Автор в LICENSE. В строке копирайта теперь Sonnet360 вместо старого ника, текст лицензии не менялся.',
  )
  assert.equal(items[1], 'Короткий пункт')
})

test('parseChangelog маппит русские и нестандартные заголовки в known kinds', () => {
  const text = `
## [1.0.0] — 2026-01-01
### Новое
- новинка
### Улучшено
- лучше
### Исправлено
- починили
### Удалено
- убрали
### Безопасность
- защитили
### Что-то своё
- прочее
`
  const releases = parseChangelog(text)
  assert.equal(releases.length, 1)
  assert.deepEqual(
    releases[0].sections.map((section) => section.kind),
    ['added', 'changed', 'fixed', 'removed', 'security', 'other'],
  )
  assert.equal(releases[0].sections[5].label, 'Прочее')
})

test('пункты до первой секции попадают в «Прочее», а релизы без пунктов отбрасываются', () => {
  const text = `
## [2.0.0] — 2026-02-01
- пункт до секции
### Added
- пункт секции

## [1.0.0] — 2026-01-01

## [0.9.0] — 2025-12-01
### Fixed
- единственный пункт
`
  const releases = parseChangelog(text)
  assert.deepEqual(releases.map((release) => release.version), ['2.0.0', '0.9.0'])

  const sections = releases[0].sections
  assert.equal(sections[0].kind, 'other')
  assert.deepEqual(sections[0].items, ['пункт до секции'])
  assert.equal(sections[1].kind, 'added')
})

test('пустая и мусорная история даёт пустой список', () => {
  for (const input of ['', '   \n\n', null, undefined, '# Just a title', '- просто пункт', '## без версии\n### Added\n- x']) {
    assert.deepEqual(parseChangelog(input), [], `вход ${JSON.stringify(input)}`)
  }
})

test('порядок релизов сохраняется, а список ограничен 15 последними', () => {
  const releases = []
  for (let major = 20; major >= 1; major -= 1) {
    releases.push(`## [${major}.0.0] — 2026-01-${String(major).padStart(2, '0')}\n### Added\n- пункт ${major}\n`)
  }
  const parsed = parseChangelog(releases.join('\n'))
  assert.equal(parsed.length, 15)
  // Порядок документа не пересортировывается: первые релизы файла — первые в списке.
  assert.equal(parsed[0].version, '20.0.0')
  assert.equal(parsed[14].version, '6.0.0')
})

test('loadChangelog находит CHANGELOG.md и кэширует результат', async () => {
  stubNetwork({ [raw('alice', 'demo', 'CHANGELOG.md')]: SAMPLE })

  const first = await loadChangelog('alice', 'demo')
  assert.equal(first.available, true)
  assert.equal(first.path, 'CHANGELOG.md')
  assert.equal(first.releases.length, 2)
  assert.equal(fetched.length, 1)

  const second = await loadChangelog('alice', 'demo')
  assert.equal(second, first, 'повторный вызов должен вернуть объект из кэша')
  assert.equal(fetched.length, 1, 'кэш не должен запрашивать сеть')

  clearChangelogCache()
  const third = await loadChangelog('alice', 'demo')
  assert.notEqual(third, first)
  assert.equal(fetched.length, 2)
  assert.equal(third.releases.length, 2)
})

test('loadChangelog перебирает имена файлов и берёт первое непустое', async () => {
  stubNetwork({
    [raw('alice', 'demo', 'CHANGELOG.md')]: 'short', // слишком коротко — пропускается
    [raw('alice', 'demo', 'CHANGES.md')]: SAMPLE,
  })

  const result = await loadChangelog('alice', 'demo')
  assert.equal(result.available, true)
  assert.equal(result.path, 'CHANGES.md')
  assert.equal(result.releases.length, 2)
  // Порядок поиска: CHANGELOG.md → changelog.md → CHANGELOG → CHANGES.md.
  assert.deepEqual(
    fetched.map((url) => url.split('/').pop()),
    ['CHANGELOG.md', 'changelog.md', 'CHANGELOG', 'CHANGES.md'],
  )
})

test('loadChangelog без истории отдаёт пустой результат и проверяет все пути', async () => {
  stubNetwork({})
  const result = await loadChangelog('alice', 'empty')
  assert.equal(result.available, false)
  assert.equal(result.path, null)
  assert.deepEqual(result.releases, [])
  assert.equal(fetched.length, 6)
})

test('loadChangelog не падает, если сеть недоступна', async () => {
  globalThis.fetch = async () => {
    throw new Error('network down')
  }
  const result = await loadChangelog('alice', 'offline')
  assert.equal(result.available, false)
  assert.equal(result.path, null)
  assert.deepEqual(result.releases, [])
})
