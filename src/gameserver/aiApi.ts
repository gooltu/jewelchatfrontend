import { isAxiosError } from 'axios';
import { gameserverClient } from './client';
import type { AiHold, AiHoldPurpose, AiLedgerEntry, AiModel, AiModelBalance, AiModelChoice, AiWallet } from '../types/ai';

/**
 * Jewel AI REST calls (ServerProjextX `routes/ai.js`, CLAUDE.md "Jewel AI").
 * Every `/ai/*` route needs the JWT and App Check (client.ts adds both). The
 * answer stream itself is gameserver/aiStream.ts.
 */

/**
 * A refused Jewel AI request: the HTTP status and the server's `code`
 * (`no_balance`, `in_flight`, `busy`, `resting`, `rate_limited`, `too_long`,
 * `ai_disabled`, `hold_not_found`, …). `status` 0 = no answer (offline).
 * `extra` carries the rest of the body, e.g. `smartModels` on `no_balance`.
 */
export class AiRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly extra: Record<string, unknown> = {},
  ) {
    super(message);
    this.name = 'AiRequestError';
  }
}

/** Turns a JSON error body (`{error: true, code, message, …}`) into an AiRequestError. */
export function aiErrorFromBody(status: number, body: unknown): AiRequestError {
  const b = body && typeof body === 'object' ? (body as Record<string, unknown>) : {};
  const { code, message, error: _error, ...extra } = b;
  return new AiRequestError(
    status,
    typeof code === 'string' ? code : status === 0 ? 'network' : `http_${status}`,
    typeof message === 'string' ? message : 'Jewel AI request failed',
    extra,
  );
}

function toAiError(err: unknown): AiRequestError {
  if (err instanceof AiRequestError) return err;
  if (isAxiosError(err)) {
    if (err.response) return aiErrorFromBody(err.response.status, err.response.data);
    return new AiRequestError(0, 'network', err.message);
  }
  return new AiRequestError(0, 'network', err instanceof Error ? err.message : String(err));
}

async function call<T>(run: () => Promise<{ data: T }>): Promise<T> {
  try {
    const { data } = await run();
    const d = data as unknown as { error?: boolean };
    if (d && d.error) throw aiErrorFromBody(200, data);
    return data;
  } catch (err) {
    throw toAiError(err);
  }
}

/** GET /ai/models: the catalog. Throws AiRequestError `ai_disabled` (503) when Jewel AI is off. */
export async function getAiModels(): Promise<AiModel[]> {
  const data = await call(() => gameserverClient.get<{ models?: AiModel[] }>('/ai/models'));
  return Array.isArray(data.models) ? data.models : [];
}

/** GET /ai/wallet. */
export async function getAiWallet(): Promise<AiWallet> {
  const data = await call(() => gameserverClient.get<Partial<AiWallet>>('/ai/wallet'));
  return {
    models: Array.isArray(data.models) ? data.models : [],
    autoOrder: Array.isArray(data.autoOrder) ? data.autoOrder : [],
  };
}

export interface AiHistoryPage {
  entries: AiLedgerEntry[];
  hasMore: boolean;
}

/** GET /ai/wallet/history?before=&limit=: newest first; pass the last id as `before`. */
export async function getAiWalletHistory(before?: number): Promise<AiHistoryPage> {
  const data = await call(() =>
    gameserverClient.get<{ entries?: AiLedgerEntry[]; hasMore?: boolean }>('/ai/wallet/history', {
      params: before !== undefined ? { before } : undefined,
    }),
  );
  return { entries: Array.isArray(data.entries) ? data.entries : [], hasMore: data.hasMore === true };
}

/** POST /ai/holds: holds 1 answer for a group or 1:1 ask (5 minutes). 402 `no_balance` when there's none. */
export async function createAiHold(
  requestId: string,
  model: AiModelChoice,
  purpose: AiHoldPurpose,
): Promise<AiHold> {
  return call(() => gameserverClient.post<AiHold>('/ai/holds', { requestId, purpose, model }));
}

/** DELETE /ai/holds/:id: the asker backed out; the answer goes back. Returns the new balances. */
export async function cancelAiHold(holdId: string): Promise<AiModelBalance[]> {
  const data = await call(() =>
    gameserverClient.delete<{ balance?: AiModelBalance[] }>(`/ai/holds/${encodeURIComponent(holdId)}`),
  );
  return Array.isArray(data.balance) ? data.balance : [];
}

/**
 * POST /ai/documents/url: a 5-minute GET URL for a Jewel AI document's
 * `page` (the HTML) or `source` (its Markdown). Any signed-in user who has
 * the prefix may ask (like chat media). 400 `bad_input` for a bad prefix.
 */
export async function getAiDocumentUrl(prefix: string, file: 'page' | 'source'): Promise<string> {
  const data = await call(() => gameserverClient.post<{ url?: string }>('/ai/documents/url', { prefix, file }));
  if (typeof data.url !== 'string' || !data.url) throw new AiRequestError(200, 'bad_response', 'No URL');
  return data.url;
}
