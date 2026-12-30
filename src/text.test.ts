import { readdir, readFile } from 'node:fs/promises'
import { assert, test } from 'orca/testing'
import { hear, langOf, say, t, table, useLang, type Key } from './text'

const keys = Object.keys(table) as Key[]
const slots = (text: string) => [...text.matchAll(/\{(\d)[^}]*\}/g)].map(match => match[1]).sort().join()

test('has every text in all three languages, with the same slots', () => {
  for (const key of keys) {
    const [en, ja] = table[key]
    assert.ok(en.trim() && ja.trim(), key)
    assert.ok(!/[\u3000-\u9fff\uff00-\uffef]/.test(en), `英文里有中文或全角符号：${en}`)
    assert.deepEqual([...new Set(slots(en).split(','))], [...new Set(slots(key).split(','))], key)
    assert.deepEqual([...new Set(slots(ja).split(','))], [...new Set(slots(key).split(','))], key)
  }
})

test('has no Chinese in the code that is missing from the table, and nothing unused in it', async () => {
  let all = ''
  for (const file of (await readdir(import.meta.dirname)).filter(name => /\.ts$/.test(name) && !/test\.ts$|fixtures|^text\.ts$|\.d\.ts$/.test(name))) {
    // 去掉注释，和带引号的正则。
    const code = (await readFile(`${import.meta.dirname}/${file}`, 'utf8')).replace(/\/\*[\s\S]*?\*\/|(^|[\s;{}()])\/\/.*$/gm, '$1').replace(/\/\[[^\]\n]*\]\/\w*/g, '')
    for (const [, , text] of code.matchAll(/(['"`])((?:\\.|(?!\1)[^\\\n])*)\1/g)) {
      assert.ok(!/\p{Script=Han}/u.test(text) || Object.hasOwn(table, text.replaceAll('\\n', '\n')), `${file} 里这句不在 text.ts 的表里：${text}`)
    }
    all += code
  }
  assert.deepEqual(keys.filter(key => !all.includes(`'${key.replaceAll('\n', '\\n')}'`) && !all.includes(` ${key}: `)), [])
})

test('picks a language, falls back to English, and counts in it', () => {
  assert.deepEqual(['zh', 'zh-CN', 'zh-Hant-TW', 'ja', 'ja-JP', 'en-GB', 'ko', 'de-DE', 'zhx', '', undefined].map(langOf), ['zh', 'zh', 'zh', 'ja', 'ja', 'en', 'en', 'en', 'en', 'en', 'en'])
  const counted = (n: number) => t('正在保存 {0} 个附件…', n)
  useLang('en')
  assert.deepEqual([counted(1), counted(2)], ['Saving 1 attachment…', 'Saving 2 attachments…'])
  useLang('ja')
  assert.equal(counted(2), '添付 2 件を保存中…')
  useLang('zh')
  assert.equal(counted(2), '正在保存 2 个附件…')
})

test('translates what the worker says, and leaves other messages alone', () => {
  useLang('en')
  assert.equal(hear(say('工作区在别的主机上，这里列不出它的文件。')), 'The workspace is on another host, so its files cannot be listed here.')
  assert.equal(hear(say('找不到 Bot「{0}」，请在左侧栏打开。', '小狐 {0}')), 'Bot “小狐 {0}” was not found. Open it from the left sidebar.', '名字原样放进去')
  for (const other of ['Unknown environment: nope', '["不认识的一句"]', '["', '']) assert.equal(hear(other), other)
  useLang('zh')
})
