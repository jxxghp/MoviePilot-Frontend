import { describe, expect, it } from 'vitest'
import { parseAudioEmbeddedMetadata, parseTotalBytesFromContentRange } from '@/utils/audioEmbeddedMetadata'

function concatBytes(...chunks: Uint8Array[]): Uint8Array {
  const total = chunks.reduce((sum, c) => sum + c.length, 0)
  const out = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    out.set(chunk, offset)
    offset += chunk.length
  }
  return out
}

function ascii(text: string): Uint8Array {
  return new TextEncoder().encode(text)
}

function u32be(value: number): Uint8Array {
  return new Uint8Array([(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff])
}

function u32le(value: number): Uint8Array {
  return new Uint8Array([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff, (value >>> 24) & 0xff])
}

function u24be(value: number): Uint8Array {
  return new Uint8Array([(value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff])
}

describe('audioEmbeddedMetadata', () => {
  it('extracts cover art, artist, album, and lyrics from FLAC VORBIS_COMMENT + PICTURE blocks', () => {
    const comments = ['TITLE=分裂', 'ARTIST=周杰伦', 'ALBUM=八度空間', 'LYRICS=[00:10.00]测试同步歌词']
    const commentPayload = concatBytes(
      u32le(0),
      u32le(comments.length),
      ...comments.flatMap(entry => {
        const bytes = ascii(entry)
        return [u32le(bytes.length), bytes]
      }),
    )
    const fakeJpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10])
    const mime = ascii('image/jpeg')
    const picturePayload = concatBytes(
      u32be(3), // front cover
      u32be(mime.length),
      mime,
      u32be(0),
      new Uint8Array(16),
      u32be(fakeJpeg.length),
      fakeJpeg,
    )

    const flac = concatBytes(
      ascii('fLaC'),
      new Uint8Array([4]),
      u24be(commentPayload.length),
      commentPayload,
      new Uint8Array([0x80 | 6]),
      u24be(picturePayload.length),
      picturePayload,
    )

    const parsed = parseAudioEmbeddedMetadata(flac)
    expect(parsed.title).toBe('分裂')
    expect(parsed.artist).toBe('周杰伦')
    expect(parsed.album).toBe('八度空間')
    expect(parsed.lyrics).toBe('[00:10.00]测试同步歌词')
    expect(parsed.coverMime).toBe('image/jpeg')
    expect(Array.from(parsed.coverBytes ?? [])).toEqual(Array.from(fakeJpeg))
  })

  it('extracts MP4/M4A covr artwork and ©lyr lyrics atoms', () => {
    const fourcc = (type: string) => Uint8Array.from(type, ch => ch.charCodeAt(0) & 0xff)
    const mp4Box = (type: string, body: Uint8Array) => concatBytes(u32be(8 + body.length), fourcc(type), body)
    const dataAtom = (dataType: number, payload: Uint8Array) =>
      mp4Box('data', concatBytes(u32be(dataType), u32be(0), payload))

    const fakePng = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a])
    const ilst = mp4Box(
      'ilst',
      concatBytes(
        mp4Box('covr', dataAtom(14, fakePng)),
        mp4Box('\u00a9lyr', dataAtom(1, ascii('[00:05.00]M4A歌词'))),
        mp4Box('\u00a9ART', dataAtom(1, ascii('周杰伦'))),
      ),
    )
    const meta = mp4Box('meta', concatBytes(u32be(0), ilst))
    const moov = mp4Box('moov', mp4Box('udta', meta))
    const ftyp = mp4Box('ftyp', ascii('M4A \x00\x00\x00\x00'))

    const parsed = parseAudioEmbeddedMetadata(concatBytes(ftyp, moov))
    expect(parsed.artist).toBe('周杰伦')
    expect(parsed.lyrics).toBe('[00:05.00]M4A歌词')
    expect(parsed.coverMime).toBe('image/png')
    expect(Array.from(parsed.coverBytes ?? [])).toEqual(Array.from(fakePng))
  })

  it('parses Content-Range total byte length cleanly', () => {
    expect(parseTotalBytesFromContentRange('bytes 0-524287/26366734')).toBe(26366734)
    expect(parseTotalBytesFromContentRange('bytes 0-100/*')).toBeNull()
    expect(parseTotalBytesFromContentRange(null)).toBeNull()
  })
})
