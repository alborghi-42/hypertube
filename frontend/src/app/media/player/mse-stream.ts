/**
 * Streams a fragmented MP4 (the server's on-the-fly conversions and downscaled renditions)
 * into a <video> through the Media Source Extensions API: the player fetches the bytes
 * itself and appends them to a SourceBuffer, instead of handing the URL to the element.
 * This gives the app control of buffering: it reads ahead at most MAX_AHEAD seconds and
 * frees what was played long ago, so a long film never fills the browser's buffer quota.
 */

/** Stop reading the network once this many seconds are buffered ahead of the playhead. */
const MAX_AHEAD = 90;
/** Keep this many already-played seconds (short backward seeks stay local). */
const KEEP_BEHIND = 30;
/** Bytes gathered before reading the codecs (the init segment is a few KB). */
const INIT_PEEK_BYTES = 64 * 1024;

/** True when this browser can play fragmented MP4 through Media Source Extensions. */
export function mseSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.MediaSource !== 'undefined' &&
    MediaSource.isTypeSupported('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')
  );
}

function hex2(n: number): string {
  return n.toString(16).padStart(2, '0').toUpperCase();
}

/** Index of a 4-character box type in data, -1 if absent. */
function findBox(data: Uint8Array, type: string, from = 0): number {
  const [a, b, c, d] = Array.from(type, (ch) => ch.charCodeAt(0));
  for (let i = from; i + 3 < data.length; i++) {
    if (data[i] === a && data[i + 1] === b && data[i + 2] === c && data[i + 3] === d) {
      return i;
    }
  }
  return -1;
}

/** Reads an MPEG-4 descriptor header at i: [tag, payload start, payload length]. */
function descriptor(data: Uint8Array, i: number): [number, number, number] | null {
  if (i >= data.length) {
    return null;
  }
  const tag = data[i];
  let len = 0;
  let p = i + 1;
  for (let n = 0; n < 4 && p < data.length; n++, p++) {
    len = (len << 7) | (data[p] & 0x7f);
    if ((data[p] & 0x80) === 0) {
      p++;
      return [tag, p, len];
    }
  }
  return null;
}

/** RFC 6381 codec of the audio track ("mp4a.40.2" for AAC-LC), from its esds box. */
function audioCodec(data: Uint8Array): string | null {
  if (findBox(data, 'mp4a') < 0) {
    return null;
  }
  const esds = findBox(data, 'esds');
  if (esds < 0) {
    return 'mp4a.40.2';
  }
  // esds: type(4) version+flags(4), then ES_Descriptor (tag 3).
  const es = descriptor(data, esds + 8);
  if (es === null || es[0] !== 0x03) {
    return 'mp4a.40.2';
  }
  let p = es[1];
  const flags = data[p + 2];
  p += 3; // ES_ID(2) + flags(1)
  if (flags & 0x80) p += 2; // dependsOn_ES_ID
  if (flags & 0x40) p += 1 + data[p]; // URL
  if (flags & 0x20) p += 2; // OCR_ES_Id
  const dc = descriptor(data, p);
  if (dc === null || dc[0] !== 0x04) {
    return 'mp4a.40.2';
  }
  const objectType = data[dc[1]];
  if (objectType !== 0x40) {
    // MPEG-1/2 audio (mp3 copied into the MP4).
    return `mp4a.${objectType.toString(16)}`;
  }
  // DecoderConfigDescriptor: objectType(1) streamType(1) bufferSize(3) max(4) avg(4).
  const dsi = descriptor(data, dc[1] + 13);
  if (dsi === null || dsi[0] !== 0x05) {
    return 'mp4a.40.2';
  }
  return `mp4a.40.${data[dsi[1]] >> 3}`;
}

/**
 * The MIME type with codecs of a fragmented MP4 init segment, e.g.
 * `video/mp4; codecs="avc1.64001F, mp4a.40.2"`; null when it has no H.264 track.
 */
export function mp4MimeType(init: Uint8Array): string | null {
  const avcC = findBox(init, 'avcC');
  if (avcC < 0 || avcC + 7 >= init.length) {
    return null;
  }
  // avcC payload: configurationVersion, AVCProfileIndication, profile_compatibility, level.
  const video = `avc1.${hex2(init[avcC + 5])}${hex2(init[avcC + 6])}${hex2(init[avcC + 7])}`;
  const audio = audioCodec(init);
  return `video/mp4; codecs="${audio === null ? video : `${video}, ${audio}`}"`;
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.length;
  }
  return out;
}

export interface MseCallbacks {
  /** The stream could not be fetched (typically 503: every conversion slot is busy). */
  failed(): void;
  /** MSE cannot play this stream (unknown codec): play the URL natively instead. */
  fallback(): void;
}

/** One stream URL attached to one <video> through a MediaSource; dispose() detaches it. */
export class MseStream {
  private readonly abort = new AbortController();
  private readonly source = new MediaSource();
  private readonly objectUrl = URL.createObjectURL(this.source);
  private buffer: SourceBuffer | null = null;
  private disposed = false;
  /** Data appended before the timeline check (see rebase); null once it is decided. */
  private early: Uint8Array[] | null = [];

  constructor(
    private readonly video: HTMLVideoElement,
    private readonly url: string,
    /** Where the stream starts on the film's timeline (`?t=`), 0 from the beginning. */
    private readonly startAt: number,
    /** Film length (s, 0 = unknown): sets the seek bar so a seek can land past the buffer. */
    private readonly duration: number,
    private readonly callbacks: MseCallbacks,
  ) {
    this.source.addEventListener('sourceopen', () => void this.run(), { once: true });
    video.src = this.objectUrl;
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.abort.abort();
    URL.revokeObjectURL(this.objectUrl);
  }

  private async run(): Promise<void> {
    if (this.duration > 0) {
      this.source.duration = this.duration;
    }
    let response: Response;
    try {
      response = await fetch(this.url, { signal: this.abort.signal, credentials: 'same-origin' });
    } catch {
      if (!this.disposed) this.callbacks.failed();
      return;
    }
    if (!response.ok || response.body === null) {
      if (!this.disposed) this.callbacks.failed();
      return;
    }
    const reader = response.body.getReader();
    try {
      const pending: Uint8Array[] = [];
      let pendingBytes = 0;
      while (!this.disposed) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (this.buffer === null) {
          pending.push(value);
          pendingBytes += value.length;
          if (pendingBytes < INIT_PEEK_BYTES && findBox(concat(pending), 'moof') < 0) {
            continue;
          }
          const head = concat(pending);
          pending.length = 0;
          if (!this.openBuffer(head)) {
            await reader.cancel();
            return;
          }
          await this.append(head);
          await this.rebase();
          continue;
        }
        await this.waitForRoom();
        await this.append(value);
        await this.rebase();
      }
      if (!this.disposed && pending.length > 0 && this.buffer === null) {
        const head = concat(pending);
        if (this.openBuffer(head)) await this.append(head);
      }
      if (!this.disposed && this.source.readyState === 'open') {
        await this.idle();
        this.source.endOfStream();
      }
    } catch {
      // Aborted by dispose() (a seek or a new stream), or the element went away.
      if (!this.disposed) this.callbacks.failed();
    }
  }

  /** Creates the SourceBuffer for the codecs of the init segment; false = fall back. */
  private openBuffer(head: Uint8Array): boolean {
    const mime = mp4MimeType(head);
    if (mime === null || !MediaSource.isTypeSupported(mime)) {
      this.dispose();
      this.callbacks.fallback();
      return false;
    }
    this.buffer = this.source.addSourceBuffer(mime);
    return true;
  }

  /**
   * The server's `?t=` streams restart their timestamps at 0. Moves them onto the film's
   * timeline (SourceBuffer.timestampOffset) so the seek bar, currentTime and subtitle cues
   * all show film time. Skipped if the stream already carries absolute timestamps.
   */
  private async rebase(): Promise<void> {
    const b = this.buffer;
    const early = this.early;
    if (b === null || early === null || b.buffered.length === 0) {
      return; // decided already, or nothing playable appended yet
    }
    this.early = null;
    if (this.startAt > 0 && b.buffered.start(0) < this.startAt - 2) {
      await this.idle();
      b.remove(0, b.buffered.end(b.buffered.length - 1) + 1);
      await this.idle();
      b.abort(); // back to a segment boundary: the offset cannot change mid-segment
      b.timestampOffset = this.startAt;
      for (const chunk of early) {
        await this.append(chunk);
      }
    }
    this.placePlayhead();
  }

  /**
   * Starts playing where the data begins: a `?t=` stream keeps the film's timestamps, and
   * even a stream from 0 can start a few frames late (a gap the element would stall on).
   */
  private placePlayhead(): void {
    const b = this.buffer?.buffered;
    if (b !== undefined && b.length > 0 && this.video.currentTime < b.start(0)) {
      this.video.currentTime = b.start(0);
    }
  }

  private idle(): Promise<void> {
    const b = this.buffer;
    if (b === null || !b.updating) {
      return Promise.resolve();
    }
    return new Promise((resolve) =>
      b.addEventListener('updateend', () => resolve(), { once: true }),
    );
  }

  private async append(data: Uint8Array): Promise<void> {
    const b = this.buffer;
    if (b === null) {
      return;
    }
    await this.idle();
    this.early?.push(data);
    try {
      b.appendBuffer(data as BufferSource);
    } catch (e) {
      if ((e as DOMException).name !== 'QuotaExceededError') {
        throw e;
      }
      // Buffer full: free what was played, wait for playback to make room, then retry.
      await this.evict(KEEP_BEHIND / 3);
      await this.waitForRoom(MAX_AHEAD / 3);
      await this.idle();
      b.appendBuffer(data as BufferSource);
    }
    await this.idle();
  }

  /** Seconds buffered after the playhead. */
  private ahead(): number {
    const b = this.buffer?.buffered;
    const t = this.video.currentTime;
    if (b === undefined) {
      return 0;
    }
    for (let i = 0; i < b.length; i++) {
      if (t >= b.start(i) - 0.5 && t <= b.end(i)) {
        return b.end(i) - t;
      }
    }
    return 0;
  }

  /** Removes data more than keep seconds behind the playhead. */
  private async evict(keep = KEEP_BEHIND): Promise<void> {
    const b = this.buffer;
    const end = this.video.currentTime - keep;
    if (b === null || b.buffered.length === 0 || end <= b.buffered.start(0)) {
      return;
    }
    await this.idle();
    b.remove(0, end);
    await this.idle();
  }

  /** Backpressure: stop reading the network while enough is buffered ahead. */
  private async waitForRoom(limit = MAX_AHEAD): Promise<void> {
    while (!this.disposed && this.ahead() > limit) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    await this.evict();
  }
}
