// История обновлений плагина из его CHANGELOG.md в GitHub.
//
// Ничего не выдумываем: если файла нет или он не парсится — так и говорим.
// Перевод строк делает клиент через обычную цепочку переводчиков (общий кэш).

const CACHE_TTL = 10 * 60 * 1000
const cache = new Map()

const PATHS = ['CHANGELOG.md', 'changelog.md', 'CHANGELOG', 'CHANGES.md', 'HISTORY.md', 'docs/CHANGELOG.md']

const KIND_META = [
  { kind: 'added', emoji: '✨', label: 'Новое', test: /^(added|add|new|features?|новое|добавлено|новые возможности)/i },
  { kind: 'changed', emoji: '🔧', label: 'Улучшения', test: /^(changed|change|improved?|updates?|изменено|улучшено|обновлено)/i },
  { kind: 'fixed', emoji: '🐛', label: 'Исправления', test: /^(fixed|fix|bug ?fixes|исправлено|исправления|починено)/i },
  { kind: 'removed', emoji: '🗑️', label: 'Удалено', test: /^(removed|deprecated|удалено)/i },
  { kind: 'security', emoji: '🛡️', label: 'Безопасность', test: /^(security|безопасность)/i },
]

const HEADING = /^##\s+(?:\[)?(?:v)?(\d+\.\d+(?:\.\d+)?[\w.-]*)\]?[\s—-]*(?:\(?(\d{4}-\d{2}-\d{2})\)?)?/

function kindOf(line) {
  // Заголовки пишутся и так: «### Добавлено», и так: «### ✨ Новое».
  // Эмодзи в начале не должно ломать распознавание раздела.
  const text = line
    .replace(/^#+\s*/, '')
    .replace(/^[^\p{L}\p{N}]+/u, '')
    .trim()
  return KIND_META.find((meta) => meta.test.test(text)) ?? { kind: 'other', emoji: '📌', label: 'Прочее' }
}

/** Сортирует релизы от новых к старым (semver, без учёта префиксов). */
function byVersionDesc(a, b) {
  const left = String(a.version).replace(/^v/i, '').split(/[.+-]/).map((part) => Number.parseInt(part, 10) || 0)
  const right = String(b.version).replace(/^v/i, '').split(/[.+-]/).map((part) => Number.parseInt(part, 10) || 0)
  for (let index = 0; index < 3; index += 1) {
    const diff = (right[index] ?? 0) - (left[index] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

/** Убирает markdown-разметку из текста пункта. */
function clean(text) {
  return String(text)
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .trim()
}

/** Парсит markdown-чейнджлог в структурированные релизы. */
export function parseChangelog(text) {
  const lines = String(text ?? '').split(/\r?\n/)
  const releases = []
  let current = null
  let section = null
  let lastItem = null

  for (const line of lines) {
    const release = line.match(HEADING)
    if (release) {
      current = { version: release[1], date: release[2] ?? null, sections: [], raw: '' }
      releases.push(current)
      section = null
      lastItem = null
      continue
    }
    if (!current) continue
    if (/^###\s+/.test(line)) {
      const meta = kindOf(line)
      section = { kind: meta.kind, emoji: meta.emoji, label: meta.label, items: [] }
      current.sections.push(section)
      lastItem = null
      continue
    }
    if (/^##\s+/.test(line) && !release) {
      section = null
      lastItem = null
      continue
    }
    const bullet = line.match(/^\s*[-*]\s+(.*\S)\s*$/)
    if (bullet) {
      if (!section) {
        section = { kind: 'other', emoji: '📌', label: 'Прочее', items: [] }
        current.sections.push(section)
      }
      section.items.push(clean(bullet[1]))
      lastItem = section.items
      continue
    }
    // Строка-продолжение пункта: в CHANGELOG пункты переносятся по строкам.
    if (lastItem && line.trim()) {
      const index = lastItem.length - 1
      lastItem[index] = `${lastItem[index]} ${clean(line)}`.trim()
    }
  }

  return releases
    .filter((release) => release.sections.some((entry) => entry.items.length))
    .sort(byVersionDesc)
    .slice(0, 15)
}

async function fetchText(url) {
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': 'dsh-market-ru-changelog' },
      signal: AbortSignal.timeout(12000),
      redirect: 'follow',
    })
    if (!response.ok) return null
    return await response.text()
  } catch {
    return null
  }
}

/** Ищет CHANGELOG.md в репозитории и парсит его. */
export async function loadChangelog(owner, repo) {
  const key = `${owner}/${repo}`.toLowerCase()
  const cached = cache.get(key)
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value

  let found = null
  let usedPath = null
  for (const path of PATHS) {
    const text = await fetchText(`https://raw.githubusercontent.com/${owner}/${repo}/HEAD/${path}`)
    if (text && text.length > 20) {
      found = text
      usedPath = path
      break
    }
  }

  const releases = found ? parseChangelog(found) : []
  const value = { available: Boolean(releases.length), path: usedPath, releases }
  cache.set(key, { at: Date.now(), value })
  return value
}

export function clearChangelogCache() {
  cache.clear()
}
