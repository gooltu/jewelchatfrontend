/**
 * Jewel AI types: the ServerProjextX `/ai/*` API shapes (CLAUDE.md "Jewel
 * AI"), and the device-only thread tables (migration 011).
 *
 * Wording rule: the user never sees tokens or money. Chat models count
 * "answers". "AI credits" is only a category name, never next to a number.
 */

/** `auto` or a catalog model key (`llama`, `deepseek`, …). */
export type AiModelChoice = 'auto' | string;

export type AiPurpose = 'thread' | 'private_ask' | 'catch_up' | 'group_ask' | 'direct_ask';
/** Asks shared in a chat, which hold 1 answer first: a group, or a 1:1 chat (`direct_ask`). */
export type AiHoldPurpose = 'group_ask' | 'direct_ask';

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

/** One `{sender, text}` line of chat context sent with private_ask / catch_up / group_ask / direct_ask. */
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
  | { purpose: AiHoldPurpose; holdId: string; question: string; context: { messages: AiContextLine[] } }
);

/** What a Jewel AI document is (the server's `@document` kinds). */
export type AiDocKind = 'report' | 'study' | 'letter' | 'data' | 'guide';
export type AiDocSize = 'short' | 'long';
/** writing → done | partial (kept, unfinished) | failed (extra answers given back). */
export type AiDocStatus = 'writing' | 'done' | 'partial' | 'failed';

/**
 * A Jewel AI document (ServerProjextX CLAUDE.md "Jewel AI documents"): a page
 * in S3 under `prefix` (`uploads/aidocs/<userId>/<docId>/`), opened in
 * AiDocumentScreen. Stored as JSON on its AiMessage row (`DOCUMENT`) and on a
 * chat message that carries one (`ChatMessage.AI_DOCUMENT`).
 */
export interface AiDocument {
  kind: AiDocKind;
  title: string;
  size: AiDocSize;
  status: AiDocStatus;
  /** Set once the server started writing (`document_start`). */
  docId: string | null;
  prefix: string | null;
  /** While writing: the section being written, of how many (null = unknown). */
  progress: { section: number; of: number | null } | null;
  /** The outline the model announced: section headings. */
  outline: string[];
  sections: number | null;
  charts: number | null;
  /** The document's own extra answers (the chat reply's one is not included). */
  units: number | null;
}

/** The SSE events of POST /ai/chat, in order: meta, delta…, then done or error.
 * An answer that becomes a document adds `document`, `document_start`,
 * `document_progress`…, then `document_done` or `document_failed` (or only
 * `document_skipped`) before `done`. */
export type AiStreamEvent =
  | { type: 'meta'; requestId: string; model: string; units: number }
  | { type: 'delta'; t: string }
  | { type: 'document'; kind: AiDocKind; size: AiDocSize; title: string; outline: string[] }
  | { type: 'document_start'; docId: string; prefix: string; size: AiDocSize; units: number }
  | { type: 'document_progress'; section: number; of: number | null }
  | {
      type: 'document_done';
      docId: string;
      prefix: string;
      status: 'done' | 'partial';
      size: AiDocSize;
      units: number;
      sections: number;
      charts: number;
    }
  | { type: 'document_failed'; code: string }
  | { type: 'document_skipped'; needed: number }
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
  /** An answer that became a document: AiDocument as JSON (migration 013). */
  DOCUMENT?: string | null;
}
