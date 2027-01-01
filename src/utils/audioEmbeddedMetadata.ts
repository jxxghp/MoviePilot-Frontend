/** 从音频流头部/尾部二进制标签解析出的内嵌封面、歌词与曲目元数据。 */
export interface AudioEmbeddedMetadata {
  title?: string
  artist?: string
  album?: string
  /** 内嵌歌词（支持 `[mm:ss.xx]` 同步 LRC 或纯文本歌词）。 */
  lyrics?: string
  coverMime?: string
  coverBytes?: Uint8Array
  /** 当头部标签块超过初始读取窗口时，建议二次读取的头部字节上限。 */
  neededHeadBytes?: number
  /** 非 faststart M4A/MP4（`moov` 位于末尾）时建议读取的尾部字节数。 */
  neededTailBytes?: number
}

const MAX_COVER_BYTES = 8 * 1024 * 1024
const MAX_RECOMMENDED_RANGE_BYTES = 6 * 1024 * 1024
const utf8Decoder = new TextDecoder('utf-8', { fatal: false })
const latin1Decoder = new TextDecoder('iso-8859-1', { fatal: false })
const utf16BeDecoder = new TextDecoder('utf-16be', { fatal: false })
const utf16LeDecoder = new TextDecoder('utf-16le', { fatal: false })

function readU16BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 8) | bytes[offset + 1]) >>> 0
}

function readU24BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 16) | (bytes[offset + 1] << 8) | bytes[offset + 2]) >>> 0
}

function readU32BE(bytes: Uint8Array, offset: number): number {
  return ((bytes[offset] << 24) | (bytes[offset + 1] << 16) | (bytes[offset + 2] << 8) | bytes[offset + 3]) >>> 0
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] | (bytes[offset + 1] << 8) | (bytes[offset + 2] << 16) | (bytes[offset + 3] << 24)) >>> 0
}

function readSyncsafeU32(bytes: Uint8Array, offset: number): number {
  return (
    (((bytes[offset] & 0x7f) << 21) |
      ((bytes[offset + 1] & 0x7f) << 14) |
      ((bytes[offset + 2] & 0x7f) << 7) |
      (bytes[offset + 3] & 0x7f)) >>>
    0
  )
}

function readAscii(bytes: Uint8Array, offset: number, length: number): string {
  let out = ''
  const end = Math.min(bytes.length, offset + length)
  for (let i = offset; i < end; i += 1) out += String.fromCharCode(bytes[i])
  return out
}

function cleanText(raw?: string): string | undefined {
  if (!raw) return undefined
  let start = 0
  let end = raw.length
  while (start < end && (raw.charCodeAt(start) === 0 || raw.charCodeAt(start) === 0xfeff)) start += 1
  while (end > start && (raw.charCodeAt(end - 1) === 0 || raw.charCodeAt(end - 1) === 0xfeff)) end -= 1
  const trimmed = raw.slice(start, end).trim()
  return trimmed || undefined
}

function looksLikeSyncedLrc(text: string): boolean {
  return /\[\d{1,3}:\d{2}/.test(text)
}

function considerLyrics(out: AudioEmbeddedMetadata, candidate?: string): void {
  const cleaned = cleanText(candidate)
  if (!cleaned) return
  if (!out.lyrics || (!looksLikeSyncedLrc(out.lyrics) && looksLikeSyncedLrc(cleaned))) {
    out.lyrics = cleaned
  }
}

function sniffImageMime(bytes: Uint8Array, declared?: string): string {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg'
  if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47)
    return 'image/png'
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp'
  }
  const normalized = declared?.trim().toLowerCase()
  if (normalized === 'jpg' || normalized === 'jpeg') return 'image/jpeg'
  if (normalized === 'png') return 'image/png'
  if (normalized && normalized.startsWith('image/')) return normalized
  return 'image/jpeg'
}

function considerCover(out: AudioEmbeddedMetadata, bytes: Uint8Array, mime?: string, prefer = false): void {
  if (bytes.length === 0 || bytes.length > MAX_COVER_BYTES) return
  if (!out.coverBytes || prefer) {
    out.coverBytes = bytes
    out.coverMime = sniffImageMime(bytes, mime)
  }
}

/** 解码 ID3v2 文本编码字节（0=ISO-8859-1, 1=UTF-16 BOM, 2=UTF-16BE, 3=UTF-8）。 */
function decodeId3Text(encoding: number, payload: Uint8Array): string {
  if (payload.length === 0) return ''
  if (encoding === 0) return latin1Decoder.decode(payload)
  if (encoding === 3) return utf8Decoder.decode(payload)
  if (encoding === 2) return utf16BeDecoder.decode(payload)
  if (encoding === 1) {
    if (payload.length >= 2 && payload[0] === 0xff && payload[1] === 0xfe) {
      return utf16LeDecoder.decode(payload.subarray(2))
    }
    if (payload.length >= 2 && payload[0] === 0xfe && payload[1] === 0xff) {
      return utf16BeDecoder.decode(payload.subarray(2))
    }
    return utf16LeDecoder.decode(payload)
  }
  return utf8Decoder.decode(payload)
}

function findNullTerminator(bytes: Uint8Array, start: number, wide: boolean): number {
  if (!wide) {
    for (let i = start; i < bytes.length; i += 1) {
      if (bytes[i] === 0) return i
    }
    return bytes.length
  }
  for (let i = start; i + 1 < bytes.length; i += 2) {
    if (bytes[i] === 0 && bytes[i + 1] === 0) return i
  }
  return bytes.length
}

function parseId3v2(bytes: Uint8Array, out: AudioEmbeddedMetadata): number {
  if (bytes.length < 10 || bytes[0] !== 0x49 || bytes[1] !== 0x44 || bytes[2] !== 0x33) return 0
  const versionMajor = bytes[3]
  const flags = bytes[5]
  const tagSize = readSyncsafeU32(bytes, 6)
  const totalSize = 10 + tagSize
  if (totalSize > bytes.length) return totalSize

  let offset = 10
  // 跳过扩展头
  if ((flags & 0x40) !== 0 && versionMajor >= 3 && offset + 4 <= totalSize) {
    const extSize = versionMajor === 4 ? readSyncsafeU32(bytes, offset) : readU32BE(bytes, offset)
    offset += versionMajor === 4 ? extSize : 4 + extSize
  }

  let hasFrontCover = false
  const headerSize = versionMajor === 2 ? 6 : 10
  while (offset + headerSize <= totalSize) {
    if (bytes[offset] === 0) break
    const frameId = readAscii(bytes, offset, versionMajor === 2 ? 3 : 4)
    const frameSize =
      versionMajor === 2
        ? readU24BE(bytes, offset + 3)
        : versionMajor === 4
          ? readSyncsafeU32(bytes, offset + 4)
          : readU32BE(bytes, offset + 4)
    offset += headerSize
    if (frameSize <= 0 || offset + frameSize > totalSize) break
    const payload = bytes.subarray(offset, offset + frameSize)
    offset += frameSize

    if (frameId === 'TIT2' || frameId === 'TT2') {
      if (payload.length > 1) out.title ??= cleanText(decodeId3Text(payload[0], payload.subarray(1)))
    } else if (frameId === 'TPE1' || frameId === 'TP1') {
      if (payload.length > 1) out.artist ??= cleanText(decodeId3Text(payload[0], payload.subarray(1)))
    } else if (frameId === 'TALB' || frameId === 'TAL') {
      if (payload.length > 1) out.album ??= cleanText(decodeId3Text(payload[0], payload.subarray(1)))
    } else if (frameId === 'USLT' || frameId === 'ULT') {
      if (payload.length > 4) {
        const encoding = payload[0]
        const wide = encoding === 1 || encoding === 2
        const descEnd = findNullTerminator(payload, 4, wide)
        const textStart = Math.min(payload.length, descEnd + (wide ? 2 : 1))
        considerLyrics(out, decodeId3Text(encoding, payload.subarray(textStart)))
      }
    } else if (frameId === 'APIC' && payload.length > 4) {
      const encoding = payload[0]
      const mimeEnd = findNullTerminator(payload, 1, false)
      const mime = readAscii(payload, 1, mimeEnd - 1)
      const picTypePos = mimeEnd + 1
      if (picTypePos < payload.length) {
        const picType = payload[picTypePos]
        const wide = encoding === 1 || encoding === 2
        const descEnd = findNullTerminator(payload, picTypePos + 1, wide)
        const imgStart = Math.min(payload.length, descEnd + (wide ? 2 : 1))
        const imgBytes = payload.subarray(imgStart)
        const prefer = picType === 3 && !hasFrontCover
        if (picType === 3) hasFrontCover = true
        considerCover(out, imgBytes, mime, prefer)
      }
    } else if (frameId === 'PIC' && payload.length > 6) {
      const encoding = payload[0]
      const format = readAscii(payload, 1, 3)
      const picType = payload[4]
      const wide = encoding === 1 || encoding === 2
      const descEnd = findNullTerminator(payload, 5, wide)
      const imgStart = Math.min(payload.length, descEnd + (wide ? 2 : 1))
      const prefer = picType === 3 && !hasFrontCover
      if (picType === 3) hasFrontCover = true
      considerCover(out, payload.subarray(imgStart), format, prefer)
    }
  }

  return totalSize
}

function parseFlacPictureBlock(block: Uint8Array, out: AudioEmbeddedMetadata, hasFrontCover: { value: boolean }): void {
  if (block.length < 32) return
  let pos = 0
  const picType = readU32BE(block, pos)
  pos += 4
  const mimeLen = readU32BE(block, pos)
  pos += 4
  if (pos + mimeLen + 4 > block.length) return
  const mime = readAscii(block, pos, mimeLen)
  pos += mimeLen
  const descLen = readU32BE(block, pos)
  pos += 4 + descLen + 16 // skip description + width/height/depth/colors
  if (pos + 4 > block.length) return
  const imgLen = readU32BE(block, pos)
  pos += 4
  if (imgLen <= 0 || pos + imgLen > block.length) return
  const prefer = picType === 3 && !hasFrontCover.value
  if (picType === 3) hasFrontCover.value = true
  considerCover(out, block.subarray(pos, pos + imgLen), mime, prefer)
}

function parseVorbisComments(block: Uint8Array, out: AudioEmbeddedMetadata, hasFrontCover: { value: boolean }): void {
  if (block.length < 8) return
  let pos = 0
  const vendorLen = readU32LE(block, pos)
  pos += 4 + vendorLen
  if (pos + 4 > block.length) return
  const count = readU32LE(block, pos)
  pos += 4

  for (let i = 0; i < count && pos + 4 <= block.length; i += 1) {
    const len = readU32LE(block, pos)
    pos += 4
    if (pos + len > block.length) break
    const raw = utf8Decoder.decode(block.subarray(pos, pos + len))
    pos += len
    const eq = raw.indexOf('=')
    if (eq <= 0) continue
    const key = raw.slice(0, eq).toUpperCase()
    const val = raw.slice(eq + 1)

    if (key === 'TITLE') out.title ??= cleanText(val)
    else if (key === 'ARTIST' || key === 'ALBUMARTIST') out.artist ??= cleanText(val)
    else if (key === 'ALBUM') out.album ??= cleanText(val)
    else if (key === 'LYRICS' || key === 'UNSYNCEDLYRICS' || key === 'SYNCEDLYRICS') considerLyrics(out, val)
    else if (key === 'METADATA_BLOCK_PICTURE' && typeof atob === 'function') {
      try {
        const binary = atob(val.trim())
        const decoded = new Uint8Array(binary.length)
        for (let j = 0; j < binary.length; j += 1) decoded[j] = binary.charCodeAt(j)
        parseFlacPictureBlock(decoded, out, hasFrontCover)
      } catch {
        // 忽略损坏的 Base64 封面块
      }
    }
  }
}

function parseFlac(body: Uint8Array, baseOffset: number, out: AudioEmbeddedMetadata): void {
  let pos = 4
  const hasFrontCover = { value: false }
  while (pos + 4 <= body.length) {
    const header = body[pos]
    const isLast = (header & 0x80) !== 0
    const blockType = header & 0x7f
    const blockLen = readU24BE(body, pos + 1)
    pos += 4
    if (pos + blockLen > body.length) {
      const needed = baseOffset + pos + blockLen
      if (needed <= MAX_RECOMMENDED_RANGE_BYTES) out.neededHeadBytes = needed
      return
    }
    const block = body.subarray(pos, pos + blockLen)
    pos += blockLen
    if (blockType === 4) parseVorbisComments(block, out, hasFrontCover)
    else if (blockType === 6) parseFlacPictureBlock(block, out, hasFrontCover)
    if (isLast) break
  }
}

function isMp4Header(bytes: Uint8Array): boolean {
  return bytes.length >= 12 && readAscii(bytes, 4, 4) === 'ftyp'
}

function walkMp4Ilst(bytes: Uint8Array, start: number, end: number, out: AudioEmbeddedMetadata): void {
  let pos = start
  while (pos + 8 <= end) {
    const atomSize = readU32BE(bytes, pos)
    const atomType = readAscii(bytes, pos + 4, 4)
    if (atomSize < 8 || pos + atomSize > end) break

    let childPos = pos + 8
    const atomEnd = pos + atomSize
    while (childPos + 16 <= atomEnd) {
      const subSize = readU32BE(bytes, childPos)
      const subType = readAscii(bytes, childPos + 4, 4)
      if (subSize < 16 || childPos + subSize > atomEnd) break
      if (subType === 'data') {
        const dataType = readU32BE(bytes, childPos + 8)
        const payload = bytes.subarray(childPos + 16, childPos + subSize)
        if (atomType === 'covr') {
          const mime = dataType === 14 ? 'image/png' : 'image/jpeg'
          considerCover(out, payload, mime, false)
        } else if (atomType === '\u00a9lyr') {
          considerLyrics(out, utf8Decoder.decode(payload))
        } else if (atomType === '\u00a9nam') {
          out.title ??= cleanText(utf8Decoder.decode(payload))
        } else if (atomType === '\u00a9ART' || atomType === 'aART') {
          out.artist ??= cleanText(utf8Decoder.decode(payload))
        } else if (atomType === '\u00a9alb') {
          out.album ??= cleanText(utf8Decoder.decode(payload))
        }
      }
      childPos += subSize
    }
    pos = atomEnd
  }
}

function walkMp4Boxes(bytes: Uint8Array, start: number, end: number, out: AudioEmbeddedMetadata): void {
  let pos = start
  while (pos + 8 <= end) {
    let size = readU32BE(bytes, pos)
    const type = readAscii(bytes, pos + 4, 4)
    let headerLen = 8
    if (size === 1 && pos + 16 <= end) {
      const high = readU32BE(bytes, pos + 8)
      const low = readU32BE(bytes, pos + 12)
      size = high * 0x100000000 + low
      headerLen = 16
    } else if (size === 0) {
      size = end - pos
    }
    if (size < headerLen) break
    const boxEnd = Math.min(end, pos + size)
    if (type === 'moov' && pos + size > end && pos + size <= MAX_RECOMMENDED_RANGE_BYTES) {
      out.neededHeadBytes = pos + size
    }
    if (type === 'moov' || type === 'udta') {
      walkMp4Boxes(bytes, pos + headerLen, boxEnd, out)
    } else if (type === 'meta') {
      // FullBox meta 前 4 字节为 version/flags
      const metaStart = pos + headerLen + 4
      if (metaStart < boxEnd) walkMp4Boxes(bytes, metaStart, boxEnd, out)
    } else if (type === 'ilst') {
      walkMp4Ilst(bytes, pos + headerLen, boxEnd, out)
    }
    pos += size
  }
}

function parseMp4(head: Uint8Array, tail: Uint8Array | undefined, out: AudioEmbeddedMetadata): void {
  walkMp4Boxes(head, 0, head.length, out)
  if (!out.coverBytes && !out.lyrics && tail && tail.length > 16) {
    // 尾部回读：定位尾部的 moov 盒解析元数据（兼容未 faststart 的 M4A/MP4）。
    for (let i = 0; i + 8 <= tail.length; i += 1) {
      if (tail[i + 4] === 0x6d && tail[i + 5] === 0x6f && tail[i + 6] === 0x6f && tail[i + 7] === 0x76) {
        const size = readU32BE(tail, i)
        if (size >= 16 && i + size <= tail.length) {
          walkMp4Boxes(tail, i, i + size, out)
          break
        }
      }
    }
  } else if (!out.coverBytes && !out.lyrics && !out.neededHeadBytes) {
    // 若 mdat 在前且尚未找到 moov，提示调用方尝试补读末尾 512KB。
    let pos = 0
    let sawMoov = false
    while (pos + 8 <= head.length) {
      const size = readU32BE(head, pos)
      const type = readAscii(head, pos + 4, 4)
      if (type === 'moov') {
        sawMoov = true
        break
      }
      if (size < 8 || pos + size > head.length) break
      pos += size
    }
    if (!sawMoov) out.neededTailBytes = 512 * 1024
  }
}

function parseOgg(body: Uint8Array, out: AudioEmbeddedMetadata): void {
  const hasFrontCover = { value: false }
  const packets: Uint8Array[] = []
  let pos = 0
  let currentParts: Uint8Array[] = []
  let totalPacketLen = 0

  while (pos + 27 <= body.length && readAscii(body, pos, 4) === 'OggS') {
    const segCount = body[pos + 26]
    const segTableStart = pos + 27
    const dataStart = segTableStart + segCount
    if (dataStart > body.length) break
    let dataPos = dataStart
    for (let i = 0; i < segCount; i += 1) {
      const segLen = body[segTableStart + i]
      if (dataPos + segLen > body.length) return
      currentParts.push(body.subarray(dataPos, dataPos + segLen))
      totalPacketLen += segLen
      dataPos += segLen
      if (segLen < 255) {
        const merged = new Uint8Array(totalPacketLen)
        let writeAt = 0
        for (const part of currentParts) {
          merged.set(part, writeAt)
          writeAt += part.length
        }
        packets.push(merged)
        currentParts = []
        totalPacketLen = 0
        if (packets.length >= 3) break
      }
    }
    if (packets.length >= 3) break
    pos = dataPos
  }

  for (const packet of packets) {
    if (packet.length > 8 && readAscii(packet, 0, 8) === 'OpusTags') {
      parseVorbisComments(packet.subarray(8), out, hasFrontCover)
      return
    }
    if (packet.length > 7 && packet[0] === 0x03 && readAscii(packet, 1, 6) === 'vorbis') {
      parseVorbisComments(packet.subarray(7), out, hasFrontCover)
      return
    }
  }
}

/**
 * 解析音频文件头部（及可选尾部）字节中的内嵌封面、歌词与曲目元数据。
 * 支持 FLAC、ID3v2（MP3）、MP4/M4A 与 Ogg Vorbis/Opus。
 */
export function parseAudioEmbeddedMetadata(head: Uint8Array, tail?: Uint8Array): AudioEmbeddedMetadata {
  const out: AudioEmbeddedMetadata = {}
  if (head.length < 4) return out

  let afterId3Offset = 0
  if (head.length >= 10 && head[0] === 0x49 && head[1] === 0x44 && head[2] === 0x33) {
    const totalId3 = parseId3v2(head, out)
    if (totalId3 > head.length) {
      if (totalId3 <= MAX_RECOMMENDED_RANGE_BYTES) out.neededHeadBytes = totalId3
      return out
    }
    afterId3Offset = totalId3
  }

  const body = afterId3Offset < head.length ? head.subarray(afterId3Offset) : new Uint8Array(0)
  if (body.length >= 4 && readAscii(body, 0, 4) === 'fLaC') {
    parseFlac(body, afterId3Offset, out)
  } else if (body.length >= 4 && readAscii(body, 0, 4) === 'OggS') {
    parseOgg(body, out)
  } else if (isMp4Header(head)) {
    parseMp4(head, tail, out)
  }

  return out
}

/** 从 Range 响应的 Content-Range 头中解析文件总大小。 */
export function parseTotalBytesFromContentRange(header: string | null | undefined): number | null {
  if (!header) return null
  const slash = header.lastIndexOf('/')
  if (slash < 0) return null
  const total = Number(header.slice(slash + 1).trim())
  return Number.isFinite(total) && total > 0 ? total : null
}

/** 在测试或不支持标准字节数组复制的环境里安全构造封面 Blob。 */
export function createCoverObjectUrl(bytes: Uint8Array, mime = 'image/jpeg'): string {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return URL.createObjectURL(new Blob([copy], { type: mime }))
}

export { readU16BE }
