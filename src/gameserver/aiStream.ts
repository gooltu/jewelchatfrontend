import { fetch } from 'expo/fetch';
import { env } from '../config/env';
import { authHeadersFor, notifyUnauthorized, refreshAccessTokenForStream } from './client';
import { AiRequestError, aiErrorFromBody } from './aiApi';
import { SseParser } from '../utils/sseParser';
import type { AiChatRequest, AiDocKind, AiModelBalance, AiStreamEvent } from '../types/ai';

/**
 * POST /ai/chat as a stream of server-sent events. React Native's built-in
 * fetch can't read a body as it arrives, and axios buffers it, so this uses
 * `expo/fetch`, which streams on iOS and Android.
 *
 * - Same headers as gameserverClient (Authorization, App Check), and one
 *   token refresh + retry on a 401.
 * - A refusal before streaming (402 no_balance, 409 in_flight, 503 busy, …)
 *   throws AiRequestError with the server's code.
 * - Events go to `onEvent` in order: meta, delta…, then done or error (an
 *   answer that becomes a document adds the `document*` events before done). The
 *   promise resolves after done/error. A stream that ends without either
 *   throws AiRequestError `interrupted`.
 * - Aborting `signal` closes the connection, which cancels the answer on the
 *   server (refunded if it was early). The promise then rejects with the
 *   abort error; callers check `signal.aborted`.
 */
const PATH = '/ai/chat';

function chatUrl(): string {
  return `${env.gameserverUrl.replace(/\/+$/, '')}${PATH}`;
}

function parseEvent(event: string, data: string): AiStreamEvent | null {
  let payload: Record<string, unknown>;
  try {
    payload = JSON.parse(data) as Record<string, unknown>;
  } catch {
    return null;
  }
  switch (event) {
    case 'meta':
      return {
        type: 'meta',
        requestId: String(payload.requestId ?? ''),
        model: String(payload.model ?? ''),
        units: Number(payload.units ?? 1),
      };
    case 'delta':
      return typeof payload.t === 'string' ? { type: 'delta', t: payload.t } : null;
    case 'done':
      return {
        type: 'done',
        model: String(payload.model ?? ''),
        spent: Number(payload.spent ?? 0),
        balance: Array.isArray(payload.balance) ? (payload.balance as AiModelBalance[]) : [],
      };
    case 'document':
      return {
        type: 'document',
        kind: String(payload.kind ?? 'report') as AiDocKind,
        size: payload.size === 'long' ? 'long' : 'short',
        title: String(payload.title ?? ''),
        outline: Array.isArray(payload.outline) ? payload.outline.map(String) : [],
      };
    case 'document_start':
      return {
        type: 'document_start',
        docId: String(payload.docId ?? ''),
        prefix: String(payload.prefix ?? ''),
        size: payload.size === 'long' ? 'long' : 'short',
        units: Number(payload.units ?? 0),
      };
    case 'document_progress':
      return {
        type: 'document_progress',
        section: Number(payload.section ?? 0),
        of: payload.of == null ? null : Number(payload.of),
      };
    case 'document_done':
      return {
        type: 'document_done',
        docId: String(payload.docId ?? ''),
        prefix: String(payload.prefix ?? ''),
        status: payload.status === 'partial' ? 'partial' : 'done',
        size: payload.size === 'long' ? 'long' : 'short',
        units: Number(payload.units ?? 0),
        sections: Number(payload.sections ?? 0),
        charts: Number(payload.charts ?? 0),
      };
    case 'document_failed':
      return { type: 'document_failed', code: typeof payload.code === 'string' ? payload.code : 'error' };
    case 'document_skipped':
      return { type: 'document_skipped', needed: Number(payload.needed ?? 0) };
    case 'error':
      return {
        type: 'error',
        code: typeof payload.code === 'string' ? payload.code : 'error',
        refunded: payload.refunded === true,
      };
    default:
      return null;
  }
}

async function post(body: AiChatRequest, signal: AbortSignal, accessToken?: string | null) {
  const headers = {
    'Content-Type': 'application/json',
    Accept: 'text/event-stream',
    'Cache-Control': 'no-cache',
    ...(await authHeadersFor(PATH, accessToken)),
  };
  return fetch(chatUrl(), { method: 'POST', headers, body: JSON.stringify(body), signal });
}

async function readJson(response: { json: () => Promise<unknown> }): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

export async function streamAiChat(
  body: AiChatRequest,
  options: { signal: AbortSignal; onEvent: (event: AiStreamEvent) => void },
): Promise<void> {
  let response;
  try {
    response = await post(body, options.signal);
    if (response.status === 401) {
      const fresh = await refreshAccessTokenForStream();
      if (!fresh) {
        notifyUnauthorized();
        throw new AiRequestError(401, 'unauthorized', 'Signed out');
      }
      response = await post(body, options.signal, fresh);
      if (response.status === 401) {
        notifyUnauthorized();
        throw new AiRequestError(401, 'unauthorized', 'Signed out');
      }
    }
  } catch (err) {
    if (err instanceof AiRequestError || options.signal.aborted) throw err;
    throw new AiRequestError(0, 'network', err instanceof Error ? err.message : String(err));
  }

  if (!response.ok) {
    throw aiErrorFromBody(response.status, await readJson(response));
  }
  const contentType = response.headers.get('content-type') ?? '';
  if (!contentType.includes('text/event-stream')) {
    // A 200 JSON body means the request was refused anyway.
    throw aiErrorFromBody(response.status, await readJson(response));
  }
  if (!response.body) throw new AiRequestError(0, 'network', 'No response body');

  let finished = false;
  const parser = new SseParser(({ event, data }) => {
    if (finished) return;
    const parsed = parseEvent(event, data);
    if (!parsed) return;
    if (parsed.type === 'done' || parsed.type === 'error') finished = true;
    options.onEvent(parsed);
  });

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  try {
    while (!finished) {
      const { value, done } = await reader.read();
      if (done) break;
      if (value) parser.push(decoder.decode(value, { stream: true }));
    }
    // Flush a last event whose blank line never came.
    parser.push(`${decoder.decode()}\n\n`);
  } catch (err) {
    if (options.signal.aborted) throw err;
    if (!finished) throw new AiRequestError(0, 'interrupted', err instanceof Error ? err.message : String(err));
  } finally {
    parser.end();
    if (finished) {
      // Release the connection; the server has already ended the response.
      reader.cancel().catch(() => undefined);
    }
  }
  if (!finished) throw new AiRequestError(0, 'interrupted', 'The answer stopped before it finished');
}
