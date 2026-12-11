import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  buildFindMusicQueries,
  pickMusicMatch,
  splitSingerNames,
  stripNameSuffix,
  type MatchableMusic,
  type MusicSearchQuery,
} from './musicMatch.ts'
import { buildMusicSearchCandidates } from '../splitMusicName.ts'

interface Track {
  name: string
  singer: string
  interval?: string
  album?: string
}

// 模拟音源：name 作为关键词做歌名匹配；artist 是硬过滤，必须与它自己的某一位歌手整串相等
// （真实音源对多歌手串 `A, B` 就是按整串过滤，只给 `A` 才搜得到）
const createMockSource = (library: Track[], calls: MusicSearchQuery[] = []) => {
  const search = ({ name, singer }: MusicSearchQuery): MatchableMusic[] => {
    calls.push({ name, singer })
    const kw = name.trim().toLowerCase()
    if (!kw) return []
    return library
      .filter((track) => {
        const title = track.name.toLowerCase()
        // 关键词里每个词都得出现在歌名里，多出来的词（feat. 段、逗号后的部分）会让搜索落空
        if (!kw.split(/\s+/).filter(Boolean).every((word) => title.includes(word))) return false
        if (!singer) return true
        const singers = track.singer
          .toLowerCase()
          .split(/\s*[,，、&＆/／×|]\s*|\s+(?:feat(?:uring)?|ft|vs)\.?\s+/)
          .map((s) => s.trim())
          .filter((s) => s)
        return singers.includes(singer.trim().toLowerCase())
      })
      .map((track) => ({
        name: track.name,
        singer: track.singer,
        interval: track.interval ?? null,
        meta: { albumName: track.album ?? '' },
      }))
  }
  return search
}

// 与 findMusic 里的循环一致：按候选关键词逐个请求，第一个命中的结果胜出
const findWithMockSource = (
  search: ReturnType<typeof createMockSource>,
  query: { name: string; singer: string; albumName?: string; interval?: string | null }
) => {
  for (const candidate of buildFindMusicQueries(query)) {
    const list = search(candidate)
    if (!list.length) continue
    const hit = pickMusicMatch({ ...candidate, albumName: query.albumName, interval: query.interval }, list)
    if (hit) return hit
  }
  return null
}

const softSunTrack: Track = { name: 'Soft Sun, Open Heart', singer: 'dandistay', interval: '3:42' }

test('复现：文件名 `Soft Sun, Open Heart - dandistay` 的原始请求关键词搜不到（改之前的行为）', () => {
  const calls: MusicSearchQuery[] = []
  const search = createMockSource([softSunTrack], calls)
  // 文件名按 `-` 拆出的两个候选里，中文习惯那条被优先使用：
  // name="dandistay"、singer="Soft Sun, Open Heart"
  // 改之前 findMusic 只发这一条请求，拿不到结果就直接返回 null → 提示找不到歌曲
  assert.deepEqual(search({ name: 'dandistay', singer: 'Soft Sun, Open Heart' }), [])
  // 歌名/歌手互换后才有结果，说明卡在请求关键词这一侧
  assert.equal(search({ name: 'Soft Sun, Open Heart', singer: 'dandistay' }).length, 1)
})

test('文件名 `Soft Sun, Open Heart - dandistay` 能被认出来（拆分候选 → 请求 → 匹配）', () => {
  const calls: MusicSearchQuery[] = []
  const search = createMockSource([softSunTrack], calls)
  const candidates = buildMusicSearchCandidates({
    name: 'Soft Sun, Open Heart - dandistay',
    singer: '',
    rawName: 'Soft Sun, Open Heart - dandistay.mp3',
  })
  assert.ok(candidates.length > 0)
  const hits = candidates.map((candidate) => findWithMockSource(search, candidate)).filter((hit) => hit != null)
  assert.equal(hits.length > 0, true, `没有任何候选能认出来，请求过：${JSON.stringify(calls)}`)
  assert.equal((hits[0] as MatchableMusic).name, 'Soft Sun, Open Heart')
  assert.equal((hits[0] as MatchableMusic).singer, 'dandistay')
})

test('多歌手串：完整歌手串请求不到，只用第一个歌手就能命中', () => {
  const calls: MusicSearchQuery[] = []
  const search = createMockSource([softSunTrack], calls)
  const hit = findWithMockSource(search, { name: 'Soft Sun, Open Heart', singer: 'dandistay, Lila Chen' })
  assert.equal(hit?.singer, 'dandistay')
  // 先试完整串，再试第一个歌手
  assert.deepEqual(calls[0], { name: 'Soft Sun, Open Heart', singer: 'dandistay, Lila Chen' })
  assert.deepEqual(calls[1], { name: 'Soft Sun, Open Heart', singer: 'dandistay' })
})

test('歌名带括号 / feat 段时，去掉后再请求', () => {
  const calls: MusicSearchQuery[] = []
  const search = createMockSource([softSunTrack], calls)
  const hit = findWithMockSource(search, { name: 'Soft Sun, Open Heart (feat. Lila Chen)', singer: 'dandistay' })
  assert.equal(hit?.name, 'Soft Sun, Open Heart')
  assert.ok(calls.some((call) => call.name === 'Soft Sun, Open Heart'))
})

test('多歌手串拆成单个歌手：逗号、&、feat.、×、/、顿号都算分隔符', () => {
  for (const singer of [
    'dandistay, Lila Chen',
    'dandistay & Lila Chen',
    'dandistay feat. Lila Chen',
    'dandistay ft. Lila Chen',
    'dandistay × Lila Chen',
    'dandistay / Lila Chen',
    'dandistay、Lila Chen',
    'dandistay，Lila Chen',
    'dandistay; Lila Chen',
  ]) {
    assert.deepEqual(splitSingerNames(singer), ['dandistay', 'Lila Chen'], singer)
    // 音源返回的歌手串与文件的写法不同，也要能对上
    const hit = pickMusicMatch({ name: 'Soft Sun, Open Heart', singer }, [
      { name: 'Soft Sun, Open Heart', singer: 'Lila Chen & dandistay', interval: '3:42', meta: { albumName: '' } },
    ])
    assert.ok(hit, singer)
  }
})

test('匹配判定：任一歌手命中即可，歌手顺序不同也能对上', () => {
  // 音源把 feat. 歌手排在前面，文件里是 `dandistay, Lila Chen`
  // 改之前：两边都先把分隔符删掉再比，`dandistaylilachen` 与 `lilachendandistay` 互不包含 → 认不出来
  const hit = pickMusicMatch({ name: 'Soft Sun, Open Heart', singer: 'dandistay, Lila Chen' }, [
    { name: 'Soft Sun, Open Heart', singer: 'Lila Chen & dandistay', interval: '3:42', meta: { albumName: '' } },
  ])
  assert.equal(hit?.singer, 'Lila Chen & dandistay')
})

test('歌名完全不同时不误判', () => {
  const hit = pickMusicMatch({ name: 'Soft Sun, Open Heart', singer: 'dandistay' }, [
    { name: '完全不同的歌', singer: 'dandistay', interval: '3:42', meta: { albumName: 'X' } },
  ])
  assert.equal(hit, null)
})

test('去掉括号与 feat 段', () => {
  assert.equal(stripNameSuffix('Soft Sun, Open Heart (feat. Lila Chen)'), 'Soft Sun, Open Heart')
  assert.equal(stripNameSuffix('Soft Sun, Open Heart（Live版）'), 'Soft Sun, Open Heart')
  assert.equal(stripNameSuffix('Soft Sun, Open Heart feat. Lila Chen'), 'Soft Sun, Open Heart')
  assert.equal(stripNameSuffix('Soft Sun, Open Heart'), 'Soft Sun, Open Heart')
})

test('请求关键词顺序：完整串 → 第一个歌手 → 去括号 feat → 互换', () => {
  assert.deepEqual(buildFindMusicQueries({ name: 'Soft Sun, Open Heart (feat. Lila Chen)', singer: 'dandistay, Lila Chen' }), [
    { name: 'Soft Sun, Open Heart (feat. Lila Chen)', singer: 'dandistay, Lila Chen' },
    { name: 'Soft Sun, Open Heart (feat. Lila Chen)', singer: 'dandistay' },
    { name: 'Soft Sun, Open Heart', singer: 'dandistay, Lila Chen' },
    { name: 'Soft Sun, Open Heart', singer: 'dandistay' },
    { name: 'dandistay, Lila Chen', singer: 'Soft Sun, Open Heart (feat. Lila Chen)' },
  ])
  // 单歌手、无括号时只有一条请求，不额外打音源
  assert.deepEqual(buildFindMusicQueries({ name: 'Soft Sun, Open Heart', singer: 'dandistay' }), [
    { name: 'Soft Sun, Open Heart', singer: 'dandistay' },
    { name: 'dandistay', singer: 'Soft Sun, Open Heart' },
  ])
})
