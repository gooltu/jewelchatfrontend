import { fetch } from 'expo/fetch';
import { notifyUnauthorized, refreshAccessTokenForStream } from './client';
import { AiRequestError } from './aiApi';
import { streamAiChat } from './aiStream';
import type { AiChatRequest, AiStreamEvent } from '../types/ai';

jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
jest.mock('../config/env', () => ({ env: { gameserverUrl: 'https://api.test/' } }));
jest.mock('./client', () => ({
  authHeadersFor: jest.fn(async (_path: string, token?: string | null) => ({ Authorization: `Bearer ${token ?? 'old'}` })),
  refreshAccessTokenForStream: jest.fn(),
  notifyUnauthorized: jest.fn(),
  gameserverClient: { get: jest.fn(), post: jest.fn(), delete: jest.fn() },
}));

const fetchMock = fetch as unknown as jest.Mock;
const BODY: AiChatRequest = { purpose: 'thread', requestId: 'req_123456789', model: 'auto', messages: [{ role: 'user', content: 'Hi' }] };

function sse(chunks: string[], { failAfter }: { failAfter?: number } = {}) {
  const encoder = new TextEncoder();
  let i = 0;
  const reader = {
    read: jest.fn(async () => {
      if (failAfter !== undefined && i >= failAfter) throw new Error('socket closed');
      if (i >= chunks.length) return { done: true, value: undefined };
      return { done: false, value: encoder.encode(chunks[i++]) };
    }),
    cancel: jest.fn(async () => undefined),
  };
  return {
    status: 200,
    ok: true,
    headers: { get: () => 'text/event-stream; charset=utf-8' },
    json: async () => null,
    body: { getReader: () => reader },
    reader,
  };
}

function json(status: number, body: unknown) {
  return { status, ok: status < 400, headers: { get: () => 'application/json' }, json: async () => body, body: null };
}

async function run(signal = new AbortController().signal) {
  const events: AiStreamEvent[] = [];
  await streamAiChat(BODY, { signal, onEvent: (e) => events.push(e) });
  return events;
}

beforeEach(() => {
  fetchMock.mockReset();
  (refreshAccessTokenForStream as jest.Mock).mockReset();
  (notifyUnauthorized as jest.Mock).mockReset();
});

describe('streamAiChat', () => {
  it('posts the request and passes meta, deltas and done in order', async () => {
    fetchMock.mockResolvedValue(
      sse([
        'event: meta\ndata: {"requestId":"req_123456789","model":"llama","units":1}\n\n: ping\n\n',
        'event: delta\ndata: {"t":"Hel"}\n\nevent: del',
        'ta\ndata: {"t":"lo"}\n\n',
        'event: done\ndata: {"model":"llama","spent":1,"balance":[{"key":"llama","units":9}]}\n\n',
      ]),
    );
    await expect(run()).resolves.toEqual([
      { type: 'meta', requestId: 'req_123456789', model: 'llama', units: 1 },
      { type: 'delta', t: 'Hel' },
      { type: 'delta', t: 'lo' },
      { type: 'done', model: 'llama', spent: 1, balance: [{ key: 'llama', units: 9 }] },
    ]);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('https://api.test/ai/chat');
    expect(init.method).toBe('POST');
    expect(init.headers).toMatchObject({ Accept: 'text/event-stream', Authorization: 'Bearer old' });
    expect(JSON.parse(init.body)).toEqual(BODY);
  });

  it('passes the document events', async () => {
    const prefix = 'uploads/aidocs/7/0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8/';
    fetchMock.mockResolvedValue(
      sse([
        'event: meta\ndata: {"model":"llama"}\n\n',
        'event: document\ndata: {"kind":"study","size":"long","title":"Notes","outline":["A","B"]}\n\n',
        `event: document_start\ndata: {"docId":"d","prefix":"${prefix}","size":"long","units":3}\n\n`,
        'event: document_progress\ndata: {"section":2,"of":null}\n\n',
        `event: document_done\ndata: {"docId":"d","prefix":"${prefix}","status":"partial","size":"short","units":1,"sections":2,"charts":0}\n\n`,
        'event: document_failed\ndata: {"code":"store_failed","refunded":true}\n\n',
        'event: document_skipped\ndata: {"reason":"balance","needed":2}\n\n',
        'event: done\ndata: {"model":"llama","spent":2,"balance":[]}\n\n',
      ]),
    );
    const events = await run();
    expect(events.slice(1, -1)).toEqual([
      { type: 'document', kind: 'study', size: 'long', title: 'Notes', outline: ['A', 'B'] },
      { type: 'document_start', docId: 'd', prefix, size: 'long', units: 3 },
      { type: 'document_progress', section: 2, of: null },
      { type: 'document_done', docId: 'd', prefix, status: 'partial', size: 'short', units: 1, sections: 2, charts: 0 },
      { type: 'document_failed', code: 'store_failed' },
      { type: 'document_skipped', needed: 2 },
    ]);
  });

  it('ends at an error event and reports the refund', async () => {
    fetchMock.mockResolvedValue(sse(['event: meta\ndata: {"model":"llama"}\n\nevent: error\ndata: {"code":"busy","refunded":true}\n\n']));
    const events = await run();
    expect(events.at(-1)).toEqual({ type: 'error', code: 'busy', refunded: true });
  });

  it.each([
    [402, { error: true, code: 'no_balance', model: 'llama', smartModels: [] }, 'no_balance'],
    [409, { error: true, code: 'in_flight' }, 'in_flight'],
    [503, { error: true, code: 'resting' }, 'resting'],
    [429, { error: true, code: 'rate_limited' }, 'rate_limited'],
  ])('throws the server code for a %i refusal', async (status, body, code) => {
    fetchMock.mockResolvedValue(json(status, body));
    const err = await run().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AiRequestError);
    expect(err).toMatchObject({ status, code });
  });

  it('keeps the no_balance details', async () => {
    fetchMock.mockResolvedValue(json(402, { error: true, code: 'no_balance', model: 'llama', smartModels: ['claude'] }));
    await expect(run()).rejects.toMatchObject({ extra: { model: 'llama', smartModels: ['claude'] } });
  });

  it('refreshes the token once on a 401 and retries', async () => {
    (refreshAccessTokenForStream as jest.Mock).mockResolvedValue('fresh');
    fetchMock
      .mockResolvedValueOnce(json(401, {}))
      .mockResolvedValueOnce(sse(['event: done\ndata: {"model":"llama","spent":1}\n\n']));
    await expect(run()).resolves.toHaveLength(1);
    expect(fetchMock.mock.calls[1][1].headers.Authorization).toBe('Bearer fresh');
    expect(notifyUnauthorized).not.toHaveBeenCalled();
  });

  it('signs out when the refresh fails', async () => {
    (refreshAccessTokenForStream as jest.Mock).mockResolvedValue(null);
    fetchMock.mockResolvedValue(json(401, {}));
    await expect(run()).rejects.toMatchObject({ status: 401, code: 'unauthorized' });
    expect(notifyUnauthorized).toHaveBeenCalled();
  });

  it('is interrupted when the stream ends without done or error', async () => {
    fetchMock.mockResolvedValue(sse(['event: delta\ndata: {"t":"Hel"}\n\n']));
    await expect(run()).rejects.toMatchObject({ code: 'interrupted' });
  });

  it('is interrupted when the connection drops mid-answer', async () => {
    fetchMock.mockResolvedValue(sse(['event: delta\ndata: {"t":"Hel"}\n\n'], { failAfter: 1 }));
    await expect(run()).rejects.toMatchObject({ code: 'interrupted' });
  });

  it('rethrows the abort itself when cancelled', async () => {
    const controller = new AbortController();
    const abortError = new Error('Aborted');
    fetchMock.mockImplementation(async () => {
      controller.abort();
      throw abortError;
    });
    await expect(run(controller.signal)).rejects.toBe(abortError);
  });

  it('turns a network failure into code network', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));
    await expect(run()).rejects.toMatchObject({ status: 0, code: 'network' });
  });
});
