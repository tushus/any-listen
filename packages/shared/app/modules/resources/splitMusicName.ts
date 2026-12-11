// 歌名 / 歌手拆分：纯函数，无外部依赖，方便单测
// 修复点见 docs/defects.md：D1（多段横杠截断）、D2（歌名自带横杠被拆）、D3（默认顺序与中文习惯相反）、
// D4（文件名兜底条件反了）、D5（只认 ASCII 横杠）

export interface MusicNameCandidate {
  name: string
  singer: string
}

export interface MusicSearchInput {
  name: string
  singer: string
  rawName?: string
}

// 开头的音轨编号：01 / 1. / 01) / 001
const TRACK_NUMBER_RXP = /^\d{1,3}[.)]?$/
// 段首的"编号 + 标点"前缀：`01. 周杰伦`、`1) 周杰伦`、`01、周杰伦`
// 只认带标点的编号，避免把 `7 Years` 这类以数字开头的歌名削掉（D19）
const TRACK_PREFIX_RXP = /^(?:track\s*)?\d{1,3}\s*[.)、:：]\s*/i
// 分隔符全集：ASCII 横杠、全角－、破折号 —/–、间隔号 ·、下划线 _（D5）
// 两侧带空格的分隔符（" - " / " — " / " · " 等）
const SPACED_SEPARATOR_RXP = /\s[-－—–·_]\s/
// 只有编号和分隔符、没有任何文字的文件名（01、01.、track 之类的兜底噪声）
const JUNK_FILE_NAME_RXP = /^[\d\s._\-－—–·]+$/
// 成对包在段外的引号 / 方括号：`[Blink-182]`、`"All The Small Things"`、`【周杰伦】`（D20）
// 只剥"整段被一对符号包住"的情形，`晴天 (Live)` 这种后缀不动
const WRAP_PAIRS: [string, string][] = [
  ['[', ']'],
  ['【', '】'],
  ['(', ')'],
  ['（', '）'],
  ['《', '》'],
  ['"', '"'],
  ["'", "'"],
  ['“', '”'],
  ['‘', '’'],
]

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim()

/** 剥掉整段外层成对的引号 / 括号 */
const unwrap = (value: string): string => {
  let result = normalize(value)
  for (let i = 0; i < 3; i++) {
    const pair = WRAP_PAIRS.find(([open, close]) => result.length > 2 && result.startsWith(open) && result.endsWith(close))
    if (!pair) break
    const inner = normalize(result.slice(pair[0].length, result.length - pair[1].length))
    if (!inner) break
    result = inner
  }
  return result
}

/** 去掉段首的 `01.` / `1)` 这类音轨编号 */
const stripTrackPrefix = (value: string): string => normalize(value.replace(TRACK_PREFIX_RXP, ''))

const splitSegments = (rawName: string): { segments: string[]; spaced: boolean } => {
  const value = normalize(rawName)
  // 优先只按"两侧带空格的分隔符"拆，避免把 Blink-182 / AC-DC / Jay-Z 这类名字劈开
  const spaced = SPACED_SEPARATOR_RXP.test(value)
  const parts = spaced ? value.split(/\s+[-－—–·_]\s+/) : value.split(/\s*[-－—–·_]\s*/)
  const segments = parts
    .map(unwrap)
    .map(normalize)
    .filter((segment) => segment.length > 0)
  // 丢掉开头的音轨编号，避免 "01 - 周杰伦 - 晴天" 变成 name=01
  while (segments.length > 1 && TRACK_NUMBER_RXP.test(segments[0]!)) segments.shift()
  // "01. 周杰伦 - 晴天"：编号粘在歌手前面，不能让它进歌手串
  if (segments.length > 1) segments[0] = stripTrackPrefix(segments[0]!) || segments[0]!
  return { segments, spaced }
}

// 歌手侧比较：忽略大小写与标点，拆成单个歌手后任一命中即可（与匹配侧口径一致）
const SINGER_TOKEN_RXP = /[,，、;；/／|&＆×+]|\b(?:feat(?:uring)?|ft|vs)\.?/i
const looseToken = (value: string) => value.toLowerCase().replace(/[\s\-－—–·_'".，,、&＆×/|()（）\[\]【】]/g, '')
const singerEquals = (left: string, right: string): boolean => {
  const a = looseToken(left)
  const b = looseToken(right)
  if (!a || !b) return false
  if (a == b) return true
  const aTokens = left
    .split(SINGER_TOKEN_RXP)
    .map(looseToken)
    .filter(Boolean)
  const bTokens = right
    .split(SINGER_TOKEN_RXP)
    .map(looseToken)
    .filter(Boolean)
  return aTokens.some((token) => bTokens.includes(token))
}

const dedupe = (list: MusicNameCandidate[]): MusicNameCandidate[] => {
  const seen = new Set<string>()
  return list.filter((candidate) => {
    const key = candidateKey(candidate)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** 按段给出候选解释（顺序即尝试顺序） */
const orderCandidates = (segments: string[], spaced: boolean): MusicNameCandidate[] => {
  if (segments.length === 2) {
    const [first, second] = segments as [string, string]
    if (first === second) return []
    return [
      // 中文圈 / 盗版 mp3 最常见的 "歌手 - 歌名" 优先
      { name: second, singer: first },
      { name: first, singer: second },
    ]
  }

  const title = segments.at(-1)!
  const head = segments.slice(0, -1)
  // 多段时歌手侧有两种拼法：`A、B`（分隔符本来就是多歌手）与 `A-B`（横杠是名字的一部分，如 Blink-182）
  // 无空格拆分（紧凑写法）下优先后者
  const artists = spaced ? [head.join('、'), head.join('-')] : [head.join('-'), head.join('、')]
  const list: MusicNameCandidate[] = []
  for (const artist of artists) {
    if (!artist || artist === title) continue
    list.push({ name: title, singer: artist }, { name: artist, singer: title })
  }
  return dedupe(list)
}

/**
 * 把"歌名 / 歌手"串按分隔符拆成候选的 { name, singer } 组合（按推荐顺序）。
 * - 保留全部段，不截断（D1）
 * - 已有 singer 时不再猜：只保留歌手侧与标签歌手一致的解释（D2）
 * - 两种顺序都给出（D3）
 * - 全角－、—/–、·、_ 与 ASCII - 一视同仁（D5）
 */
export const splitMusicName = (rawName: string, singer = ''): MusicNameCandidate[] => {
  const name = normalize(rawName ?? '')
  if (!name) return []
  const tagSinger = normalize(singer ?? '')
  const { segments, spaced } = splitSegments(name)
  if (segments.length < 2) return []

  const list = orderCandidates(segments, spaced)
  // 标签里已经有歌手了：歌名里的横杠多半只是标题的一部分，只认歌手对得上的那种解释
  if (!tagSinger) return list
  return list.filter((candidate) => singerEquals(candidate.singer, tagSinger))
}

const candidateKey = (candidate: MusicNameCandidate) => `${candidate.name}\u0000${candidate.singer}`

const getFileNameBase = (rawName: string) => {
  const fileName = normalize(rawName.split(/[/\\]/).at(-1) ?? '')
  if (!fileName) return ''
  const dotIndex = fileName.lastIndexOf('.')
  // 无扩展名时 lastIndexOf('.') 为 -1，直接整串当作文件名（D15 里的空串坑）
  if (dotIndex <= 0) return fileName
  return normalize(fileName.substring(0, dotIndex))
}

/**
 * 在"原样搜索"失败之后，按顺序给出要重试的 { name, singer } 候选。
 * - 歌名侧按 splitMusicName 拆分（无 singer 时才会拆）
 * - 文件名只在能补充信息时使用：与已解析歌名不同、且不是纯编号垃圾（D4 的兜底条件修正 + D16 防护）
 * - 去重，并排除已经试过的原始组合
 */
export const buildMusicSearchCandidates = (input: MusicSearchInput): MusicNameCandidate[] => {
  const name = normalize(input.name ?? '')
  const singer = normalize(input.singer ?? '')
  const candidates: MusicNameCandidate[] = []
  const seen = new Set<string>([candidateKey({ name, singer })])

  const push = (list: MusicNameCandidate[]) => {
    for (const candidate of list) {
      if (!candidate.name) continue
      const key = candidateKey(candidate)
      if (seen.has(key)) continue
      seen.add(key)
      candidates.push(candidate)
    }
  }

  push(splitMusicName(name, singer))

  // 歌名本身带编号前缀或整段引号/括号时（`01. 晴天`、`"晴天"`），先给一个清洗过的版本
  const cleanedName = stripTrackPrefix(unwrap(name)) || name
  if (cleanedName !== name) push([{ name: cleanedName, singer }])

  const fileName = input.rawName ? getFileNameBase(input.rawName) : ''
  if (fileName && fileName !== name && !JUNK_FILE_NAME_RXP.test(fileName)) {
    push(splitMusicName(fileName, singer))
  }

  return candidates
}
