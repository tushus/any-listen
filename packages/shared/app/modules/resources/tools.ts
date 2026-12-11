import { findMusic as findMusicByExt } from './search/music'
import { buildMusicSearchCandidates } from './splitMusicName'
import { buildExtSourceId, getExtSource } from './utils'

const findSourceMusic = async <T>(
  info: {
    name: string
    singer: string
    albumName: string
    interval: string | null
  },
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>,
  excludeList: string[] = []
): Promise<T> => {
  const source = getExtSource('musicSearch', excludeList)
  if (!source) throw new Error('Get url failed, no source')
  const music = await findMusicByExt({ extensionId: source.extensionId, source: source.id, ...info })
  if (music) {
    try {
      return await handler(music)
    } catch (e) {
      console.error(e)
    }
  }
  excludeList.push(buildExtSourceId(source.extensionId, source.id))
  return findSourceMusic(info, handler, excludeList)
}

const handleFindMusic = async <T>(
  musicInfo: {
    name: string
    singer: string
    albumName: string
    interval: string | null
    rawName?: string
    source?: string
  },
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>
) => {
  const excludeList: string[] = musicInfo.source ? [musicInfo.source] : []
  try {
    return await findSourceMusic<T>(
      {
        name: musicInfo.name,
        singer: musicInfo.singer,
        albumName: musicInfo.albumName,
        interval: musicInfo.interval,
      },
      handler,
      [...excludeList]
    )
  } catch {}
  // 拆分兜底：多段横杠不截断、全角分隔符同样拆、已有 singer 时不再猜、两种顺序都试（D1/D2/D3/D5）
  // 文件名兜底的条件也在这里修正（D4），并且会去重、跳过纯编号垃圾文件名（D16）
  for (const candidate of buildMusicSearchCandidates(musicInfo)) {
    try {
      return await findSourceMusic<T>(
        {
          name: candidate.name,
          singer: candidate.singer,
          albumName: musicInfo.albumName,
          interval: musicInfo.interval,
        },
        handler,
        [...excludeList]
      )
    } catch {}
  }

  throw new Error('source not found')
}

const findMusicByLocal = async <T>(
  musicInfo: AnyListen.Music.MusicInfoLocal,
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>
) => {
  return handleFindMusic(
    {
      name: musicInfo.name,
      singer: musicInfo.singer,
      albumName: musicInfo.meta.albumName,
      interval: musicInfo.interval,
      rawName: musicInfo.meta.filePath.split(/\/|\\/).at(-1),
    },
    handler
  )
}

const findMusicByOnline = async <T>(
  musicInfo: AnyListen.Music.MusicInfoOnline,
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>
) => {
  return handleFindMusic(
    {
      name: musicInfo.name,
      singer: musicInfo.singer,
      albumName: musicInfo.meta.albumName,
      interval: musicInfo.interval,
      rawName: musicInfo.meta.fileName,
      source: musicInfo.meta.source,
    },
    handler
  )
}

export const findMusic = async <T>(
  musicInfo: AnyListen.Music.MusicInfo,
  handler: (info: AnyListen.Music.MusicInfoOnline) => Promise<T>
) => {
  if (musicInfo.isLocal) {
    return findMusicByLocal(musicInfo, async (info) => {
      return handler(info)
    })
  }
  try {
    return await handler(musicInfo)
  } catch {}
  return findMusicByOnline(musicInfo, handler)
}
