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
// 分隔符全集：ASCII 横杠、全角－、破折号 —/–、间隔号 ·、下划线 _（D5）
// 两侧带空格的分隔符（" - " / " — " / " · " 等）
const SPACED_SEPARATOR_RXP = /\s[-－—–·_]\s/
// 只有编号和分隔符、没有任何文字的文件名（01、01.、track 之类的兜底噪声）
const JUNK_FILE_NAME_RXP = /^[\d\s._\-－—–·]+$/

const normalize = (value: string) => value.replace(/\s+/g, ' ').trim()

const splitSegments = (rawName: string): string[] => {
  const value = normalize(rawName)
  // 优先只按"两侧带空格的分隔符"拆，避免把 Blink-182 / AC-DC / Jay-Z 这类名字劈开
  const parts = SPACED_SEPARATOR_RXP.test(value)
    ? value.split(/\s+[-－—–·_]\s+/)
    : value.split(/\s*[-－—–·_]\s*/)
  const segments = parts.map(normalize).filter((segment) => segment.length > 0)
  // 丢掉开头的音轨编号，避免 "01 - 周杰伦 - 晴天" 变成 name=01
  while (segments.length > 1 && TRACK_NUMBER_RXP.test(segments[0]!)) segments.shift()
  return segments
}

/**
 * 把"歌名 / 歌手"串按分隔符拆成候选的 { name, singer } 组合（按推荐顺序）。
 * - 保留全部段，不截断（D1）
 * - 已有 singer 时不再猜，直接返回空数组（D2）
 * - 两种顺序都给出（D3）
 * - 全角－、—/–、·、_ 与 ASCII - 一视同仁（D5）
 */
export const splitMusicName = (rawName: string, singer = ''): MusicNameCandidate[] => {
  const name = normalize(rawName ?? '')
  if (!name) return []
  // 标签里已经有歌手了：歌名里的横杠很可能只是名字的一部分，不去拆它
  if (normalize(singer ?? '')) return []

  const segments = splitSegments(name)
  if (segments.length < 2) return []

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
  const artist = segments.slice(0, -1).join('、')
  return [
    { name: title, singer: artist },
    { name: artist, singer: title },
  ]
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

  const fileName = input.rawName ? getFileNameBase(input.rawName) : ''
  if (fileName && fileName !== name && !JUNK_FILE_NAME_RXP.test(fileName)) {
    push(splitMusicName(fileName, singer))
  }

  return candidates
}
