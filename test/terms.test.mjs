// Тесты защиты технических терминов при переводе (lib/terms.mjs).
//
// Модуль чистый: без сети, без файловой системы и без Node API, поэтому все
// проверки здесь — на строках. Отдельный тест читает исходник модуля и
// убеждается, что в нём нет импортов из node: (модуль работает и в браузере).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { maskTerms, unmaskTerms, analyzeText, hasProtectable } from '../lib/terms.mjs'

// Строки для проверки полного цикла «маскировка → размаскировка».
const ROUNDTRIP = [
  'Простой плагин для GitHub',
  'Запусти `node --test` и проверь C:\\Users\\dev\\app.json',
  'Смотри [документацию](https://example.com/docs), там всё есть.',
  'Открой ```bash\nnpm install @scope/name@1.2.3\n``` и подожди',
  'Задай $HOME и %APPDATA%, потом {name} и {{title}}',
  'Версия v1.2.3, модель gpt-4o и deepseek-v4.1-flash',
  'Почта dev@example.com, UUID 123e4567-e89b-12d3-a456-426614174000',
  'Установка:\ndsh plugin install dsh-market-ru --verbose=2',
  'Текст без техники вообще не меняется.',
  'Смесь: XQZ уже занят, поэтому GitHub станет токеном с другим префиксом.',
]

// Текст «только код» — для проверок analyzeText/hasProtectable.
const CODE_ONLY = '```js\nconst name = "@scope/pkg"\n```'

test('roundtrip: размаскировка возвращает исходную строку', () => {
  for (const text of ROUNDTRIP) {
    const result = maskTerms(text)
    assert.equal(unmaskTerms(result.masked, result.tokens, result.prefix), text, text)
  }
})

test('roundtrip: многострочный код в фенсе — один защищённый фрагмент', () => {
  const text = 'Пример:\n```js\nconst a = 1\nconst b = 2\n```\nГотово.'
  const result = maskTerms(text)
  assert.equal(result.tokens.length, 1)
  assert.match(result.tokens[0], /^```js\nconst a = 1\nconst b = 2\n```$/)
  assert.equal(unmaskTerms(result.masked, result.tokens, result.prefix), text)
})

test('код: фенс и inline code не переводятся', () => {
  const text = 'Текст `inline code` и ```js\nconst a = 1\n``` конец'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['`inline code`', '```js\nconst a = 1\n```'])
  assert.doesNotMatch(result.masked, /inline code|const a/)
  assert.equal(unmaskTerms(result.masked, result.tokens, result.prefix), text)
})

test('URL: запятая и точка не попадают в токен', () => {
  const text = 'Смотри https://example.com/docs, потом и ещё.'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['https://example.com/docs'])
  assert.equal(result.masked, 'Смотри XQZ0XQZ, потом и ещё.')
})

test('URL: markdown-ссылка — прячем адрес, подпись остаётся', () => {
  const text = 'Открой [документацию](https://example.com/docs) и читай'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['https://example.com/docs'])
  assert.equal(result.masked, 'Открой [документацию](XQZ0XQZ) и читай')
})

test('URL: закрывающая скобка балансируется, хвостовая пунктуация срезается', () => {
  const text = 'См. (https://example.com/a_(b)), и точку https://example.com/x.)'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['https://example.com/a_(b)', 'https://example.com/x'])
  assert.equal(result.masked, 'См. (XQZ0XQZ), и точку XQZ1XQZ.)')
})

test('пути: Windows, диск и POSIX', () => {
  const text = 'Файлы C:\\Program Files\\nodejs\\node.exe, D:/dev/app/main.mjs и /usr/local/bin/node'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, [
    'C:\\Program Files\\nodejs\\node.exe',
    'D:/dev/app/main.mjs',
    '/usr/local/bin/node',
  ])
})

test('пути: относительные и домашний каталог', () => {
  const text = 'Копируй в ./dist, ../backup и ~/.dsh/config.yml!'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['./dist', '../backup', '~/.dsh/config.yml'])
  assert.match(result.masked, /!$/)
})

test('имена файлов с расширением и glob-маски', () => {
  const text = 'Файлы plugin.mjs, *.json и README.md лежат рядом'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['plugin.mjs', '*.json', 'README.md'])
})

test('переменные окружения и плейсхолдеры', () => {
  const text = 'Задай $HOME, ${APPDATA}, %PATH%, {name} и {{title}}'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['$HOME', '${APPDATA}', '%PATH%', '{name}', '{{title}}'])
  assert.equal(unmaskTerms(result.masked, result.tokens, result.prefix), text)
})

test('команды: строка с $/dsh защищается целиком', () => {
  const text = 'Установка:\ndsh plugin install dsh-market-ru --verbose\nГотово.'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['dsh plugin install dsh-market-ru --verbose'])
  assert.equal(result.masked, 'Установка:\nXQZ0XQZ\nГотово.')

  const shell = maskTerms('$ npm install dsh-market-ru')
  assert.deepEqual(shell.tokens, ['$ npm install dsh-market-ru'])
})

test('флаги: --flag и --flag=value', () => {
  const text = 'Запусти с флагом --verbose и --out=./dist'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['--verbose', '--out=./dist'])
})

test('пакеты: @scope/name, name@1.2.3, дефисные и owner/repo', () => {
  const text = 'Ставь @scope/name, lodash@4.17.21, dsh-market-ru и смотри owner/repo'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['@scope/name', 'lodash@4.17.21', 'dsh-market-ru', 'owner/repo'])
})

test('версии и модели', () => {
  const text = 'Версия v1.2.3 и 3.0.0, модели gpt-4o, claude-3.5-sonnet, deepseek-v4.1-flash, Llama-3.1-70B'
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, [
    'v1.2.3',
    '3.0.0',
    'gpt-4o',
    'claude-3.5-sonnet',
    'deepseek-v4.1-flash',
    'Llama-3.1-70B',
  ])
})

test('email, хэши и UUID', () => {
  const hex40 = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b'
  const hex64 = hex40 + '2b0b822cd15d6c15b0f00a08'
  const text = `Почта dev@example.com, сравнение sha256:${hex64}, коммит ${hex40}, uuid 123e4567-e89b-12d3-a456-426614174000`
  const result = maskTerms(text)
  assert.deepEqual(result.tokens, ['dev@example.com', 'sha256:' + hex64, hex40, '123e4567-e89b-12d3-a456-426614174000'])
})

test('аббревиатуры из белого списка, но не любые слова капсом', () => {
  const result = maskTerms('DSH, MCP, LLM, API, SSE и README')
  assert.deepEqual(result.tokens, ['DSH', 'MCP', 'LLM', 'API', 'SSE', 'README'])

  const prose = 'ALL USED HERE AND NOT MASKED'
  const untouched = maskTerms(prose)
  assert.deepEqual(untouched.tokens, [])
  assert.equal(untouched.masked, prose)
})

test('проза: строка не маскируется целиком и не ломается', () => {
  const prose = 'This is a simple plugin for the market.'
  const result = maskTerms(prose)
  assert.deepEqual(result.tokens, [])
  assert.equal(result.masked, prose)

  const mixed = 'Простой плагин для GitHub'
  const partial = maskTerms(mixed)
  assert.deepEqual(partial.tokens, ['GitHub'])
  assert.equal(partial.masked, 'Простой плагин для XQZ0XQZ')
})

test('проза: Windows, macOS и число версии', () => {
  const result = maskTerms('работает в Windows 11 и macOS')
  assert.deepEqual(result.tokens, ['Windows', '11', 'macOS'])
  assert.equal(result.masked, 'работает в XQZ0XQZ XQZ1XQZ и XQZ2XQZ')
})

test('extra: пользовательский словарь имеет приоритет', () => {
  const result = maskTerms('Плагин Маркет и GitHub', { extra: ['Маркет'] })
  assert.deepEqual(result.tokens, ['Маркет', 'GitHub'])

  const only = maskTerms('Только Маркет тут', { extra: ['Маркет'] })
  assert.deepEqual(only.tokens, ['Маркет'])
  assert.equal(unmaskTerms(only.masked, only.tokens, only.prefix), 'Только Маркет тут')
})

test('extra: термины ищутся буквально, спецсимволы не ломают регулярку', () => {
  const text = 'Файл a+b.txt и (тест) внутри'
  const result = maskTerms(text, { extra: ['a+b.txt', '(тест)'] })
  assert.deepEqual(result.tokens, ['a+b.txt', '(тест)'])
})

test('токены нумерованы и уникальны', () => {
  const result = maskTerms('GitHub, npm и C:\\dev\\app.json')
  assert.equal(result.tokens.length, 3)
  result.tokens.forEach((token, index) => {
    assert.ok(result.masked.includes(`${result.prefix}${index}${result.prefix}`), String(index))
    assert.equal(typeof token, 'string')
    assert.ok(token.length > 0)
  })
})

test('коллизия префикса: подбирается свободный', () => {
  const result = maskTerms('XQZ уже есть, но GitHub тоже')
  assert.equal(result.prefix, 'XQ0Z')
  assert.equal(result.masked, 'XQZ уже есть, но XQ0Z0XQ0Z тоже')

  const deeper = maskTerms('XQZ XQ0Z XQ1Z GitHub')
  assert.equal(deeper.prefix, 'XQ2Z')
  assert.equal(unmaskTerms(deeper.masked, deeper.tokens, deeper.prefix), 'XQZ XQ0Z XQ1Z GitHub')
})

test('свой префикс options.prefix используется, если он свободен', () => {
  const result = maskTerms('GitHub', { prefix: 'ZZZ' })
  assert.equal(result.prefix, 'ZZZ')
  assert.equal(result.masked, 'ZZZ0ZZZ')
  assert.equal(unmaskTerms(result.masked, result.tokens, result.prefix), 'GitHub')
})

test('unmaskTerms: пустой список токенов и мусор', () => {
  assert.equal(unmaskTerms('без токенов', [], 'XQZ'), 'без токенов')
  assert.equal(unmaskTerms('', [], 'XQZ'), '')
  assert.equal(unmaskTerms('XQZ0XQZ', ['GitHub'], 'OTHER'), 'XQZ0XQZ')
})

test('analyzeText: пустая строка, проза, только код, смесь', () => {
  assert.deepEqual(analyzeText(''), { protectable: 0, ratio: 0 })
  assert.deepEqual(analyzeText('Просто проза без техники'), { protectable: 0, ratio: 0 })

  const code = analyzeText(CODE_ONLY)
  assert.equal(code.protectable, 1)
  assert.ok(code.ratio > 0.9 && code.ratio <= 1)

  const mixed = analyzeText('GitHub и просто текст')
  assert.equal(mixed.protectable, 1)
  assert.ok(mixed.ratio > 0 && mixed.ratio < 1)
  assert.equal(mixed.protectable, maskTerms('GitHub и просто текст').tokens.length)
})

test('analyzeText и hasProtectable терпят пустые значения', () => {
  assert.deepEqual(analyzeText(undefined), { protectable: 0, ratio: 0 })
  assert.deepEqual(analyzeText(null), { protectable: 0, ratio: 0 })
  assert.equal(hasProtectable(''), false)
  assert.equal(hasProtectable(null), false)
  assert.equal(hasProtectable(undefined), false)
})

test('hasProtectable: проза, код, смесь', () => {
  assert.equal(hasProtectable('Просто проза'), false)
  assert.equal(hasProtectable(CODE_ONLY), true)
  assert.equal(hasProtectable('Простой плагин для GitHub'), true)
})

test('текст без техники возвращается байт в байт', () => {
  const text = 'Плагин добавляет русский перевод карточек каталога и ничего больше.'
  const result = maskTerms(text)
  assert.equal(result.masked, text)
  assert.deepEqual(result.tokens, [])
  assert.equal(analyzeText(text).ratio, 0)
})

test('производительность: 5 КБ и roundtrip укладываются в бюджет', () => {
  const parts = []
  for (let index = 0; index < 60; index += 1) {
    parts.push(
      `Плагин ${index} для GitHub: путь C:\\dev\\app-${index}\\config.json, ` +
        `ссылка https://example.com/a/${index}?x=1, версия v1.${index}.0, флаг --flag-${index}=value.`,
    )
  }
  const text = parts.join('\n').slice(0, 5000)
  const started = Date.now()
  const result = maskTerms(text)
  const elapsed = Date.now() - started
  assert.ok(elapsed < 500, `слишком медленно: ${elapsed} мс`)
  assert.equal(unmaskTerms(result.masked, result.tokens, result.prefix), text)
})

test('модуль чистый: нет импортов из node: и require', async () => {
  const source = await readFile(new URL('../lib/terms.mjs', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /from\s+['"]node:/)
  assert.doesNotMatch(source, /require\s*\(/)
  assert.doesNotMatch(source, /\bprocess\./)
  assert.doesNotMatch(source, /\bBuffer\b/)
})
