/**
 * Incremental parser for server-sent events (the HTML "event stream" format),
 * as sent by ServerProjextX `POST /ai/chat`:
 *
 *   event: delta
 *   data: {"t":"Hel"}
 *
 *   : ping
 *
 * Feed it text chunks as they arrive, split anywhere (mid-line, mid-CRLF).
 * Each complete event (ended by a blank line) is passed to `onEvent` with
 * its `event` name (default `message`) and its `data` lines joined by "\n".
 * Comment lines (starting ":") are heartbeats and are skipped; an event with
 * no data line is dropped, as the spec says.
 */
export interface SseEvent {
  event: string;
  data: string;
}

export class SseParser {
  private buffer = '';
  private eventName = '';
  private dataLines: string[] = [];
  private pendingCR = false;

  constructor(private readonly onEvent: (event: SseEvent) => void) {}

  push(chunk: string): void {
    let text = chunk;
    // A CRLF split across two chunks: the CR already ended the line.
    if (this.pendingCR && text.startsWith('\n')) text = text.slice(1);
    this.pendingCR = false;
    this.buffer += text;

    let start = 0;
    for (let i = 0; i < this.buffer.length; i++) {
      const ch = this.buffer[i];
      if (ch !== '\n' && ch !== '\r') continue;
      const line = this.buffer.slice(start, i);
      if (ch === '\r') {
        if (i + 1 === this.buffer.length) this.pendingCR = true;
        else if (this.buffer[i + 1] === '\n') i++;
      }
      start = i + 1;
      this.processLine(line);
    }
    this.buffer = this.buffer.slice(start);
  }

  /** End of stream: a final event without its blank line is dropped, per spec. */
  end(): void {
    this.buffer = '';
    this.eventName = '';
    this.dataLines = [];
    this.pendingCR = false;
  }

  private processLine(line: string): void {
    if (line === '') {
      if (this.dataLines.length > 0) {
        this.onEvent({ event: this.eventName || 'message', data: this.dataLines.join('\n') });
      }
      this.eventName = '';
      this.dataLines = [];
      return;
    }
    if (line.startsWith(':')) return;
    const colon = line.indexOf(':');
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? '' : line.slice(colon + 1);
    if (value.startsWith(' ')) value = value.slice(1);
    if (field === 'event') this.eventName = value;
    else if (field === 'data') this.dataLines.push(value);
    // `id` and `retry` aren't used by this server.
  }
}
