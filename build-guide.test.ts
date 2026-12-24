import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseBuildPage } from './build-guide'

const item = (id: number) => `<img src="/images/lol/16.24.1/item/${id}.png" srcset="/images/lol/16.24.1/item/${id}.png 2x">`
const table = (caption: string, rows: number[][]) => `<table><caption>${caption}</caption><tbody>
  <tr><td>Pick rate</td></tr>
  ${rows.map((row) => `<tr><td>${row.map(item).join('')}</td></tr>`).join('')}
</tbody></table>`

test('uses the item table roles and preserves the core item order', () => {
  const html = table('Unrelated table', [[9999]]) + table('Items Table', [[1056, 2003]]) +
    table('Boots Table', [[3020]]) + table('Builds Table', [[3118, 4645, 3157], [3118, 4645, 3089], [1]])
  const build = parseBuildPage(html)
  assert.deepEqual(build.starter.map((entry) => entry.id), ['1056', '2003'])
  assert.deepEqual(build.boots.map((entry) => entry.id), ['3020'])
  assert.deepEqual(build.core.map((row) => row.map((entry) => entry.id)), [
    ['3118', '4645', '3157'], ['3118', '4645', '3089'],
  ])
  assert.deepEqual(parseBuildPage('Temporarily unavailable'), { starter: [], boots: [], core: [] })
})
