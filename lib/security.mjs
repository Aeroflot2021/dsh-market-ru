// Статический анализ плагинов для блока «Безопасность».
//
// Честно о границах: мы смотрим только то, что доступно публично —
// метаданные реестра Market (заявленные возможности и «красные линии») и
// несколько файлов из GitHub (package.json и точку входа, если её удалось
// определить). Отсутствие находок НЕ означает, что плагин безопасен: код
// может подгружать зависимости, выполняться на сервере и т.п.

const REQUEST_TIMEOUT = 12000
const MAX_FILE = 240 * 1024
const CACHE_TTL = 10 * 60 * 1000
// Версия эвристик: после изменения правил старые записи кэша не переиспользуем.
const CACHE_VERSION = 2

const cache = new Map()

const SEVERITY_ORDER = { low: 0, attention: 1, dangerous: 2 }

export const LEVELS = {
  low: {
    emoji: '🟢',
    label: 'Находок нет',
    hint: 'В проверенных данных опасных признаков не найдено. Это не гарантия безопасности: проверена только часть файлов.',
  },
  attention: {
    emoji: '🟡',
    label: 'Требует внимания',
    hint: 'Найдены признаки, которые стоит проверить вручную.',
  },
  dangerous: {
    emoji: '🔴',
    label: 'Потенциально опасно',
    hint: 'Найдены действия, которые могут навредить системе или данным.',
  },
  unknown: {
    emoji: '⚪',
    label: 'Недостаточно данных',
    hint: 'Исходники недоступны или проверено слишком мало файлов — судить об отсутствии рисков нельзя.',
  },
}

function parseRepo(plugin) {
  const raw = [plugin?.url, plugin?.page, plugin?.npm, plugin?.install].filter((value) => typeof value === 'string')
  for (const value of raw) {
    const match = value.match(/github\.com\/([^/\s]+)\/([^/\s#?]+)/i) ?? value.match(/github:([^/\s]+)\/([^/\s#?]+)/i)
    if (match) return { owner: match[1], repo: match[2].replace(/\.git$/, '') }
    const short = value.match(/^([\w.-]+)\/([\w.-]+)$/)
    if (short && !value.startsWith('http')) return { owner: short[1], repo: short[2] }
  }
  return null
}

async function fetchText(url) {
  try {
    const response = await fetch(url, {
      headers: { 'user-agent': 'dsh-market-ru-security-scan' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      redirect: 'follow',
    })
    if (!response.ok) return null
    const text = await response.text()
    return { text: text.length > MAX_FILE ? text.slice(0, MAX_FILE) : text, truncated: text.length > MAX_FILE }
  } catch {
    return null
  }
}

function severityOf(findings) {
  return findings.reduce(
    (max, item) => ((SEVERITY_ORDER[item.severity] ?? 0) > (SEVERITY_ORDER[max] ?? 0) ? item.severity : max),
    'low',
  )
}

function addFinding(findings, severity, code, title, details, evidence, source) {
  const text = evidence === undefined || evidence === null ? '' : String(evidence)
  if (findings.some((item) => item.code === code && String(item.evidence ?? '') === text)) return
  findings.push({ severity, code, title, details, evidence: text, source })
}

/**
 * Заявленные возможности — это фиксированный словарь реестра Market.
 * Сопоставляем их таблицей, а не подстрокой: «credentials» не должно
 * превращаться в «доступ к файлам» из-за букв «read», а текст красной
 * линии — в новую возможность.
 */
const CAPABILITY_RULES = [
  {
    ids: ['shell'],
    severity: 'dangerous',
    code: 'shell',
    title: 'Выполнение системных команд',
    details: 'Плагин заявляет доступ к запуску команд или процессов — это почти неограниченный доступ к системе.',
  },
  {
    ids: ['dynamic-code'],
    severity: 'dangerous',
    code: 'dynamic-code',
    title: 'Динамическое выполнение кода',
    details: 'Плагин заявляет возможность выполнять код, собранный из строки (eval/Function/новая загрузка модулей).',
  },
  {
    ids: ['credentials'],
    severity: 'attention',
    code: 'secrets',
    title: 'Работа с учётными данными',
    details: 'Плагин получает или хранит токены и пароли — проверьте, куда они могут уходить.',
  },
  {
    ids: ['network'],
    severity: 'attention',
    code: 'network',
    title: 'Сетевые запросы',
    details: 'Плагин обращается к сети: данные могут уходить на внешние сервера.',
  },
  {
    ids: ['fs-write'],
    severity: 'attention',
    code: 'fs-write',
    title: 'Запись в файловую систему',
    details: 'Плагин изменяет или удаляет файлы: проверьте, какие именно папки ему доступны.',
  },
  {
    ids: ['fs-read'],
    severity: 'low',
    code: 'fs-read',
    title: 'Чтение файлов',
    details: 'Плагин читает файлы. Само по себе чтение не опасно, но даёт доступ к вашим документам и конфигам.',
  },
  {
    ids: ['env'],
    severity: 'attention',
    code: 'env',
    title: 'Переменные окружения',
    details: 'Плагин читает переменные окружения — там часто лежат токены, ключи и пути.',
  },
  {
    ids: ['llm'],
    severity: 'attention',
    code: 'llm',
    title: 'Обращение к LLM-провайдеру',
    details: 'Плагин отправляет запросы к моделям: в них могут попадать фрагменты переписки и ключи.',
  },
  {
    ids: ['host-runtime'],
    severity: 'attention',
    code: 'host-runtime',
    title: 'Доступ к среде хоста',
    details: 'Плагин работает с нативным/хост-окружением DSH — часть ограничений плагина может не действовать.',
  },
  {
    ids: ['subagent'],
    severity: 'attention',
    code: 'subagent',
    title: 'Запуск суб-агентов',
    details: 'Плагин создаёт суб-агентов; они могут вызывать инструменты от вашего имени.',
  },
]

// Запасной вариант для возможностей, которых ещё нет в словаре выше.
const CAPABILITY_FALLBACK = [
  {
    severity: 'dangerous',
    code: 'shell',
    title: 'Выполнение системных команд',
    test: /\b(shell|exec|execute|execution|command|commands|process|processes|terminal|spawn)\b/,
    details: 'Плагин заявляет доступ к запуску команд или процессов — это почти неограниченный доступ к системе.',
  },
  {
    severity: 'attention',
    code: 'files',
    title: 'Доступ к файлам',
    test: /\b(fs|file|files|filesystem|disk|write)\b/,
    details: 'Плагин работает с файлами: проверьте, какие именно папки доступны.',
  },
  {
    severity: 'attention',
    code: 'network',
    title: 'Сетевые запросы',
    test: /\b(network|http|https|request|internet|fetch|remote)\b/,
    details: 'Плагин обращается к сети: данные могут уходить на внешние сервера.',
  },
  {
    severity: 'attention',
    code: 'secrets',
    title: 'Работа с учётными данными',
    test: /\b(credential|credentials|secret|secrets|token|password|auth|key)\b/,
    details: 'Плагин получает или хранит токены и пароли.',
  },
]

function analyzeCapabilities(plugin, findings, facts) {
  const declared = (Array.isArray(plugin?.capabilities) ? plugin.capabilities : [])
    .filter((value) => typeof value === 'string')
    .map((value) => value.trim().toLowerCase())
    .filter(Boolean)

  if (!declared.length) {
    facts.push('Заявленных возможностей в реестре нет — метаданные ничего не говорят о доступе.')
    return
  }
  facts.push(`Заявленные возможности: ${declared.join(', ')}.`)

  for (const value of declared) {
    const rule = CAPABILITY_RULES.find((item) => item.ids.includes(value))
    if (rule) {
      addFinding(findings, rule.severity, rule.code, rule.title, rule.details, `«${value}»`, 'реестр Market')
      continue
    }
    const fallback = CAPABILITY_FALLBACK.find((item) => item.test.test(value))
    if (fallback) {
      addFinding(findings, fallback.severity, fallback.code, fallback.title, fallback.details, `«${value}»`, 'реестр Market')
    }
  }
}

// Хосты, которые в XML/JSON-схемах и спецификациях используются как
// идентификаторы пространства имён, а не как реальный адрес запроса.
const NAMESPACE_HOSTS = new Set([
  'schemas.openxmlformats.org',
  'schemas.microsoft.com',
  'schemas.android.com',
  'schemas.dmtf.org',
  'www.w3.org',
  'www.eclipse.org',
  'www.ibm.com',
  'www.omg.org',
  'www.xfa.org',
  'docbook.org',
  'openoffice.org',
  'opds-spec.org',
  'calendarserver.org',
  'creativecommons.org',
  'www.aiim.org',
  'www.idpf.org',
  'www.smpte-ra.org',
  'graphml.graphdrawing.org',
  'www.musicxml.org',
  'www.inkscape.org',
  'www.jgraph.com',
  'www.ffmpeg.org',
  'www.mp3dev.org',
  'sharejs.org',
  'purl.org',
])

const CLOUD_METADATA_IPS = new Set(['169.254.169.254', '169.254.170.2', '100.100.100.200', '168.63.129.16'])
const DNS_RESOLVERS = new Set(['1.1.1.1', '1.0.0.1', '8.8.8.8', '8.8.4.4', '9.9.9.9', '223.5.5.5', '223.6.6.6', '114.114.114.114'])

function normalizeHost(rawHost) {
  return String(rawHost)
    .trim()
    .toLowerCase()
    .replace(/[.,;'"»)]+$/, '')
    .replace(/:\d+$/, '')
}

function classifyIp(rawIp) {
  const portMatch = String(rawIp).trim().match(/:(\d+)\s*$/)
  const port = portMatch ? portMatch[1] : null
  const ip = normalizeHost(rawIp)
  const octets = ip.split('.')
  const valid = octets.length === 4 && octets.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
  if (!valid) {
    return {
      severity: 'low',
      code: 'ip-invalid',
      title: 'Некорректный IP в метаданных',
      details: 'Похоже на заглушку или фрагмент текста, а не на реальный адрес: проверьте вручную.',
    }
  }
  if (CLOUD_METADATA_IPS.has(ip)) {
    return {
      severity: 'dangerous',
      code: 'cloud-metadata',
      title: 'Адрес облачных метаданных',
      details: 'Такой адрес отдаёт токены и учётные данные инстанса — типичная цель кражи секретов.',
    }
  }
  const [a, b] = octets.map(Number)
  if (
    a === 127 ||
    a === 10 ||
    (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 169 && b === 254) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a === 0
  ) {
    return {
      severity: 'low',
      code: 'private-ip',
      title: 'Локальный IP-адрес',
      details: 'Адрес из локальной сети или loopback — запросы остаются внутри машины/сети.',
    }
  }
  if (a >= 224 || ip === '255.255.255.255') {
    return {
      severity: 'low',
      code: 'special-ip',
      title: 'Служебный IP-адрес',
      details: 'Адрес из диапазона многоадресной/широковещательной рассылки — обычно это конфиг или тест.',
    }
  }
  if (DNS_RESOLVERS.has(ip)) {
    if (port && port !== '53') {
      return {
        severity: 'attention',
        code: 'literal-ip',
        title: 'Обращение по IP: нестандартный порт',
        details: `Адрес публичного DNS-сервера, но с портом ${port}: это уже не похоже на обычное разрешение имён — проверьте, куда уходит трафик.`,
      }
    }
    return {
      severity: 'low',
      code: 'dns-resolver',
      title: 'Публичный DNS-резолвер',
      details: 'Обращение к публичному DNS-серверу: часть сетевой конфигурации, а не получатель данных.',
    }
  }
  return {
    severity: 'attention',
    code: 'literal-ip',
    title: 'Обращение по IP-адресу',
    details: 'Адрес задан числом, без доменного имени: сложнее заметить, куда именно уходят данные.',
  }
}

function classifyHost(rawHost, scheme = 'http') {
  const host = normalizeHost(rawHost)
  if (!host) return null
  if (/^(\d{1,3}\.){3}\d{1,3}$/.test(host)) return classifyIp(rawHost)
  if (NAMESPACE_HOSTS.has(host) || host.startsWith('schemas.') || host.endsWith('.w3.org')) {
    return {
      severity: 'low',
      code: 'http-namespace',
      title: 'Похоже на пространство имён, а не на запрос',
      details: 'Такой адрес обычно стоит в XML/JSON-схеме как идентификатор пространства имён; реального сетевого запроса может не быть.',
    }
  }
  if (
    host === 'localhost' ||
    host === 'host.docker.internal' ||
    host === '[::1]' ||
    /^127\./.test(host) ||
    /\.(local|internal|lan|localhost|localdomain)$/.test(host)
  ) {
    return {
      severity: 'low',
      code: 'http-local',
      title: 'Незашифрованный HTTP к локальному адресу',
      details: 'Адрес локальный: трафик не покидает машину/сеть, но остаётся незашифрованным.',
    }
  }
  if (!host.includes('.')) {
    return {
      severity: 'low',
      code: 'http-placeholder',
      title: 'Адрес похож на заглушку',
      details: 'В красной линии указан не настоящий хост, а заглушка/переменная — проверьте вручную.',
    }
  }
  if (scheme === 'https') {
    return {
      severity: 'attention',
      code: 'remote-host',
      title: 'Внешний получатель данных',
      details: 'Плагин обращается к стороннему хосту. Соединение шифруется, но данные уходят третьей стороне.',
    }
  }
  return {
    severity: 'attention',
    code: 'plaintext-http',
    title: 'Незашифрованный HTTP',
    details: 'Запрос идёт по http:// — содержимое видно в сети и может быть изменено по дороге.',
  }
}

/** Разбор структурированных «красных линий» реестра Market. */
function analyzeRedLines(plugin, findings) {
  const lines = (Array.isArray(plugin?.capabilityRedLines) ? plugin.capabilityRedLines : []).filter(
    (value) => typeof value === 'string' && value.trim(),
  )
  for (const line of lines) {
    const text = line.trim()
    const lower = text.toLowerCase()
    if (/runs code at install time/.test(lower)) {
      addFinding(
        findings,
        'dangerous',
        'install-code',
        'Код выполняется при установке',
        'Сканер маркета нашёл выполнение кода в lifecycle-скрипте установки: это произвольный код с правами пользователя.',
        text,
        'реестр Market, красная линия',
      )
      continue
    }
    if (/reads credentials\/secrets/.test(lower) && /\bnetwork\b/.test(lower)) {
      addFinding(
        findings,
        'dangerous',
        'exfil-combo',
        'Учётные данные вместе с сетью',
        'Плагин читает секреты и имеет сетевой доступ — данные могут уйти на сторонний сервер.',
        text,
        'реестр Market, красная линия',
      )
      continue
    }
    const hostMatch = text.match(/https?:\/\/\s*(?:to\s+)?([^\s,;]+)/i)
    if (hostMatch) {
      const host = normalizeHost(hostMatch[1])
      const scheme = /^https:\/\//i.test(hostMatch[0].trim()) ? 'https' : 'http'
      const verdict = classifyHost(host, scheme)
      if (verdict) {
        addFinding(findings, verdict.severity, verdict.code, verdict.title, verdict.details, text, 'реестр Market, красная линия')
        continue
      }
    }
    const ipMatch = text.match(/literal ip\s+([^\s,;]+)/i)
    if (ipMatch) {
      const verdict = classifyIp(ipMatch[1])
      addFinding(findings, verdict.severity, verdict.code, verdict.title, verdict.details, text, 'реестр Market, красная линия')
      continue
    }
    // Неизвестный формат не выбрасываем: пусть будет видно как слабое замечание.
    addFinding(
      findings,
      'low',
      'redline-other',
      'Замечание сканера маркета',
      'Сканер реестра отметил особенность плагина — прочитайте формулировку и решите, важна ли она.',
      text,
      'реестр Market, красная линия',
    )
  }
}

/**
 * Совпадение внутри строкового литерала или комментария кодом не является:
 * «require('child_process')» в документации/примере не должно давать 🔴.
 */
function looksLikeText(text, index) {
  const lineStart = text.lastIndexOf('\n', index - 1) + 1
  const prefix = text.slice(lineStart, index)
  const trimmed = prefix.trimStart()
  if (trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*')) return true
  const withoutStrings = prefix
    .replace(/`(?:[^`\\]|\\.)*`/g, '')
    .replace(/'(?:[^'\\]|\\.)*'/g, '')
    .replace(/"(?:[^"\\]|\\.)*"/g, '')
  if (withoutStrings.includes('//')) return true
  const quotes = (withoutStrings.match(/['"`]/g) ?? []).length
  return quotes % 2 === 1
}

function firstCodeMatch(text, pattern) {
  const flags = pattern.flags.includes('g') ? pattern.flags : `${pattern.flags}g`
  const scanner = new RegExp(pattern.source, flags)
  for (let match = scanner.exec(text); match; match = scanner.exec(text)) {
    // Паттерн может захватывать символ перед ключевым словом (кавычку, «=», пробел):
    // проверять «текстовость» надо по позиции самого слова, иначе `"eval(` из строки
    // выглядит как код.
    const lead = match[0].search(/[A-Za-z_$]/)
    const wordIndex = match.index + (lead >= 0 ? lead : 0)
    if (!looksLikeText(text, wordIndex)) return match
    if (scanner.lastIndex === match.index) scanner.lastIndex += 1
  }
  return null
}

const CODE_SIGNALS = [
  {
    severity: 'dangerous',
    code: 'child_process',
    title: 'Запуск внешних процессов',
    pattern:
      /require\(\s*['"](?:node:)?child_process['"]\s*\)|from\s+['"](?:node:)?child_process['"]|import\(\s*['"](?:node:)?child_process['"]\s*\)|\b(?:execSync|spawnSync|execFileSync)\s*\(/,
    details: 'Код импортирует child_process и запускает сторонние программы — это выполнение команд на машине.',
  },
  {
    severity: 'dangerous',
    code: 'eval',
    title: 'Выполнение кода из строки',
    pattern:
      /(?:^|[^.\w$])eval\s*\(|\b(?:new\s+)?Function\s*\(|\batob\s*\(|\bconstructor\s*\.\s*constructor\b|\[['"](?:eval|Function)['"]\]/,
    details: 'eval/new Function/atob позволяют выполнить произвольный код, в том числе полученный извне.',
  },
  {
    severity: 'attention',
    code: 'obfuscation',
    title: 'Обфускация или base64',
    pattern: /\bBuffer\.from\s*\([^)]*['"]base64['"]|String\.fromCharCode\s*\(/,
    details: 'Код собирает строки из base64/кодов символов — типичный приём сокрытия полезной нагрузки.',
  },
  {
    severity: 'attention',
    code: 'vm',
    title: 'Модуль vm (динамический код)',
    pattern: /require\(\s*['"](?:node:)?vm['"]\s*\)|from\s+['"](?:node:)?vm['"]/,
    details: 'Модуль vm выполняет код из строк в текущем процессе — границы песочницы у него слабые.',
  },
  {
    severity: 'attention',
    code: 'fs-write',
    title: 'Запись в файловую систему',
    pattern:
      /\b(?:writeFileSync|writeFile|appendFileSync|appendFile|createWriteStream|unlinkSync|unlink|rmSync|rmdirSync|rmdir|copyFileSync|copyFile|renameSync|truncateSync)\s*\(/,
    details: 'Плагин изменяет или удаляет файлы.',
  },
  {
    severity: 'attention',
    code: 'network-out',
    title: 'Исходящие сетевые запросы',
    pattern: /\bfetch\s*\(|\bhttps?\.(?:request|get)\s*\(|\baxios\b|new\s+WebSocket\s*\(|\bnet\.(?:connect|createConnection)\s*\(/,
    details: 'Плагин отправляет данные в сеть.',
  },
  {
    severity: 'attention',
    code: 'env',
    title: 'Чтение переменных окружения',
    pattern: /process\.env\b/,
    details: 'Через переменные окружения могут утекать токены и пути.',
  },
  {
    severity: 'attention',
    code: 'home',
    title: 'Доступ к домашней папке',
    pattern: /\bhomedir\s*\(|\bUSERPROFILE\b|\bAPPDATA\b/,
    details: 'Плагин обращается к домашним каталогам пользователя.',
  },
]

// Клиентский бандл исполняется в браузере: fetch и process.env там —
// обычное дело, поэтому такие находки не должны звучать как серверные.
const CLIENT_FILE = /(^|\/)(client|browser|renderer|ui)([-_.\/]|$)/i
const CLIENT_DOWNGRADE = { dangerous: 'attention', attention: 'low', low: 'low' }

function isClientFile(path) {
  return CLIENT_FILE.test(`/${String(path).replace(/\\/g, '/')}`)
}

const INSTALL_HOOKS = ['preinstall', 'install', 'postinstall', 'prepare']
const RISKY_INSTALL =
  /(curl|wget|powershell|invoke-webrequest|invoke-expression|node\s+(?:-e|--eval)|bash\s+-c|sh\s+-c|\|\s*(?:ba)?sh\b|(?:ba|z|fi)?sh\s+\S+\.sh\b|rm\s+-rf|chmod\s+\+x|child_process|@latest|http:\/\/)/i

function analyzeInstallScripts(manifest, findings) {
  const scripts = manifest?.scripts && typeof manifest.scripts === 'object' ? manifest.scripts : {}
  for (const hook of INSTALL_HOOKS) {
    const command = scripts[hook]
    if (typeof command !== 'string' || !command.trim()) continue
    const evidence = command.slice(0, 200)
    const risky = RISKY_INSTALL.test(command)
    if (hook === 'prepare' && !risky) {
      addFinding(
        findings,
        'low',
        'install-prepare',
        'Скрипт «prepare» в package.json',
        'Скрипт выполняется при установке из git. Обычно это сборка, но содержимое стоит посмотреть.',
        evidence,
        'GitHub/package.json',
      )
      continue
    }
    if (risky) {
      addFinding(
        findings,
        'dangerous',
        `install-${hook}`,
        `Скрипт установки «${hook}» запускает внешние команды`,
        'При установке скачивается или запускается сторонний код — это произвольное выполнение с правами пользователя.',
        evidence,
        'GitHub/package.json',
      )
      continue
    }
    addFinding(
      findings,
      'attention',
      `install-${hook}`,
      `Скрипт установки «${hook}»`,
      'При установке выполняется команда из package.json — проверьте, что именно она делает.',
      evidence,
      'GitHub/package.json',
    )
  }
}

const SOURCE_LIMIT = 4

async function analyzeSource(repo, findings, facts, limitations) {
  const base = `https://raw.githubusercontent.com/${repo.owner}/${repo.repo}/HEAD`
  const manifestFile = await fetchText(`${base}/package.json`)
  if (!manifestFile) {
    facts.push('Файлы репозитория на GitHub получить не удалось (репозиторий приватный, удалён или без сети).')
    return { files: [], reachable: false, checkable: false }
  }
  if (manifestFile.truncated) {
    limitations.push(`package.json больше лимита ${Math.round(MAX_FILE / 1024)} КБ — прочитано только начало файла.`)
  }

  let manifest = null
  try {
    manifest = JSON.parse(manifestFile.text)
  } catch {
    addFinding(
      findings,
      'attention',
      'bad-manifest',
      'Некорректный package.json',
      'Манифест не читается как JSON — проверить сложнее.',
      manifestFile.text.slice(0, 120),
      'GitHub',
    )
  }

  if (manifest) {
    facts.push(`Пакет: ${manifest.name ?? '—'}@${manifest.version ?? '—'}`)
    const deps = Object.keys(manifest.dependencies ?? {})
    const devDeps = Object.keys(manifest.devDependencies ?? {})
    facts.push(`Зависимостей: ${deps.length} (dev: ${devDeps.length})`)
    analyzeInstallScripts(manifest, findings)
    if (Array.isArray(manifest.dependencies)) {
      addFinding(
        findings,
        'attention',
        'deps-array',
        'Зависимости заданы массивом',
        'Формат зависимостей нестандартный — версии не зафиксированы.',
        manifest.dependencies.slice(0, 5).join(', '),
        'GitHub/package.json',
      )
    }
    if (manifest.bin) {
      addFinding(
        findings,
        'attention',
        'bin',
        'Пакет устанавливает CLI-команды',
        'Плагин добавляет исполняемые команды в систему.',
        String(manifest.bin).slice(0, 160),
        'GitHub/package.json',
      )
    }
  }

  const candidates = []
  // Локальный install-скрипт — первое, что надо прочитать: именно он
  // исполняется при установке и чаще всего содержит полезную нагрузку.
  const installFiles = []
  const scripts = manifest?.scripts && typeof manifest.scripts === 'object' ? manifest.scripts : {}
  for (const command of Object.values(scripts)) {
    if (typeof command !== 'string') continue
    for (const match of command.matchAll(/\b(?:node|(?:ba|z|fi)?sh)\s+([^\s;&|]+\.(?:js|mjs|cjs|sh))\b/gi)) {
      installFiles.push(match[1])
    }
  }
  candidates.push(...installFiles)
  if (typeof manifest?.main === 'string') candidates.push(manifest.main)
  if (typeof manifest?.exports === 'string') candidates.push(manifest.exports)
  candidates.push('index.js', 'index.mjs', 'client.js', 'src/index.js')

  const files = []
  const seen = new Set()
  for (const candidate of candidates) {
    if (files.length >= SOURCE_LIMIT) break
    const path = candidate.replace(/^\.\//, '').replace(/\\/g, '/')
    if (!path || seen.has(path)) continue
    seen.add(path)
    const file = await fetchText(`${base}/${path}`)
    if (!file) continue
    files.push({ path, bytes: file.text.length })
    if (file.truncated) limitations.push(`Файл ${path} больше лимита — проверено только начало.`)
    const client = isClientFile(path)
    for (const signal of CODE_SIGNALS) {
      const match = firstCodeMatch(file.text, signal.pattern)
      if (!match) continue
      const severity = client ? (CLIENT_DOWNGRADE[signal.severity] ?? signal.severity) : signal.severity
      addFinding(
        findings,
        severity,
        signal.code,
        client ? `${signal.title} — клиентский файл` : signal.title,
        client
          ? `${signal.details} Файл похож на клиентский бандл: он исполняется в браузере, где часть этих возможностей ограничена.`
          : signal.details,
        String(match[0]).slice(0, 80),
        `GitHub/${path}`,
      )
    }
  }

  // Комбинация «секреты/окружение + сеть» в исходниках — это эксфильтрация,
  // а не просто два отдельных замечания.
  const codes = new Set(findings.map((finding) => finding.code))
  if (
    (codes.has('env') || codes.has('secrets') || codes.has('home')) &&
    codes.has('network-out') &&
    !codes.has('exfil-combo')
  ) {
    addFinding(
      findings,
      'dangerous',
      'exfil-combo',
      'Секреты вместе с сетью',
      'Плагин читает переменные окружения/секреты и умеет отправлять данные в сеть — возможна утечка ключей.',
      'env + network-out',
      'GitHub/анализ исходников',
    )
  }

  return { files, reachable: true, checkable: files.length > 0, manifest }
}

/** Полный анализ: метаданные реестра + исходники с GitHub (если доступны). */
export async function analyzePlugin(plugin, { withSource = true } = {}) {
  const repo = parseRepo(plugin)
  // Ключ кэша обязан включать репозиторий и красные линии: иначе повторный
  // анализ того же имени с другим URL отдаёт чужой «зелёный» отчёт.
  const key = JSON.stringify([
    CACHE_VERSION,
    plugin?.owner,
    plugin?.name,
    plugin?.version,
    repo?.owner,
    repo?.repo,
    withSource,
    String(plugin?.capabilities ?? ''),
    String(plugin?.capabilityRedLines ?? ''),
  ])
  const cached = cache.get(key)
  if (cached && Date.now() - cached.at < CACHE_TTL) return cached.value

  const findings = []
  const facts = []
  const limitations = []

  if (plugin?.name) facts.push(`Плагин: ${plugin.name}${plugin.owner ? ` от ${plugin.owner}` : ''}`)
  if (plugin?.version) facts.push(`Версия в реестре: ${plugin.version}`)
  facts.push(`Звёзд: ${plugin?.stars ?? '—'}, скачиваний: ${plugin?.downloads ?? '—'}`)

  analyzeCapabilities(plugin, findings, facts)
  analyzeRedLines(plugin, findings)

  let source = { files: [], reachable: false, checkable: false }
  if (repo) {
    facts.push(`Репозиторий: ${repo.owner}/${repo.repo}`)
    if (withSource) source = await analyzeSource(repo, findings, facts, limitations)
  } else {
    limitations.push('Не удалось определить GitHub-репозиторий плагина — исходники не проверялись.')
  }

  // Уровень опирается на находки, а не на отсутствие данных: без проверенных
  // исходников «зелёный» уровень не выдаём.
  const maxSeverity = findings.length ? severityOf(findings) : 'low'
  let level
  if (maxSeverity === 'dangerous') level = 'dangerous'
  else if (maxSeverity === 'attention') level = 'attention'
  else level = source.checkable ? 'low' : 'unknown'

  limitations.push('Проверены только метаданные реестра и несколько файлов с GitHub; это не полный аудит.')
  limitations.push(
    'Выводы касаются только найденных признаков. Отсутствие находок не гарантирует безопасность: код может подгружать сторонние пакеты и выполняться в другом окружении.',
  )
  if (!withSource) {
    limitations.push('Исходники не запрашивались: проверены только заявленные возможности и красные линии из реестра.')
  } else if (repo && source.reachable && !source.checkable) {
    limitations.push('Манифест получен, но ни один файл кода не найден — код плагина не проверялся.')
  }
  if (source.files.length) {
    limitations.push(`Проверенные файлы: ${source.files.map((file) => file.path).join(', ')}.`)
  }

  const value = {
    level,
    ...LEVELS[level],
    findings,
    facts,
    limitations,
    repo: repo ? `${repo.owner}/${repo.repo}` : null,
    files: source.files,
    checkedAt: new Date().toISOString(),
  }
  cache.set(key, { at: Date.now(), value })
  return value
}

/** Сброс кэша анализа (для кнопки «Проверить заново»). */
export function clearSecurityCache() {
  cache.clear()
}
