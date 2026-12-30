import { SseParser, type SseEvent } from './sseParser';

function collect(chunks: string[]): SseEvent[] {
  const out: SseEvent[] = [];
  const parser = new SseParser((e) => out.push(e));
  chunks.forEach((c) => parser.push(c));
  parser.end();
  return out;
}

describe('SseParser', () => {
  it('parses named events ended by a blank line', () => {
    expect(collect(['event: meta\ndata: {"model":"llama"}\n\nevent: delta\ndata: {"t":"Hi"}\n\n'])).toEqual([
      { event: 'meta', data: '{"model":"llama"}' },
      { event: 'delta', data: '{"t":"Hi"}' },
    ]);
  });

  it('handles chunks split mid-line and mid-CRLF', () => {
    expect(collect(['event: del', 'ta\r', '\ndata: {"t"', ':"a"}\r\n\r', '\n'])).toEqual([
      { event: 'delta', data: '{"t":"a"}' },
    ]);
  });

  it('accepts bare CR line ends', () => {
    expect(collect(['event: done\rdata: {}\r\r'])).toEqual([{ event: 'done', data: '{}' }]);
  });

  it('skips comment heartbeats and events with no data', () => {
    expect(collect([': ping\n\nevent: meta\n\ndata: x\n\n'])).toEqual([{ event: 'message', data: 'x' }]);
  });

  it('joins multi-line data with newlines and strips one leading space', () => {
    expect(collect(['data:a\ndata:  b\n\n'])).toEqual([{ event: 'message', data: 'a\n b' }]);
  });

  it('drops an event whose blank line never came', () => {
    expect(collect(['event: delta\ndata: {"t":"x"}\n'])).toEqual([]);
  });
});
