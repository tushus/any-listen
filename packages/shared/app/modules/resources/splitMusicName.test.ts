import assert from 'node:assert/strict'
import { test } from 'node:test'

import { buildMusicSearchCandidates, splitMusicName } from './splitMusicName.ts'

// 样例全部来自 docs/defects.md 的清单

test('D1 多段横杠不截断：01 - 周杰伦 - 晴天', () => {
  const candidates = splitMusicName('01 - 周杰伦 - 晴天')
  assert.deepEqual(candidates[0], { name: '晴天', singer: '周杰伦' })
  // 改之前：name="01", singer="周杰伦"
  assert.ok(!candidates.some((item) => item.name === '01'))
})

test('D1 多段横杠不截断：01 - 周杰伦 - 晴天 - Live版 保留全部段', () => {
  const candidates = splitMusicName('01 - 周杰伦 - 晴天 - Live版')
  assert.deepEqual(candidates[0], { name: 'Live版', singer: '周杰伦、晴天' })
  assert.deepEqual(candidates[1], { name: '周杰伦、晴天', singer: 'Live版' })
})

test('D2 有 singer 时只保留歌手对得上的那一侧', () => {
  // 标签歌手能对上其中一侧时，就用那一侧（修的是"只有 artist 标签、没有 title 标签"的文件名兜底）
  assert.deepEqual(splitMusicName('Blink-182 - All The Small Things', 'Blink-182'), [
    { name: 'All The Small Things', singer: 'Blink-182' },
  ])
  // 两侧都对不上标签歌手时依旧不拆，避免把标题里的横杠当分隔符
  assert.deepEqual(splitMusicName('Love Me - Live', 'The Beatles'), [])
  // 改之前：name="Blink", singer="182"
})

test('D2 无 singer 时带空格的分隔符优先，不把名字劈开', () => {
  assert.deepEqual(splitMusicName('Blink-182 - All The Small Things')[0], {
    name: 'All The Small Things',
    singer: 'Blink-182',
  })
  assert.deepEqual(splitMusicName('AC-DC - Back In Black')[0], {
    name: 'Back In Black',
    singer: 'AC-DC',
  })
})

test('D3 两种顺序都试，中文习惯的 歌手 - 歌名 排在最前', () => {
  assert.deepEqual(splitMusicName('周杰伦 - 晴天'), [
    { name: '晴天', singer: '周杰伦' },
    { name: '周杰伦', singer: '晴天' },
  ])
})

test('D5 全角与其它分隔符同样拆分', () => {
  for (const rawName of ['周杰伦－晴天', '周杰伦 — 晴天', '周杰伦 – 晴天', '周杰伦·晴天', '周杰伦_晴天', '周杰伦-晴天']) {
    assert.deepEqual(splitMusicName(rawName)[0], { name: '晴天', singer: '周杰伦' }, rawName)
  }
})

test('D5 间隔号在正常名字里不被误拆：迈克尔·杰克逊 - 晴天', () => {
  assert.deepEqual(splitMusicName('迈克尔·杰克逊 - 晴天')[0], { name: '晴天', singer: '迈克尔·杰克逊' })
})

test('无分隔符 / 空串不产生候选', () => {
  assert.deepEqual(splitMusicName('晴天'), [])
  assert.deepEqual(splitMusicName(''), [])
  assert.deepEqual(splitMusicName('A - '), [])
})

test('D4 无标签文件的文件名兜底能触发（name 等于去扩展名的文件名）', () => {
  const candidates = buildMusicSearchCandidates({
    name: '01 - 周杰伦 - 晴天',
    singer: '',
    rawName: '01 - 周杰伦 - 晴天.mp3',
  })
  assert.deepEqual(candidates[0], { name: '晴天', singer: '周杰伦' })
})

test('D4 有标签时文件名不重复覆盖：纯编号文件名被跳过', () => {
  const candidates = buildMusicSearchCandidates({ name: '晴天', singer: '周杰伦', rawName: '01.mp3' })
  assert.deepEqual(candidates, [])
})

test('只有 title 标签时用文件名补出歌手', () => {
  const candidates = buildMusicSearchCandidates({ name: '晴天', singer: '', rawName: '周杰伦 - 晴天.mp3' })
  assert.deepEqual(candidates[0], { name: '晴天', singer: '周杰伦' })
})

test('无扩展名 / 结尾斜杠 / 路径里的文件名都能正确取基名', () => {
  assert.deepEqual(buildMusicSearchCandidates({ name: '', singer: '', rawName: '/music/周杰伦 - 晴天' })[0], {
    name: '晴天',
    singer: '周杰伦',
  })
  assert.deepEqual(buildMusicSearchCandidates({ name: '', singer: '', rawName: 'C:\\music\\周杰伦 - 晴天.mp3' })[0], {
    name: '晴天',
    singer: '周杰伦',
  })
})

test('候选去重且不含已经试过的原始组合', () => {
  const candidates = buildMusicSearchCandidates({ name: '周杰伦 - 晴天', singer: '', rawName: '周杰伦 - 晴天.mp3' })
  assert.deepEqual(candidates, [
    { name: '晴天', singer: '周杰伦' },
    { name: '周杰伦', singer: '晴天' },
  ])
})
