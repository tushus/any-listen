/* eslint-disable @typescript-eslint/no-unnecessary-condition */
import { services } from '../../resources/shared'
import { buildFindMusicQueries, pickMusicMatch, type MatchableMusic } from './musicMatch'

export const musicSearch = async (
  extensionId: string,
  source: string,
  name: string,
  artist: string,
  page: number,
  limit?: number
): Promise<{
  list: AnyListen.Music.MusicInfoOnline[]
  total: number
  limit: number
  page: number
}> => {
  // console.log(extensionId, source, artist, page, limit)
  if (!name.trim().length) {
    return {
      list: [],
      total: 0,
      limit: limit ?? 10,
      page,
    }
  }
  return services.extensionSerive
    .resourceAction('musicSearch', {
      extensionId,
      source,
      name,
      artist,
      limit,
      page,
    })
    .then((result) => {
      // console.log(result)
      return {
        list: result.list ?? [],
        total: result.total,
        limit: result.limit ?? 10,
        page: result.page ?? 1,
      }
    })
}

export const findMusic = async ({
  extensionId,
  name,
  singer,
  albumName,
  interval,
  source: s,
}: {
  extensionId: string
  source: string
  name: string
  singer: string
  albumName: string
  interval: string | null
}): Promise<AnyListen.Music.MusicInfoOnline | null> => {
  // 按候选关键词逐个请求（完整歌手串 → 只用第一个歌手 → 去掉括号/feat 段 → 歌名歌手互换），
  // 第一个命中匹配判定的结果胜出；多歌手串在音源侧按整串过滤，只发一条请求往往搜不到
  for (const query of buildFindMusicQueries({ name, singer })) {
    const result = await musicSearch(extensionId, s, query.name, query.singer, 1, 20).catch((err) => {
      console.error(err)
      return null
    })
    if (!result?.list.length) continue
    const match = pickMusicMatch(
      { name: query.name, singer: query.singer, albumName, interval },
      result.list as unknown as MatchableMusic[]
    )
    if (match) return match as unknown as AnyListen.Music.MusicInfoOnline
  }
  return null
}
