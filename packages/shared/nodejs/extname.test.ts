import assert from 'node:assert/strict'
import { describe, it } from 'node:test'

import { extname } from './extname.ts'

describe('extname', () => {
  it('普通本地文件名', () => {
    assert.equal(extname('/music/周杰伦 - 晴天.mp3'), '.mp3')
    assert.equal(extname('/music/a#b.flac'), '.flac')
    assert.equal(extname('/music/a%b.ogg'), '.ogg')
    assert.equal(extname('/music/a&b+c.wav'), '.wav')
    assert.equal(extname("/music/a'b.m4a"), '.m4a')
    assert.equal(extname('/music/a b.mp3'), '.mp3')
    assert.equal(extname('/music/a[b].mp3'), '.mp3')
    assert.equal(extname('/music/emoji🎵.mp3'), '.mp3')
    assert.equal(extname('/music/子目录/深.mp3'), '.mp3')
  })

  // 改之前：`p.split('?')[0]` 会先把本地路径截断，`a?b.mp3` 取到空扩展名，
  // 于是文件夹扫描时被 isMusicFile 判为非音乐文件跳过、懒解析时歌名里留着 `.mp3`、
  // web 端 createMediaPublicPath 拿不到播放地址。
  it('本地文件名里的 ? 不当作 query', () => {
    assert.equal(extname('/music/a?b.mp3'), '.mp3')
    assert.equal(extname('/music/晴天?.mp3'), '.mp3')
    assert.equal(extname('a?b.mp3'), '.mp3')
  })

  it('真正的 URL 仍然去掉 query', () => {
    assert.equal(extname('https://example.com/a/b.mp3?token=1'), '.mp3')
    assert.equal(extname('http://example.com/a/b.mp3'), '.mp3')
    assert.equal(extname('https://example.com/a/b.mp3?x=/a.flac'), '.mp3')
  })

  it('大写扩展名统一小写', () => {
    assert.equal(extname('/music/A.MP3'), '.mp3')
  })

  it('没有扩展名时返回空串', () => {
    assert.equal(extname('/music/README'), '')
    assert.equal(extname('/music/.hidden'), '')
  })
})
