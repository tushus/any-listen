// 测试用的模拟音源：不依赖真实音源接口，行为模仿真实音源的两条硬约束：
// 1. 关键词按词命中歌名（多出来的词，比如引号、feat. 段，会让搜索落空）
// 2. 歌手是硬过滤，必须与音源自己的某一位歌手整串相等（多歌手串按整串比）
import { buildFindMusicQueries, pickMusicMatch, type MatchableMusic, type MusicSearchQuery } from './musicMatch.ts'

export interface Track {
  name: string
  singer: string
  interval?: string
  album?: string
}

export const createMockSource = (library: Track[], calls: MusicSearchQuery[] = []) => {
  const search = ({ name, singer }: MusicSearchQuery): MatchableMusic[] => {
    calls.push({ name, singer })
    const kw = name.trim().toLowerCase()
    if (!kw) return []
    return library
      .filter((track) => {
        const title = track.name.toLowerCase()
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
export const findWithMockSource = (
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
