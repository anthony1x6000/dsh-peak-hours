import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const read = (path) => readFileSync(join(root, path), 'utf8')

describe('bundle manifest', () => {
  const pkg = JSON.parse(read('package.json'))

  it('declares the host, client, locale, icon, and bundle entries', () => {
    assert.equal(pkg.name, 'dsh-peak-hours')
    assert.equal(pkg.type, 'module')
    assert.equal(pkg.exports['.'], './index.js')
    assert.equal(pkg.exports['./client'], './client/client.js')
    assert.equal(pkg.exports['./package.json'], './package.json')
    assert.equal(pkg.exports['./locale/*.json'], './locale/*.json')
    assert.equal(pkg.exports['./icon'], './icon.svg')
    assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
    assert.equal(pkg.dsh.client.platform, 'web')
    assert.equal(pkg.dsh.client.immediately, true)
    assert.deepEqual(pkg.dsh.client.inject, [
      '@deepseek-ai/dsh-client-locale',
      '@deepseek-ai/dsh-client-ui-plugin-manager',
      '@deepseek-ai/dsh-client-ui-sidebar',
    ])
    assert.equal(pkg.dependencies['@deepseek-ai/schemastery'], '~3.18.5')
  })

  it('ships every file its exports and manifest point at', () => {
    for (const path of [
      'index.js',
      'client/client.js',
      'cordis.patch.yml',
      'locale/en.json',
      'locale/zh.json',
      'icon.svg',
      'docs/DETAIL.md',
      'README.md',
      'LICENSE',
    ]) {
      assert.equal(existsSync(join(root, path)), true, path)
    }
  })

  it('declares the bundle row that the client config key targets', () => {
    const patch = read('cordis.patch.yml')
    assert.match(patch, /id:\s*peak-hours/)
    assert.match(patch, /name:\s*'dsh-peak-hours'/)
    assert.match(patch, /enabled:\s*true/)
    assert.match(patch, /rules:\s*\[\]/)
  })

  it('carries localized plugin metadata and a valid original icon', () => {
    for (const locale of ['en', 'zh']) {
      const metadata = JSON.parse(read(`locale/${locale}.json`))
      assert.equal(typeof metadata.meta.title, 'string')
      assert.equal(typeof metadata.meta.description, 'string')
      assert.equal(metadata.meta.detail, 'docs/DETAIL.md')
      assert.ok(metadata.meta.title.length > 0)
    }
    const icon = read('icon.svg')
    assert.match(icon, /^<svg\b/)
    assert.match(icon, /<\/svg>\s*$/)
    assert.doesNotMatch(icon, /<script/i)
    assert.doesNotMatch(icon, /href=/i)
  })

  it('documents the behavior and its UTC, off-peak, and recovery constraints', () => {
    const detail = read('docs/DETAIL.md')
    assert.match(detail, /UTC/)
    assert.match(detail, /\[peakStart, peakEnd\)/)
    assert.match(detail, /provider \+ model/)
    assert.match(detail, /off-peak/i)
    assert.match(detail, /startup/i)
    assert.match(detail, /one-shot/i)
    assert.match(detail, /Limitations/i)
  })
})
