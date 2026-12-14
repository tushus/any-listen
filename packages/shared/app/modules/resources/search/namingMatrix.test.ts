// 命名变体全链路回归：文件名/标签 → 拆分 → 请求关键词 → 匹配 → 命中的音源。
// 对照表见 /home/team/shared/docs/naming-matrix.md。
// 模拟音源见 musicMockSource.ts（真实音源的两条硬约束：关键词按词命中歌名、歌手整串硬过滤）。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createMockSource, findWithMockSource, type Track } from './musicMockSource.ts'
import { buildMusicSearchCandidates } from '../splitMusicName.ts'
import type { MusicSearchQuery } from './musicMatch.ts'

// 模拟音源库：只放"本来就有"的歌
const library: Track[] = [
  { name: '晴天', singer: '周杰伦', interval: '4:29', album: '叶惠美' },
  { name: '晴天 (Live)', singer: '周杰伦', interval: '4:40', album: '2013 世界巡回演唱会' },
  { name: '手写的从前', singer: '周杰伦、杨瑞代', interval: '4:04', album: '哎呦，不错哦' },
  { name: 'All The Small Things', singer: 'Blink-182', interval: '2:48', album: 'Enema of the State' },
  { name: 'Soft Sun, Open Heart', singer: 'dandistay', interval: '3:42' },
]

interface MatrixCase {
  /** 表格里的变体名 */
  variant: string
  /** 文件名（含扩展名） */
  fileName: string
  /** 内嵌标签；缺省表示无标签（name 退化成文件名去扩展名） */
  tag?: { name?: string; singer?: string }
  /** 期望命中；null 表示"认不出" */
  expect: { name: string; singer: string } | null
  /** 认不出的归类：音源库本来就没有 / 文件名本身没有信息 */
  miss?: 'library' | 'no-info'
}

const fileNameBase = (fileName: string) => {
  const base = fileName.split(/[/\\]/).at(-1) ?? ''
  const dot = base.lastIndexOf('.')
  return (dot <= 0 ? base : base.substring(0, dot)).replace(/\s+/g, ' ').trim()
}

const resolve = (item: MatrixCase) => {
  const name = item.tag?.name ?? fileNameBase(item.fileName)
  const singer = item.tag?.singer ?? ''
  const calls: MusicSearchQuery[] = []
  const search = createMockSource(library, calls)
  const attempts = [{ name, singer }, ...buildMusicSearchCandidates({ name, singer, rawName: item.fileName })]
  for (const attempt of attempts) {
    const hit = findWithMockSource(search, attempt)
    if (hit) return { hit, calls, attempt }
  }
  return { hit: null, calls, attempt: null }
}

const cases: MatrixCase[] = [
  // —— 基本顺序 ——
  { variant: '`歌手 - 歌名`', fileName: '周杰伦 - 晴天.mp3', expect: { name: '晴天', singer: '周杰伦' } },
  { variant: '`歌名 - 歌手`', fileName: '晴天 - 周杰伦.mp3', expect: { name: '晴天', singer: '周杰伦' } },
  { variant: '`01. 歌手 - 歌名`', fileName: '01. 周杰伦 - 晴天.mp3', expect: { name: '晴天', singer: '周杰伦' } },
  { variant: '`01 - 歌手 - 歌名`', fileName: '01 - 周杰伦 - 晴天.mp3', expect: { name: '晴天', singer: '周杰伦' } },
  {
    variant: '`歌手 feat. X - 歌名`',
    fileName: '周杰伦 feat. 杨瑞代 - 手写的从前.mp3',
    expect: { name: '手写的从前', singer: '周杰伦、杨瑞代' },
  },
  // —— 歌名后缀 ——
  { variant: '`歌名 (Live)`', fileName: '晴天 (Live).mp3', expect: { name: '晴天 (Live)', singer: '周杰伦' } },
  {
    variant: '`歌手 - 歌名 (Live)`',
    fileName: '周杰伦 - 晴天 (Live).mp3',
    expect: { name: '晴天 (Live)', singer: '周杰伦' },
  },
  // —— 分隔符全集 ——
  { variant: '全角 `－`', fileName: '周杰伦－晴天.mp3', expect: { name: '晴天', singer: '周杰伦' } },
  { variant: '破折号 `—`（带空格）', fileName: '周杰伦 — 晴天.mp3', expect: { name: '晴天', singer: '周杰伦' } },
  { variant: '破折号 `—`（无空格）', fileName: '周杰伦—晴天.mp3', expect: { name: '晴天', singer: '周杰伦' } },
  { variant: '间隔号 `·`', fileName: '周杰伦·晴天.mp3', expect: { name: '晴天', singer: '周杰伦' } },
  { variant: '下划线 `_`', fileName: '周杰伦_晴天.mp3', expect: { name: '晴天', singer: '周杰伦' } },
  // —— 多歌手 ——
  {
    variant: '逗号 `,` 多歌手',
    fileName: '周杰伦, 杨瑞代 - 手写的从前.mp3',
    expect: { name: '手写的从前', singer: '周杰伦、杨瑞代' },
  },
  {
    variant: '顿号 `、` 多歌手',
    fileName: '周杰伦、杨瑞代 - 手写的从前.mp3',
    expect: { name: '手写的从前', singer: '周杰伦、杨瑞代' },
  },
  {
    variant: '乘号 `×` 多歌手',
    fileName: '周杰伦×杨瑞代 - 手写的从前.mp3',
    expect: { name: '手写的从前', singer: '周杰伦、杨瑞代' },
  },
  {
    variant: '`&` 多歌手',
    fileName: '周杰伦 & 杨瑞代 - 手写的从前.mp3',
    expect: { name: '手写的从前', singer: '周杰伦、杨瑞代' },
  },
  // —— 大小写 / 引号 / 方括号 ——
  {
    variant: '全大写',
    fileName: 'BLINK-182 - ALL THE SMALL THINGS.mp3',
    expect: { name: 'All The Small Things', singer: 'Blink-182' },
  },
  {
    variant: '歌名带引号',
    fileName: 'Blink-182 - "All The Small Things".mp3',
    expect: { name: 'All The Small Things', singer: 'Blink-182' },
  },
  {
    variant: '歌手带方括号',
    fileName: '[Blink-182] - All The Small Things.mp3',
    expect: { name: 'All The Small Things', singer: 'Blink-182' },
  },
  // —— 歌名自带横杠 ——
  {
    variant: '歌名自带横杠 `Blink-182`',
    fileName: 'Blink-182 - All The Small Things.mp3',
    expect: { name: 'All The Small Things', singer: 'Blink-182' },
  },
  {
    variant: '歌名自带横杠（紧凑写法）',
    fileName: 'Blink-182-All The Small Things.mp3',
    expect: { name: 'All The Small Things', singer: 'Blink-182' },
  },
  // —— 标签参与 ——
  {
    variant: '标签齐全时不拆歌名',
    fileName: '01. 周杰伦 - 晴天.mp3',
    tag: { name: '晴天', singer: '周杰伦' },
    expect: { name: '晴天', singer: '周杰伦' },
  },
  {
    variant: '只有歌手标签（无歌名标签）',
    fileName: '周杰伦 - 晴天.mp3',
    tag: { singer: '周杰伦' },
    expect: { name: '晴天', singer: '周杰伦' },
  },
  {
    variant: '歌名自带横杠 + 标签齐全',
    fileName: 'Blink-182 - All The Small Things.mp3',
    tag: { name: 'All The Small Things', singer: 'Blink-182' },
    expect: { name: 'All The Small Things', singer: 'Blink-182' },
  },
  // —— 本来就认不出来的（不算缺陷） ——
  { variant: '纯编号 `01.mp3`', fileName: '01.mp3', expect: null, miss: 'no-info' },
  { variant: '音源库里没有这首歌', fileName: '周杰伦 - 七里香.mp3', expect: null, miss: 'library' },
]

for (const item of cases) {
  test(`${item.variant} → ${item.expect ? `${item.expect.name} / ${item.expect.singer}` : '认不出'}`, () => {
    const { hit, calls, attempt } = resolve(item)
    const detail = `文件名=${item.fileName} 标签=${JSON.stringify(item.tag ?? null)} 请求过=${JSON.stringify(calls)}`
    if (!item.expect) {
      assert.equal(hit, null, `本该认不出，却认成了 ${JSON.stringify(hit)}；${detail}`)
      return
    }
    assert.ok(hit, `认不出；${detail}`)
    assert.equal(hit!.name, item.expect.name, detail)
    assert.equal(hit!.singer, item.expect.singer, detail)
    assert.ok(attempt, detail)
  })
}

// 拆分结果本身也要对：命中可能靠互换兜底，但"第一候选"必须已经正确，否则每次都要先错一轮
test('拆分：`01. 周杰伦 - 晴天` 的第一候选就是 晴天 / 周杰伦（编号不带进歌手）', () => {
  const candidates = buildMusicSearchCandidates({ name: '01. 周杰伦 - 晴天', singer: '', rawName: '01. 周杰伦 - 晴天.mp3' })
  assert.deepEqual(candidates[0], { name: '晴天', singer: '周杰伦' })
})

test('拆分：`Blink-182 - All The Small Things` 不把 Blink-182 劈开', () => {
  const candidates = buildMusicSearchCandidates({
    name: 'Blink-182 - All The Small Things',
    singer: '',
    rawName: 'Blink-182 - All The Small Things.mp3',
  })
  assert.deepEqual(candidates[0], { name: 'All The Small Things', singer: 'Blink-182' })
})

test('拆分：已有歌手标签时，只保留与标签歌手一致的那一侧', () => {
  const candidates = buildMusicSearchCandidates({ name: '周杰伦 - 晴天', singer: '周杰伦', rawName: '周杰伦 - 晴天.mp3' })
  assert.deepEqual(candidates, [{ name: '晴天', singer: '周杰伦' }])
})

test('拆分：纯编号文件名不产生任何候选（不拿编号去搜）', () => {
  assert.deepEqual(buildMusicSearchCandidates({ name: '01', singer: '', rawName: '01.mp3' }), [])
})
