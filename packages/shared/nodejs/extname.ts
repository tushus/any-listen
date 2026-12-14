import path from 'node:path'

/**
 * 判断字符串是否是带 scheme 的 URL（`http://`、`https://`、`ftp://` 等），
 * 只有这种输入才需要去掉 `?` 之后的 query。
 */
const URL_SCHEME_RXP = /^[a-zA-Z][\w+.-]*:\/\//

/**
 * 取扩展名（小写）。
 *
 * 只有真正的 URL 才按 `?` 截断 query：本地文件路径里的 `?` 是文件名的一部分，
 * 截断会让 `a?b.mp3` 这种文件名取不到扩展名（扫描阶段被当成非音乐文件跳过、
 * 懒解析时歌名里留着 `.mp3`、web 端拿不到播放地址）。
 */
export const extname = (p: string): string => {
  const target = URL_SCHEME_RXP.test(p) ? p.split('?')[0] : p
  return path.extname(target).toLowerCase()
}
