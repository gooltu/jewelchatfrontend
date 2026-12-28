/**
 * Jewel AI types: the ServerProjextX `/ai/*` API shapes (CLAUDE.md "Jewel
 * AI"), and the device-only thread tables (migration 011).
 *
 * Wording rule: the user never sees tokens or money. Chat models count
 * "answers". "AI credits" is only a category name, never next to a number.
 */

/** `auto` or a catalog model key (`llama`, `deepseek`, …). */
export type AiModelChoice = 'auto' | string;

export type AiPurpose = 'thread' | 'private_ask' | 'catch_up' | 'group_ask';

/** GET /ai/models entry. */
export interface AiModel {
  key: string;
  name: string;
  maker: string;
  kind: 'chat' | 'image' | 'video' | 'audio' | string;
  /** `fast` = open weights, used by Auto; `smart` = closed, only when picked. */
  tier: 'fast' | 'smart' | string;
  /** What one unit is: `answer` for chat. */
  unit: string;
  available: boolean;
}

export interface AiLot {
  units: number;
  /** ISO time. */
  expiresAt: string;
}

/** GET /ai/wallet → `models[]`: one entry per model with a usable balance or a live hold. */
export interface AiModelBalance {
  key: string;
  unit: string;
  units: number;
  heldUnits: number;
  /** Soonest expiry first. */
  lots: AiLot[];
}

export interface AiWallet {
  models: AiModelBalance[];
  /** The Fast chat models Auto would spend, in order. */
  autoOrder: string[];
}

/** GET /ai/wallet/history entry. */
export interface AiLedgerEntry {
  /** Also the `before` cursor of the next page. */
  id: number;
  modelKey: string;
  /** Positive = credited (grant, refund), negative = used or lost. */
  delta: number;
  reason: 'grant' | 'spend' | 'refund' | 'expire' | 'revoke' | string;
  purpose: AiPurpose | null;
  createdAt: string;
}

export interface AiHold {
  holdId: string;
  model: string;
  units: number;
  expiresAt: string;
}

/** One `{sender, text}` line of chat context sent with private_ask / catch_up / group_ask. */
export interface AiContextLine {
  sender: string;
  text: string;
}

export interface AiTurn {
  role: 'user' | 'assistant';
  content: string;
}

/** The body of POST /ai/chat. */
export type AiChatRequest = {
  requestId: string;
  model: AiModelChoice;
} & (
  | { purpose: 'thread'; messages: AiTurn[] }
  | { purpose: 'private_ask'; question: string; context: { quoted: AiContextLine; messages?: AiContextLine[] } }
  | { purpose: 'catch_up'; question?: string; context: { messages: AiContextLine[] } }
  | { purpose: 'group_ask'; holdId: string; question: string; context: { messages: AiContextLine[] } }
);

/** The SSE events of POST /ai/chat, in order: meta, delta…, then done or error. */
export type AiStreamEvent =
  | { type: 'meta'; requestId: string; model: string; units: number }
  | { type: 'delta'; t: string }
  | { type: 'done'; model: string; spent: number; balance: AiModelBalance[] }
  | { type: 'error'; code: string; refunded: boolean };

export type AiMessageStatus = 'done' | 'streaming' | 'failed' | 'cancelled';

/** `AiThread` row. */
export interface AiThread {
  _ID: number;
  OWNER_USER_ID: string;
  TITLE: string;
  MODEL_CHOICE: AiModelChoice;
  IS_PINNED: number;
  CREATED_TIME: number;
  UPDATED_TIME: number;
  LAST_PREVIEW: string | null;
}

/** `AiMessage` row. */
export interface AiMessage {
  _ID: number;
  THREAD_ID: number;
  ROLE: 'user' | 'assistant';
  TEXT: string;
  /** The model that answered (assistant rows), once known. */
  MODEL: string | null;
  /** What was picked when it was asked: `auto` or a key. */
  MODEL_CHOICE: AiModelChoice | null;
  STATUS: AiMessageStatus;
  /** Why an answer failed (server code), for failed/cancelled rows. */
  ERROR_CODE: string | null;
  CREATED_TIME: number;
}
