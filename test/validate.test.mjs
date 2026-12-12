// Тесты инфраструктуры: npm test-скрипт и синтаксическая валидность всех .mjs.
//
// Этот файл не запускает scripts/validate.mjs (он проверяет релизные артефакты
// и печатает отчёт) — вместо этого он проверяет то, что должно ломаться при
// регрессии: наличие test-скрипта и парсинг каждого модуля через node --check.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync, existsSync } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'

const run = promisify(execFile)
const node = process.execPath
const root = fileURLToPath(new URL('..', import.meta.url))
const packagePath = join(root, 'package.json')
const pkg = JSON.parse(readFileSync(packagePath, 'utf8'))

// Все .mjs-модули проекта: библиотека, скрипты и сами тесты.
function mjsFiles() {
  const files = []
  for (const dir of ['lib', 'scripts', 'test']) {
    const abs = join(root, dir)
    if (!existsSync(abs)) continue
    for (const name of readdirSync(abs)) {
      if (name.endsWith('.mjs')) files.push(join(abs, name))
    }
  }
  return files
}

test('package.json остаётся валидным и содержит обязательные поля', () => {
  assert.equal(typeof pkg.name, 'string')
  assert.ok(pkg.name.length > 0)
  assert.equal(typeof pkg.version, 'string')
  assert.equal(pkg.type, 'module')
})

test('npm test-скрипт существует и запускает node --test по папке test/', () => {
  assert.ok(pkg.scripts, 'в package.json должен быть объект scripts')
  assert.equal(pkg.scripts.test, 'node --test test/', 'test-скрипт должен запускать все тесты из test/')
  assert.match(pkg.scripts.test, /node\s+--test/)
})

test('папка test/ содержит все тестовые наборы', () => {
  const expected = [
    'settings.test.mjs',
    'search.test.mjs',
    'security.test.mjs',
    'changelog.test.mjs',
    'validate.test.mjs',
  ]
  for (const name of expected) {
    assert.ok(existsSync(join(root, 'test', name)), `не найден test/${name}`)
  }
})

test('все .mjs-файлы синтаксически валидны (node --check)', async () => {
  const files = mjsFiles()
  assert.ok(files.length >= 10, `слишком мало .mjs-файлов: ${files.join(', ')}`)

  const results = await Promise.all(
    files.map(async (file) => {
      try {
        const { stdout, stderr } = await run(node, ['--check', file], { cwd: root })
        return { file, ok: true, output: `${stdout}${stderr}` }
      } catch (error) {
        return { file, ok: false, output: `${error.stdout ?? ''}${error.stderr ?? ''}${error.message}` }
      }
    }),
  )

  const broken = results.filter((result) => !result.ok)
  assert.deepEqual(
    broken.map((result) => `${result.file}: ${result.output.trim()}`),
    [],
    'node --check нашёл синтаксические ошибки',
  )
})

test('каждый тестовый файл использует node:test и проверяется node --check', async () => {
  const testDir = join(root, 'test')
  const files = readdirSync(testDir).filter((name) => name.endsWith('.test.mjs'))
  assert.ok(files.length >= 5, `ожидалось минимум 5 тестовых файлов, найдено ${files.length}`)

  for (const name of files) {
    const source = readFileSync(join(testDir, name), 'utf8')
    assert.match(source, /from ['"]node:test['"]/, `${name} должен импортировать node:test`)
    // Каждый файл содержит хотя бы один тест.
    assert.match(source, /\btest\s*\(/, `${name} должен содержать вызовы test(...)`)
  }
})

test('Windows-путь к node из переменной окружения не требуется — тесты идут через process.execPath', async () => {
  // node --check самого раннера подтверждает, что запуск через process.execPath работает.
  const { stderr } = await run(node, ['--check', join(root, 'test', 'validate.test.mjs')], { cwd: root })
  assert.equal(stderr.trim(), '')
})
