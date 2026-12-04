import { mp4MimeType } from './mse-stream';

/** An ISO BMFF box: 4-byte size, 4-character type, payload. */
function box(type: string, ...payload: number[][]): number[] {
  const body = payload.flat();
  const size = 8 + body.length;
  return [
    size >>> 24,
    (size >>> 16) & 255,
    (size >>> 8) & 255,
    size & 255,
    ...Array.from(type, (c) => c.charCodeAt(0)),
    ...body,
  ];
}

/** An MPEG-4 descriptor with a 4-byte (0x80-continued) length, as ffmpeg writes them. */
function desc(tag: number, ...payload: number[][]): number[] {
  const body = payload.flat();
  return [tag, 0x80, 0x80, 0x80, body.length, ...body];
}

const avcC = box('avcC', [1, 0x64, 0x00, 0x1f, 0xff]);

function esds(objectType: number, dsi: number[] | null): number[] {
  const decoderConfig = desc(
    0x04,
    [objectType, 0x15, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
    dsi === null ? [] : desc(0x05, dsi),
  );
  return box('esds', [0, 0, 0, 0], desc(0x03, [0, 1, 0], decoderConfig));
}

describe('mp4MimeType', () => {
  it('reads H.264 profile/level and AAC-LC from the init segment', () => {
    const init = new Uint8Array([
      ...box('ftyp', [0x69, 0x73, 0x6f, 0x35]),
      ...avcC,
      ...box('mp4a', [0, 0]),
      ...esds(0x40, [0x12, 0x10]),
    ]);
    expect(mp4MimeType(init)).toBe('video/mp4; codecs="avc1.64001F, mp4a.40.2"');
  });

  it('reports mp3 audio copied into the MP4', () => {
    const init = new Uint8Array([...avcC, ...box('mp4a', [0]), ...esds(0x6b, null)]);
    expect(mp4MimeType(init)).toBe('video/mp4; codecs="avc1.64001F, mp4a.6b"');
  });

  it('handles a video-only stream', () => {
    expect(mp4MimeType(new Uint8Array(avcC))).toBe('video/mp4; codecs="avc1.64001F"');
  });

  it('returns null without an H.264 track', () => {
    expect(mp4MimeType(new Uint8Array(box('ftyp', [0, 0, 0, 0])))).toBeNull();
  });
});
