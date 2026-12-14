// 从 search/music.ts 抽出的纯逻辑：请求关键词生成 + 匹配判定。
// 不依赖 services，方便用模拟音源直接单测（见 musicMatch.test.ts）。

export interface MusicSearchQuery {
  name: string
  singer: string
}

export interface MusicMatchQuery extends MusicSearchQuery {
  albumName?: string
  interval?: string | null
}

export interface MatchableMusic {
  name?: string | null
  singer?: string
  interval?: string | null
  meta?: {
    albumName?: string
    [key: string]: unknown
  }
  [key: string]: unknown
}

// 多歌手分隔符：半/全角逗号、顿号、分号、斜杠、&、×、加号、竖线，以及 feat./ft./featuring/vs.
const SINGER_SPLIT_RXP = /[,，、;；/／|&＆×+]|\b(?:feat(?:uring)?|ft|vs)\.?/gi

/** 把多歌手串拆成单个歌手（逗号、&、feat.、×、/、顿号……） */
export const splitSingerNames = (singer?: string | null): string[] => {
  if (typeof singer != 'string') return []
  return singer
    .split(SINGER_SPLIT_RXP)
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
}

/** 比较用的归一化：去空白与标点、小写 */
export const filterStr = (str?: string | null) =>
  typeof str == 'string'
    ? str.replace(/\s|'|\.|,|，|&|"|、|\(|\)|（|）|`|~|-|<|>|\||\/|\]|\[|!|！/g, '')
    : String(str ?? '')

const normalizeToken = (str: string) => filterStr(str).toLowerCase()

/** 拆分并归一化后的单个歌手列表 */
export const splitSingerTokens = (singer?: string | null): string[] =>
  splitSingerNames(singer)
    .map(normalizeToken)
    .filter((s) => s.length > 0)

// 与原实现一致：多歌手排序后拼成稳定串，用于"整串相同"的判定
// 注意用不带 /g 的副本做 test：带 /g 的 test 会改 lastIndex，连续调用会漏判（匹配结果随调用顺序变化）
const HAS_SINGER_SEPARATOR_RXP = new RegExp(SINGER_SPLIT_RXP.source, 'i')
const sortSingle = (singer?: string | null) =>
  typeof singer == 'string' && HAS_SINGER_SEPARATOR_RXP.test(singer)
    ? splitSingerNames(singer)
        .sort((a, b) => a.localeCompare(b))
        .join('、')
    : singer || ''

// 括号段（中英文）与 feat./ft. 段，用于请求侧降级
const BRACKET_RXP = /[（(\[【][^）)\]】]*[）)\]】]/g
const FEAT_SUFFIX_RXP = /\s*\b(?:feat(?:uring)?|ft|vs)\.?\s+.*$/i

/** 去掉歌名里的括号段与 feat. 段，得到更宽松的请求关键词 */
export const stripNameSuffix = (name: string): string => {
  const value = (name ?? '')
    .replace(BRACKET_RXP, ' ')
    .replace(FEAT_SUFFIX_RXP, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return value
}

const queryKey = (query: MusicSearchQuery) => `${query.name}\u0000${query.singer}`

/**
 * 请求侧关键词候选（按尝试顺序）：
 * 1. 完整歌名 + 完整歌手串
 * 2. 完整歌名 + 只用第一个歌手（多歌手串在音源里往往只认第一个）
 * 3. 去掉括号 / feat 段的歌名 + 完整歌手串
 * 4. 去掉括号 / feat 段的歌名 + 只用第一个歌手
 * 5. 歌名/歌手互换（文件名拆反时兜底，原代码里的 TODO）
 */
export const buildFindMusicQueries = ({ name, singer }: { name: string; singer?: string | null }): MusicSearchQuery[] => {
  const baseName = (name ?? '').trim()
  if (!baseName) return []
  const fullSinger = typeof singer == 'string' ? singer.trim() : ''
  const firstSinger = splitSingerNames(fullSinger)[0] ?? ''
  const strippedName = stripNameSuffix(baseName)

  const list: MusicSearchQuery[] = [{ name: baseName, singer: fullSinger }]
  if (firstSinger && firstSinger !== fullSinger) list.push({ name: baseName, singer: firstSinger })
  if (strippedName && strippedName !== baseName) {
    list.push({ name: strippedName, singer: fullSinger })
    if (firstSinger && firstSinger !== fullSinger) list.push({ name: strippedName, singer: firstSinger })
  }
  if (fullSinger && fullSinger !== baseName) list.push({ name: fullSinger, singer: baseName })

  const seen = new Set<string>()
  return list.filter((query) => {
    const key = queryKey(query)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const getIntv = (interval?: string | null) => {
  if (!interval) return 0
  const intvArr = interval.split(':')
  let intv = 0
  let unit = 1
  while (intvArr.length) {
    intv += parseInt(intvArr.pop()!) * unit
    unit *= 60
  }
  return intv
}

/**
 * 匹配判定：任一歌手命中即可。
 * 原实现先把歌手串里的分隔符全部删掉再比，`A, B` 会变成 `ab`，
 * 与音源返回的 `A & C` 永远对不上；这里改成拆成单个歌手做两两包含。
 */
export const pickMusicMatch = (
  query: MusicMatchQuery,
  list: MatchableMusic[],
  strict = true
): MatchableMusic | null => {
  const fMusicName = filterStr(query.name).toLowerCase()
  const fSingerTokens = splitSingerTokens(query.singer)
  const fSingerFull = filterStr(sortSingle(query.singer)).toLowerCase()
  const fAlbumName = filterStr(query.albumName).toLowerCase()
  const fInterval = getIntv(query.interval)
  const isEqualsInterval = (intv: number) => Math.abs((fInterval || intv) - (intv || fInterval)) < (strict ? 5 : 30)
  const isIncludesName = (name: string) => fMusicName.includes(name) || name.includes(fMusicName)
  const isIncludesSinger = (itemSinger?: string) => {
    if (!fSingerTokens.length) return true
    const itemTokens = splitSingerTokens(itemSinger)
    if (!itemTokens.length) return true
    return itemTokens.some((item) => fSingerTokens.some((file) => item.includes(file) || file.includes(item)))
  }

  const candidates = list.filter((item) => isEqualsInterval(getIntv(item.interval)))

  for (const item of candidates) {
    if (filterStr(item.name ?? '').toLowerCase() == fMusicName && isIncludesSinger(item.singer)) return item
  }
  for (const item of candidates) {
    if (
      filterStr(sortSingle(item.singer).toLowerCase()).toLowerCase() == fSingerFull &&
      isIncludesName(filterStr(item.name ?? '').toLowerCase())
    )
      return item
  }
  for (const item of candidates) {
    const itemAlbum = filterStr(item.meta?.albumName ?? '').toLowerCase()
    if (
      (fAlbumName ? itemAlbum == fAlbumName : true) &&
      isIncludesSinger(item.singer) &&
      isIncludesName(filterStr(item.name ?? '').toLowerCase())
    )
      return item
  }
  return null
}
