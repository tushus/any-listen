import { readFile } from 'node:fs/promises'
import type { Readable } from 'node:stream'

import type { XMLParser } from 'fast-xml-parser'

import { request, type Options, type Response } from '../request'
import type { Ls, Response as LsResp } from './types/ls'

export interface WebDAVClientOptions {
  baseUrl: string
  username?: string
  password?: string
  onError?: (errorMessage: string) => void
  onDebugLog?: (logMessage: string) => void
}

export interface WebDAVDirItem {
  path: string
  name: string
  isDir: true
  lastModified: number
  creationDate: number
}
export interface WebDAVFileItem {
  path: string
  name: string
  isDir: false
  lastModified: number
  creationDate: number
  contentType: string
  size: number
}
export type WebDAVItem = WebDAVDirItem | WebDAVFileItem

/**
 * Decode an href/name segment without ever throwing.
 * Servers may return hrefs with a raw `%` (e.g. `100%.mp3`), which makes `decodeURIComponent` throw
 * `URIError: URI malformed`. Letting that escape would fail the whole directory listing, so fall back
 * to the original string and let the single file be handled (or fail) on its own.
 */
const safeDecode = (value: string): string => {
  try {
    return decodeURIComponent(value)
  } catch {
    return value
  }
}

const buildFileItems = (list: LsResp[], path: string): WebDAVItem[] => {
  return list.map((item) => {
    const isDir = item.propstat.prop.resourcetype?.collection === ''
    let rawName = item.href.endsWith('/') ? item.href.slice(0, -1) : item.href
    rawName = rawName.substring(rawName.lastIndexOf('/') + 1)
    const name = safeDecode(rawName)

    // let rawName: string
    // let name: string
    // if (item.propstat.prop.displayname == null) {
    // rawName = item.href.endsWith('/') ? item.href.slice(0, -1) : item.href
    // rawName = rawName.substring(rawName.lastIndexOf('/') + 1)
    // name = decodeURIComponent(rawName)
    // } else {
    //   rawName = encodeURIComponent(item.propstat.prop.displayname)
    //   name = item.propstat.prop.displayname
    // }

    const file = isDir
      ? ({
          path: `${path}/${rawName}`,
          isDir: true,
          name,
          lastModified: new Date(item.propstat.prop.getlastmodified).getTime(),
          creationDate: 0,
        } satisfies WebDAVDirItem)
      : ({
          path: `${path}/${rawName}`,
          name,
          isDir: false,
          lastModified: new Date(item.propstat.prop.getlastmodified).getTime(),
          creationDate: 0,
          contentType: item.propstat.prop.getcontenttype,
          size: parseInt(item.propstat.prop.getcontentlength),
        } satisfies WebDAVFileItem)

    file.creationDate = item.propstat.prop.creationdate ? new Date(item.propstat.prop.creationdate).getTime() : file.lastModified

    return file
  })
}
/**
 * Normalize a WebDAV path into the RFC 3986 encoded form before it is put into a request URL.
 * Some servers return hrefs with raw `,`/`&`/space (unencoded), which makes the request URL ambiguous
 * (`&` looks like a query separator to gateways/proxies) and makes those files fail to load.
 * Already-encoded paths are decoded per segment and re-encoded, so this is idempotent.
 */
/**
 * Encode each WebDAV path segment.
 * Keep common filename punctuation literal because some CDNs (such as novelcraft)
 * may reject percent-encoded forms like %2C and %28.
 * Spaces, non-ASCII characters, and URL delimiters such as &, =, ?, and # remain encoded.
 */
const encodePathSegment = (segment: string): string => {
  return encodeURIComponent(safeDecode(segment))
    .replace(/%2C/gi, ',')   // ,
    .replace(/%28/gi, '(')   // (
    .replace(/%29/gi, ')')   // )
    .replace(/%21/gi, '!')   // !
    .replace(/%2A/gi, '*')   // *
    .replace(/%27/gi, "'")  // '
    .replace(/%3B/gi, ';')   // ;
}

const normalizePath = (path: string): string =>
  path
    .split('/')
    .map((segment) => encodePathSegment(segment))
    .join('/')

/**
 * Some servers (or the reverse proxy in front of them) return absolute hrefs that carry their own
 * host/scheme, which never matches our baseUrl; only the path part is comparable with our own URL.
 */
const getHrefPath = (href: string) => {
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(href)) return href
  try {
    return new URL(href).pathname
  } catch {
    return href
  }
}

const buildError = (url: string, statusCode?: number, error?: string) => {
  return new Error(`${statusCode}${error ? `, ${error}` : ''} [${url}]`)
}
export const is404Error = (error: unknown) => {
  return error instanceof Error && error.message.startsWith('404')
}

export class WebDAVClient {
  private readonly options: WebDAVClientOptions
  private readonly baseUrl: string
  private readonly authHeader?: string
  private xmlParser?: XMLParser

  constructor(options: WebDAVClientOptions) {
    this.options = options
    this.baseUrl = options.baseUrl.replace(/\/$/, '')
    if (options.username) {
      const token = Buffer.from(`${options.username}:${options.password || ''}`).toString('base64')
      this.authHeader = `Basic ${token}`
    }
  }

  private async parseXML<T = unknown>(xml: string) {
    if (!this.xmlParser) {
      const { XMLParser } = await import('fast-xml-parser')
      this.xmlParser = new XMLParser({
        ignoreAttributes: true,
        ignoreDeclaration: true,
        ignorePiTags: true,
        // processEntities: false,
        maxNestedTags: 20,
        removeNSPrefix: true,
        trimValues: false,
        parseTagValue: false,
        alwaysCreateTextNode: false,
        // attributeNamePrefix: '',
        isArray: (name, jpath, isLeafNode, isAttribute) => {
          if (jpath === 'multistatus.response') return true
          return false
        },
      })
    }
    return this.xmlParser.parse(xml) as T
  }

  private handleRequestError(url: string, method: Options['method'], statusCode?: number, body?: string) {
    const error = buildError(url, statusCode, body)
    if (statusCode != 404) {
      try {
        this.options.onError?.(`[${method} ${url}] ${error.message}`)
      } catch {}
    }
    return error
  }

  private getFullUrl(path?: string) {
    return path ? `${this.baseUrl}${path}` : this.baseUrl
  }

  private async request<T = unknown>(
    method: Options['method'],
    { path, needHeader, ...options }: Omit<Options, 'method'> & { path?: string; needHeader?: boolean } = {}
  ) {
    const headers = options.headers || {}
    if (this.authHeader) headers.Authorization = this.authHeader
    const url = this.getFullUrl(path == null ? path : normalizePath(path))
    this.options.onDebugLog?.(`request: [${method} ${url}]`)
    const res = await request<string>(url, {
      method,
      headers,
      ...options,
    }).catch((err: Error) => {
      this.options.onDebugLog?.(`request error: [${method} ${url}] ${err.message} ${err.stack || ''}`)
      throw err
    })
    const contentType = res.headers['content-type']?.toString() ?? ''
    if (!res.statusCode || res.statusCode > 299) {
      if (res.body && contentType.includes('xml')) {
        const error = await this.parseXML(res.body)
        this.options.onDebugLog?.(`request error: [${method} ${url} ${res.statusCode}] ${JSON.stringify(error) || ''}`)
        throw this.handleRequestError(url, method, res.statusCode, JSON.stringify(error) || '')
      }
      this.options.onDebugLog?.(`request error: [${method} ${url} ${res.statusCode}] ${res.body}`)
      throw this.handleRequestError(url, method, res.statusCode, res.body)
    }
    if (method === 'HEAD' || needHeader) {
      this.options.onDebugLog?.(
        `request: [${method} ${url} ${res.statusCode} ${contentType}] [${JSON.stringify(res.headers)}] ${res.body}`
      )
      return res.headers as T
    }
    if (contentType.includes('xml')) {
      const data = await this.parseXML<T>(res.body)
      this.options.onDebugLog?.(`request parsed: ${JSON.stringify(data)}`)
      return data
    }
    this.options.onDebugLog?.(
      `request: [${method} ${url} ${res.statusCode} ${contentType}] [${JSON.stringify(res.headers)}] ${res.body}`
    )
    return (options.needRaw ? res.raw : res.body) as T
  }

  getRequestOptions(path: string, method: Options['method'] = 'GET'): [string, Options] {
    this.options.onDebugLog?.(`getRequestOptions: [${path}]`)
    const url = this.getFullUrl(normalizePath(path))
    return [
      url,
      {
        method,
        headers: {
          Authorization: this.authHeader || '',
        },
      },
    ]
  }

  async ls(path = '/'): Promise<WebDAVItem[]> {
    this.options.onDebugLog?.(`ls: [${path}]`)
    if (!path.startsWith('/')) path = `/${path}`
    const res = await this.request<Ls>('PROPFIND', { headers: { Depth: '1' }, path })
    // console.log(JSON.stringify(res.multistatus.response))
    // Collapse duplicate slashes and drop the trailing slash before building item paths, otherwise a
    // directory configured as `/music/` produces `/music//a.mp3` for every item, which many servers answer with 404
    const basePath = path.replace(/\/{2,}/g, '/').replace(/\/+$/, '')
    const currentFullPath = this.getFullUrl(basePath)
    // console.log('res.multistatus.response', res.multistatus.response)
    // filter out the current directory itself from the list
    const responses = res.multistatus.response.filter((item) => {
      const isDir = item.propstat.prop.resourcetype?.collection === ''
      if (!isDir) return true
      const href = item.href.endsWith('/') ? item.href.slice(0, -1) : item.href
      return !currentFullPath.endsWith(getHrefPath(href))
    })
    return buildFileItems(responses, basePath)
  }

  async rm(path: string) {
    this.options.onDebugLog?.(`rm: [${path}]`)
    return this.request('DELETE', { path })
  }

  async mkdir(path: string) {
    this.options.onDebugLog?.(`mkdir: [${path}]`)
    return this.request('MKCOL', { path })
  }

  async mv(src: string, dest: string) {
    this.options.onDebugLog?.(`mv: [${src}] -> [${dest}]`)
    return this.request('MOVE', { headers: { Destination: this.baseUrl + dest }, path: src })
  }

  async cp(src: string, dest: string) {
    this.options.onDebugLog?.(`cp: [${src}] -> [${dest}]`)
    return this.request('COPY', { headers: { Destination: this.baseUrl + dest }, path: src })
  }

  async get(path: string) {
    this.options.onDebugLog?.(`get: [${path}]`)
    const res = await this.request<Uint8Array>('GET', { needRaw: true, path })
    return Buffer.from(res)
  }

  async getHead(path: string) {
    this.options.onDebugLog?.(`getHead: [${path}]`)
    return this.request<Response<string>['headers']>('HEAD', { needRaw: true, path })
  }

  async put(path: string, data: Buffer | string) {
    this.options.onDebugLog?.(`put: [${path}]`)
    return this.request('PUT', {
      path,
      binary: data instanceof Buffer ? data : await readFile(data),
    })
  }

  async putData(path: string, data: Buffer | string) {
    this.options.onDebugLog?.(`putData: [${path}]`)
    return this.request('PUT', {
      path,
      binary: data instanceof Buffer ? data : Buffer.from(data),
    })
  }

  async getStream(path: string, rangeStart?: string, rangeEnd?: string) {
    this.options.onDebugLog?.(`getStream: [${path}] ${rangeStart || ''}-${rangeEnd || ''}`)
    const res = await this.request<Readable>('GET', {
      needBody: true,
      path,
      headers: rangeStart || rangeEnd ? { Range: `bytes=${rangeStart}-${rangeEnd}` } : undefined,
    })
    return res
  }

  async getPartial(path: string, start: number | null, end?: number | null) {
    this.options.onDebugLog?.(`getPartial: ${path}] [${start || ''}-${end || ''}`)
    const res = await this.request<Uint8Array>('GET', {
      needRaw: true,
      path,
      headers: { Range: `bytes=${start || '0'}-${end || ''}` },
    })
    return Buffer.from(res)
  }

  // async lock(path: string, lockToken?: string) {
  //   this.options.onDebugLog?.(`lock: [${path}]`)
  //   const headers: Record<string, string> = {}
  //   if (lockToken) headers.If = `<${path}> (${lockToken})`
  //   const resp = await this.request<{ 'lock-token'?: string }>('LOCK', { path, headers, needHeader: true })
  //   return resp['lock-token'] || ''
  // }

  // async unlock(path: string, lockToken: string) {
  //   this.options.onDebugLog?.(`unlock: [${path}]`)
  //   const headers: Record<string, string> = {}
  //   if (lockToken) headers.LockToken = lockToken
  //   return this.request('UNLOCK', { path, headers })
  // }
}
