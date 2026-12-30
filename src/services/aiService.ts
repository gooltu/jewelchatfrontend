import { store } from '../store';
import {
  aiAnswerEnded,
  aiAnswerModel,
  aiAnswerPhase,
  aiAnswerStarted,
  aiAnswerText,
  aiAnswerDocument,
  aiBalanceUpdated,
  aiDisabled,
  aiModelsLoaded,
  aiReset,
  aiThreadsChanged,
  aiWalletLoaded,
  type AiActiveTarget,
} from '../store/slices/aiSlice';
import {
  AiRequestError,
  cancelAiHold,
  createAiHold,
  getAiModels,
  getAiWallet,
  getAiWalletHistory,
  type AiHistoryPage,
} from '../gameserver/aiApi';
import { streamAiChat } from '../gameserver/aiStream';
import { applyDocumentEvent, parseDocument, serializeDocument } from '../utils/aiDocument';
import { forgetDocuments, prefetchDocument } from './aiDocumentService';
import * as repo from '../database/aiThreadRepository';
import { getMessagesPage } from '../database/messageRepository';
import { resolveGroupMemberDisplayName } from './identityService';
import { sendTextMessage } from './chatService';
import { MSG_TYPE, type ChatMessage } from '../types/chat';
import type {
  AiChatRequest,
  AiContextLine,
  AiDocument,
  AiModel,
  AiModelBalance,
  AiModelChoice,
  AiHoldPurpose,
  AiTurn,
  AiThread,
  AiMessage,
  AiWallet,
} from '../types/ai';

/**
 * Jewel AI (CLAUDE.md "Jewel AI"): the only module screens call. It owns the
 * answer in flight (one at a time, app-wide, as the server allows one per
 * user), the device-only threads (database/aiThreadRepository.ts), and the
 * group-ask flow: hold → answer → post the question and the answer to the
 * room over XMPP.
 *
 * Wording rule for everything this returns to a screen: answers, never
 * tokens or money; "AI credits" never next to a number.
 */

/** Display name of the AI everywhere (chat list, bubbles, group answers). */
export const JEWEL_AI_NAME = 'Jewel AI';

/** How the group composer marks a question for Jewel AI. */
export const JEWEL_AI_MENTION = '@Jewel AI';

/** Turns of a thread sent with each ask; the server trims to its input cap anyway. */
const THREAD_HISTORY_TURNS = 30;
/** Recent chat messages sent as context with a group ask or a private ask. */
const CONTEXT_MESSAGES = 30;
/** At most this many unread messages go into a catch-up. */
const CATCH_UP_MAX_MESSAGES = 150;
/** A group opened with at least this many unread offers a catch-up. */
export const CATCH_UP_MIN_UNREAD = 30;
const TITLE_CHARS = 48;
/** Streamed text reaches Redux at most this often. */
const TEXT_FLUSH_MS = 60;

// ---------------------------------------------------------------------------
// Failures

/** Why an ask didn't produce an answer, in the terms the screens show. */
export type AiFailure =
  | { kind: 'no_balance'; model: AiModelChoice; smartModels: string[] }
  | { kind: 'resting' }
  | { kind: 'busy' }
  | { kind: 'in_flight' }
  | { kind: 'rate_limited' }
  | { kind: 'too_long' }
  | { kind: 'disabled' }
  | { kind: 'offline' }
  | { kind: 'failed'; code: string };

export type AiAskResult =
  /** `document` is set when the answer became a Jewel AI document (thread and private ask only). */
  | { ok: true; text: string; model: string; document?: AiDocument | null }
  | { ok: false; cancelled: true }
  | { ok: false; cancelled?: false; failure: AiFailure };

export function failureFromCode(code: string, extra: Record<string, unknown> = {}): AiFailure {
  switch (code) {
    case 'no_balance':
      return {
        kind: 'no_balance',
        model: typeof extra.model === 'string' ? extra.model : 'auto',
        smartModels: Array.isArray(extra.smartModels) ? (extra.smartModels as string[]) : [],
      };
    case 'resting':
    case 'model_unavailable':
    case 'gateway_timeout':
      return { kind: 'resting' };
    case 'busy':
      return { kind: 'busy' };
    case 'in_flight':
    case 'duplicate_request':
      return { kind: 'in_flight' };
    case 'rate_limited':
      return { kind: 'rate_limited' };
    case 'too_long':
      return { kind: 'too_long' };
    case 'ai_disabled':
      return { kind: 'disabled' };
    case 'network':
    case 'interrupted':
      return { kind: 'offline' };
    default:
      return { kind: 'failed', code };
  }
}

/** The failure of a result, or null when it succeeded or was cancelled. */
export function failureOf(result: AiAskResult): AiFailure | null {
  return !result.ok && !result.cancelled ? result.failure : null;
}

function failureFromError(err: unknown): AiFailure {
  if (err instanceof AiRequestError) return failureFromCode(err.code, err.extra);
  return { kind: 'offline' };
}

/** One line a screen can show for a failure (the out-of-answers case has its own card). */
export function describeAiFailure(failure: AiFailure): string {
  switch (failure.kind) {
    case 'no_balance':
      return 'No answers left for this model.';
    case 'resting':
      return 'Jewel AI is resting. Try again soon.';
    case 'busy':
      return 'Jewel AI is busy. Try again in a moment.';
    case 'in_flight':
      return 'Another answer is still being made. Wait for it to finish.';
    case 'rate_limited':
      return 'That was a lot of questions. Slow down a little and try again.';
    case 'too_long':
      return "That's too long for one answer. Try something shorter.";
    case 'disabled':
      return "Jewel AI isn't available right now.";
    case 'offline':
      return "Couldn't reach Jewel AI. Check your connection and try again.";
    case 'failed':
      return "Jewel AI couldn't answer that. Your answer was given back.";
  }
}

// ---------------------------------------------------------------------------
// Catalog and wallet

/** A fresh request id: 24 characters of [A-Za-z0-9], new for every ask. */
export function newRequestId(): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < 24; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

/** GET /ai/models into Redux. `ai_disabled` hides Jewel AI; other errors keep what's there. */
export async function refreshAiCatalog(): Promise<void> {
  try {
    store.dispatch(aiModelsLoaded(await getAiModels()));
  } catch (err) {
    if (err instanceof AiRequestError && (err.code === 'ai_disabled' || err.status === 404)) {
      store.dispatch(aiDisabled());
    } else if (__DEV__) {
      console.log('[aiService] refreshAiCatalog failed', err);
    }
  }
}

export async function refreshAiWallet(): Promise<AiWallet | null> {
  try {
    const wallet = await getAiWallet();
    store.dispatch(aiWalletLoaded(wallet));
    return wallet;
  } catch (err) {
    if (err instanceof AiRequestError && err.code === 'ai_disabled') store.dispatch(aiDisabled());
    if (__DEV__) console.log('[aiService] refreshAiWallet failed', err);
    return null;
  }
}

export function fetchAiHistoryPage(before?: number): Promise<AiHistoryPage> {
  return getAiWalletHistory(before);
}

/** The catalog name for a key ("Llama"), or the key itself if unknown. */
export function modelName(key: string | null | undefined, models: AiModel[] = store.getState().ai.models): string {
  if (!key) return JEWEL_AI_NAME;
  if (key === 'auto') return 'Auto';
  return models.find((m) => m.key === key)?.name ?? key.charAt(0).toUpperCase() + key.slice(1);
}

/** Answers usable now for a model (held ones excluded). */
export function unitsFor(wallet: AiWallet | null, key: string): number {
  return wallet?.models.find((m) => m.key === key)?.units ?? 0;
}

/** Total answers Auto can use (Fast chat models only). */
export function autoUnits(wallet: AiWallet | null, models: AiModel[]): number {
  if (!wallet) return 0;
  const fast = new Set(models.filter((m) => m.kind === 'chat' && m.tier === 'fast').map((m) => m.key));
  return wallet.models.filter((b) => fast.has(b.key)).reduce((sum, b) => sum + b.units, 0);
}

/** The model Auto would use next, or null when Auto has nothing left. */
export function autoNextModel(wallet: AiWallet | null): string | null {
  if (!wallet) return null;
  return wallet.autoOrder.find((k) => unitsFor(wallet, k) > 0) ?? null;
}

/**
 * The model an ask with `choice` would spend, for "uses 1 Llama answer"
 * wording before the user spends. Null when there's nothing to spend.
 */
export function modelForChoice(wallet: AiWallet | null, choice: AiModelChoice): string | null {
  if (choice === 'auto') return autoNextModel(wallet);
  return unitsFor(wallet, choice) > 0 ? choice : null;
}

/** "uses 1 Llama answer", shown only before spending. */
export function costLabel(modelKey: string | null): string {
  return modelKey ? `uses 1 ${modelName(modelKey)} answer` : 'uses 1 answer';
}

/** "1 answer" / "155 answers". */
export function answersLabel(n: number): string {
  return `${n} answer${n === 1 ? '' : 's'}`;
}

/** Soonest-expiring lot of a model balance, if any. */
export function soonestExpiry(balance: AiModelBalance | undefined): string | null {
  return balance?.lots[0]?.expiresAt ?? null;
}

// ---------------------------------------------------------------------------
// The answer in flight

let activeController: AbortController | null = null;
let activeRequestId: string | null = null;
/** A chat ask cancelled while its hold request was still on the way. */
let cancelRequested = false;

export function isAnswering(): boolean {
  return activeRequestId !== null;
}

/** Stops the answer being made (any kind). A chat ask sends nothing and gets its answer back. */
export function cancelActiveAnswer(): void {
  if (!activeRequestId) return;
  cancelRequested = true;
  activeController?.abort();
}

/**
 * Backgrounding (useAppState) cancels a chat ask: it needs the app open to
 * post its answer, and the asker must not see it go out later by surprise.
 */
export function handleAppBackground(): void {
  const active = store.getState().ai.active;
  if (active?.target.kind === 'chat') cancelActiveAnswer();
}

/** Sign-out: stop anything in flight; the next account starts clean. */
/** Sign-out: stop any answer and forget the catalog and wallet (threads stay, owner-scoped). */
export function resetForLogout(): void {
  cancelActiveAnswer();
  store.dispatch(aiReset());
}

function begin(target: AiActiveTarget, phase: 'holding' | 'streaming', model: string | null): string | null {
  if (activeRequestId) return null;
  const requestId = newRequestId();
  activeRequestId = requestId;
  activeController = new AbortController();
  cancelRequested = false;
  store.dispatch(aiAnswerStarted({ requestId, target, phase, model }));
  return requestId;
}

function end(requestId: string): void {
  if (activeRequestId === requestId) {
    activeRequestId = null;
    activeController = null;
    cancelRequested = false;
  }
  store.dispatch(aiAnswerEnded({ requestId }));
}

interface StreamOutcome {
  /** Set once `meta` arrived: the server took the answer. */
  started: boolean;
  text: string;
  model: string | null;
  /** The document this answer became, in whatever state it reached. */
  document: AiDocument | null;
  result: AiAskResult;
}

/** Runs one /ai/chat stream for the active request, mirroring its text into Redux. */
async function runStream(requestId: string, body: AiChatRequest): Promise<StreamOutcome> {
  const controller = activeController ?? new AbortController();
  let text = '';
  let model: string | null = null;
  let started = false;
  let document = null as AiDocument | null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    flushTimer = null;
    store.dispatch(aiAnswerText({ requestId, text }));
  };

  // Set from inside the stream callbacks, which TypeScript's narrowing can't see.
  let outcome = null as AiAskResult | null;
  try {
    await streamAiChat(body, {
      signal: controller.signal,
      onEvent: (event) => {
        switch (event.type) {
          case 'meta':
            started = true;
            model = event.model;
            store.dispatch(aiAnswerModel({ requestId, model: event.model }));
            break;
          case 'delta':
            text += event.t;
            if (!flushTimer) flushTimer = setTimeout(flush, TEXT_FLUSH_MS);
            break;
          case 'done':
            model = event.model || model;
            store.dispatch(aiBalanceUpdated(event.balance));
            outcome = { ok: true, text, model: model ?? '', ...(document ? { document } : {}) };
            break;
          case 'error':
            outcome = { ok: false, failure: failureFromCode(event.code) };
            break;
          case 'document':
          case 'document_start':
          case 'document_progress':
          case 'document_done':
          case 'document_failed':
            document = applyDocumentEvent(document, event);
            store.dispatch(aiAnswerDocument({ requestId, document }));
            if (event.type === 'document_done' && document) prefetchDocument(document);
            break;
          case 'document_skipped':
            // Not enough answers for a document: the chat reply stands alone.
            document = null;
            store.dispatch(aiAnswerDocument({ requestId, document: null }));
            break;
        }
      },
    });
  } catch (err) {
    if (controller.signal.aborted) outcome = { ok: false, cancelled: true };
    else outcome = { ok: false, failure: failureFromError(err) };
  } finally {
    if (flushTimer) clearTimeout(flushTimer);
    flush();
  }
  if (!outcome) outcome = { ok: false, failure: { kind: 'offline' } };
  if (outcome.ok && !outcome.text.trim() && !document) outcome = { ok: false, failure: { kind: 'failed', code: 'empty' } };
  // Stopped or cut off while the document was being written: the server keeps
  // it as unfinished once enough was written, or gives the answers back.
  // Keep the card either way; opening one that was given back says it's gone.
  if (!outcome.ok && document?.status === 'writing') {
    document = { ...document, status: document.prefix ? 'partial' : 'failed', progress: null };
  }
  const failure = failureOf(outcome);
  if (failure?.kind === 'no_balance') void refreshAiWallet();
  if (failure?.kind === 'disabled') store.dispatch(aiDisabled());
  return { started, text, model, document, result: outcome };
}

// ---------------------------------------------------------------------------
// Threads (device only)

function ownerId(): string {
  const id = store.getState().auth.userId;
  if (!id) throw new Error('Not signed in');
  return id;
}

function changed(): void {
  store.dispatch(aiThreadsChanged());
}

/** "Diwali wish for my customers…" from the first question. */
export function titleFromQuestion(question: string): string {
  const oneLine = question.replace(/\s+/g, ' ').trim();
  return oneLine.length > TITLE_CHARS ? `${oneLine.slice(0, TITLE_CHARS - 1).trimEnd()}…` : oneLine || 'New chat';
}

let interruptedSettled = false;

export async function listThreads(): Promise<AiThread[]> {
  if (!interruptedSettled) {
    interruptedSettled = true;
    await repo.settleInterruptedAnswers();
  }
  return repo.listThreads(ownerId());
}

export function getThread(threadId: number): Promise<AiThread | null> {
  return repo.getThread(ownerId(), threadId);
}

export function getThreadMessages(threadId: number): Promise<AiMessage[]> {
  return repo.getThreadMessages(threadId);
}

export async function createThread(choice: AiModelChoice = 'auto'): Promise<AiThread> {
  const thread = await repo.createThread({ ownerUserId: ownerId(), title: 'New chat', modelChoice: choice, now: Date.now() });
  changed();
  return thread;
}

export async function renameThread(threadId: number, title: string): Promise<void> {
  const t = title.trim();
  if (!t) return;
  await repo.renameThread(ownerId(), threadId, t);
  changed();
}

export async function setThreadPinned(threadId: number, pinned: boolean): Promise<void> {
  await repo.setThreadPinned(ownerId(), threadId, pinned);
  changed();
}

export async function setThreadModelChoice(threadId: number, choice: AiModelChoice): Promise<void> {
  await repo.setThreadModelChoice(ownerId(), threadId, choice);
  changed();
}

export async function deleteThread(threadId: number): Promise<void> {
  const active = store.getState().ai.active;
  if (active?.target.kind === 'thread' && active.target.threadId === threadId) cancelActiveAnswer();
  const rows = await repo.getThreadMessages(threadId);
  await repo.deleteThread(ownerId(), threadId);
  forgetDocuments(rows.map((r) => parseDocument(r.DOCUMENT)).filter((d): d is AiDocument => !!d));
  changed();
}

/** Completed turns of a thread, as the server's `messages`: failed/cancelled/empty answers left out. */
export function historyTurns(rows: AiMessage[]): AiTurn[] {
  const turns: AiTurn[] = [];
  for (const row of rows) {
    if (row.ROLE === 'assistant' && row.STATUS !== 'done') continue;
    const doc = row.ROLE === 'assistant' ? parseDocument(row.DOCUMENT) : null;
    // The model only sees the chat reply of a document, plus a note of it,
    // so a follow-up ("make it shorter") knows what was written.
    const content =
      doc && (doc.status === 'done' || doc.status === 'partial')
        ? `${row.TEXT.trim()}\n\n(You wrote a document: "${doc.title}".)`.trim()
        : row.TEXT;
    if (!content.trim()) continue;
    turns.push({ role: row.ROLE, content });
  }
  return turns.slice(-THREAD_HISTORY_TURNS);
}

async function answerInThread(
  thread: AiThread,
  history: AiTurn[],
  choice: AiModelChoice,
): Promise<AiAskResult> {
  const assistant = await repo.insertMessage({
    threadId: thread._ID,
    role: 'assistant',
    text: '',
    model: null,
    modelChoice: choice,
    status: 'streaming',
    now: Date.now(),
  });
  const requestId = begin({ kind: 'thread', threadId: thread._ID, messageId: assistant._ID }, 'streaming', null);
  if (!requestId) {
    await repo.deleteMessage(assistant._ID);
    return { ok: false, failure: { kind: 'in_flight' } };
  }
  changed();
  try {
    const { text, model, document, result } = await runStream(requestId, {
      requestId,
      model: choice,
      purpose: 'thread',
      messages: history,
    });
    const docJson = document ? serializeDocument(document) : null;
    if (result.ok) {
      await repo.finishMessage({ messageId: assistant._ID, threadId: thread._ID, text: result.text, model: result.model, status: 'done', errorCode: null, document: docJson });
    } else if (result.cancelled) {
      await repo.finishMessage({ messageId: assistant._ID, threadId: thread._ID, text, model, status: 'cancelled', errorCode: 'cancelled', document: docJson });
    } else if (document && document.status !== 'failed') {
      // The answer broke off after its document was written: keep both.
      await repo.finishMessage({ messageId: assistant._ID, threadId: thread._ID, text, model, status: 'cancelled', errorCode: 'interrupted', document: docJson });
    } else {
      const failure = failureOf(result) ?? { kind: 'offline' };
      const code = failure.kind === 'failed' ? failure.code : failure.kind;
      await repo.finishMessage({ messageId: assistant._ID, threadId: thread._ID, text: '', model, status: 'failed', errorCode: code });
    }
    return result;
  } finally {
    end(requestId);
    changed();
  }
}

/**
 * Asks in a Jewel AI thread: stores the question, streams the answer into a
 * new assistant row, and sends the recent turns as history. A failure is
 * stored on the answer row (STATUS failed, ERROR_CODE = the failure kind) so
 * the screen can show the out-of-answers card under the question.
 */
export async function askInThread(threadId: number, question: string): Promise<AiAskResult> {
  const q = question.trim();
  if (!q) return { ok: false, failure: { kind: 'failed', code: 'empty' } };
  if (isAnswering()) return { ok: false, failure: { kind: 'in_flight' } };
  const thread = await getThread(threadId);
  if (!thread) return { ok: false, failure: { kind: 'failed', code: 'no_thread' } };

  const before = await repo.getThreadMessages(threadId);
  if (!before.some((m) => m.ROLE === 'user')) {
    await repo.renameThread(thread.OWNER_USER_ID, threadId, titleFromQuestion(q));
  }
  await repo.insertMessage({ threadId, role: 'user', text: q, model: null, modelChoice: thread.MODEL_CHOICE, status: 'done', now: Date.now() });
  const history = historyTurns([...before, { ROLE: 'user', TEXT: q, STATUS: 'done' } as AiMessage]);
  return answerInThread(thread, history, thread.MODEL_CHOICE);
}

/**
 * Answers a question again after a failed answer (screen 5's "Answer with
 * Fast · 1 Llama answer"): drops the failed row and asks with `choice` once,
 * without changing the thread's own pick.
 */
export async function retryAnswer(threadId: number, failedMessageId: number, choice?: AiModelChoice): Promise<AiAskResult> {
  if (isAnswering()) return { ok: false, failure: { kind: 'in_flight' } };
  const thread = await getThread(threadId);
  if (!thread) return { ok: false, failure: { kind: 'failed', code: 'no_thread' } };
  const rows = await repo.getThreadMessages(threadId);
  const index = rows.findIndex((r) => r._ID === failedMessageId);
  if (index === -1 || rows[index].ROLE !== 'assistant') return { ok: false, failure: { kind: 'failed', code: 'no_message' } };
  await repo.deleteMessage(failedMessageId);
  const history = historyTurns(rows.slice(0, index));
  if (history.length === 0 || history[history.length - 1].role !== 'user') {
    return { ok: false, failure: { kind: 'failed', code: 'no_question' } };
  }
  return answerInThread(thread, history, choice ?? thread.MODEL_CHOICE);
}

// ---------------------------------------------------------------------------
// Chat context (private ask, catch-up, group ask)

function isTextual(m: ChatMessage): boolean {
  return (m.MSG_TYPE ?? MSG_TYPE.TEXT) === MSG_TYPE.TEXT && !!m.MSG_TEXT?.trim();
}

async function senderLabel(
  m: ChatMessage,
  opts: { myJid: string | null; isGroup: boolean; peerName: string | null },
): Promise<string> {
  // A forwarded answer was sent by a person, so it's theirs below.
  if (m.AI_MODEL && !m.IS_FORWARD && !m.AI_DOCUMENT) return JEWEL_AI_NAME;
  if (opts.myJid && m.CREATOR_JID === opts.myJid) return 'You';
  if (!opts.isGroup) return opts.peerName ?? 'Them';
  if (m.CREATOR_JID) {
    try {
      return await resolveGroupMemberDisplayName(m.CREATOR_JID);
    } catch {
      // fall through
    }
  }
  return m.SENDER_NAME ?? 'Member';
}

/**
 * Recent text messages of a chat as `{sender, text}` lines, oldest first.
 * Photos, stickers and system lines are left out (the AI reads text only).
 */
export async function contextLines(
  chatRoomJid: string,
  opts: { isGroup: boolean; peerName?: string | null; limit?: number },
): Promise<AiContextLine[]> {
  const myJid = store.getState().auth.jid;
  const limit = opts.limit ?? CONTEXT_MESSAGES;
  // Fetch a little more than needed: media and system rows are skipped.
  const { messages } = await getMessagesPage(chatRoomJid, { limit: Math.min(limit * 2, 400) });
  const rows = messages.filter(isTextual).slice(0, limit).reverse();
  const out: AiContextLine[] = [];
  for (const m of rows) {
    out.push({
      sender: await senderLabel(m, { myJid, isGroup: opts.isGroup, peerName: opts.peerName ?? null }),
      text: m.MSG_TEXT ?? '',
    });
  }
  return out;
}

/** The sender label of one message, for a private ask's quote. */
export function quotedLine(
  message: ChatMessage,
  opts: { isGroup: boolean; peerName?: string | null },
): Promise<AiContextLine> {
  const myJid = store.getState().auth.jid;
  return senderLabel(message, { myJid, isGroup: opts.isGroup, peerName: opts.peerName ?? null }).then((sender) => ({
    sender,
    text: message.MSG_TEXT ?? '',
  }));
}

export type PrivateAskPreset = 'translate' | 'explain' | 'reply';

/** The question each private-ask chip sends. */
export function presetQuestion(preset: PrivateAskPreset): string {
  switch (preset) {
    case 'translate':
      return 'Translate this message into English. If it is already in English, translate it into Hindi. Reply with the translation only.';
    case 'explain':
      return 'Explain simply what this message means and what the sender wants.';
    case 'reply':
      return 'Suggest three short replies I could send, one per line, with no numbering or extra text.';
  }
}

let sheetCounter = 0;

type WithoutRequestId<T> = T extends unknown ? Omit<T, 'requestId'> : never;

async function askInSheet(body: WithoutRequestId<AiChatRequest>): Promise<AiAskResult> {
  const sheetId = `sheet-${++sheetCounter}`;
  const requestId = begin({ kind: 'sheet', sheetId }, 'streaming', null);
  if (!requestId) return { ok: false, failure: { kind: 'in_flight' } };
  try {
    const { result } = await runStream(requestId, { ...body, requestId } as AiChatRequest);
    return result;
  } finally {
    end(requestId);
  }
}

/**
 * Private ask about one message (screen 10): only the asker sees the answer,
 * nothing is sent to the chat. An answer that became a document is kept in a
 * new Jewel AI chat (saveSheetDocument), since the sheet itself keeps nothing.
 */
export async function askAboutMessage(args: {
  quoted: AiContextLine;
  question: string;
  context?: AiContextLine[];
  model?: AiModelChoice;
}): Promise<AiAskResult> {
  const result = await askInSheet({
    model: args.model ?? 'auto',
    purpose: 'private_ask',
    question: args.question,
    context: { quoted: args.quoted, ...(args.context?.length ? { messages: args.context } : {}) },
  });
  if (result.ok && result.document && result.document.status !== 'failed') {
    try {
      await saveSheetDocument({ question: args.question, quoted: args.quoted, result: { ...result, document: result.document } });
    } catch (err) {
      if (__DEV__) console.log('[aiService] saveSheetDocument failed', err);
    }
  }
  return result;
}

/**
 * Keeps a private ask's document: a new Jewel AI chat holding the question
 * (with the message it was about) and the answer with its document. Returns
 * the chat's id.
 */
async function saveSheetDocument(args: {
  question: string;
  quoted: AiContextLine;
  result: { text: string; model: string; document: AiDocument };
}): Promise<number> {
  const now = Date.now();
  const thread = await repo.createThread({
    ownerUserId: ownerId(),
    title: titleFromQuestion(args.result.document.title),
    modelChoice: 'auto',
    now,
  });
  const question = `${args.question}\n\n> ${args.quoted.sender}: ${args.quoted.text.replace(/\s+/g, ' ').trim()}`;
  await repo.insertMessage({ threadId: thread._ID, role: 'user', text: question, model: null, modelChoice: 'auto', status: 'done', now });
  const answer = await repo.insertMessage({
    threadId: thread._ID,
    role: 'assistant',
    text: '',
    model: args.result.model,
    modelChoice: 'auto',
    status: 'streaming',
    now: now + 1,
  });
  await repo.finishMessage({
    messageId: answer._ID,
    threadId: thread._ID,
    text: args.result.text,
    model: args.result.model,
    status: 'done',
    errorCode: null,
    document: serializeDocument(args.result.document),
  });
  changed();
  return thread._ID;
}

/** Catch-up on unread messages (screen 11), only for the asker. */
export function catchUp(args: { messages: AiContextLine[]; question?: string; model?: AiModelChoice }): Promise<AiAskResult> {
  return askInSheet({
    model: args.model ?? 'auto',
    purpose: 'catch_up',
    ...(args.question ? { question: args.question } : {}),
    context: { messages: args.messages },
  });
}

/** The unread messages of a group, oldest first, capped. */
export function catchUpLines(chatRoomJid: string, unreadCount: number): Promise<AiContextLine[]> {
  return contextLines(chatRoomJid, { isGroup: true, limit: Math.min(Math.max(unreadCount, 1), CATCH_UP_MAX_MESSAGES) });
}

// ---------------------------------------------------------------------------
// ＠Jewel AI in a chat (1:1 or group)

/** Whether a composer text asks Jewel AI (starts with or contains the mention). */
export function hasJewelAiMention(text: string): boolean {
  return text.toLowerCase().includes(JEWEL_AI_MENTION.toLowerCase());
}

/** The question without the mention. */
export function stripJewelAiMention(text: string): string {
  const re = new RegExp(JEWEL_AI_MENTION.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'ig');
  return text.replace(re, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * ＠Jewel AI in a 1:1 or group chat (screens 9, 12, 13; a 1:1 chat works the
 * same, minus the group-only parts):
 * 1. POST /ai/holds holds 1 answer. 402 → nothing is sent to the chat.
 * 2. The question waits on this phone ("Not sent yet", "1 Llama answer held").
 * 3. POST /ai/chat with the hold, the question and the recent messages.
 * 4. When it's done, the question and then the answer are sent to the chat
 *    (the answer with `<jewelai model/>` and no jewel), in that order through
 *    the normal send queue.
 * Cancel, a failure or backgrounding posts nothing, and the hold is released
 * (DELETE when the server never took the answer; otherwise the server gives
 * it back itself).
 */
/**
 * POST /ai/holds for a chat ask. A server from before `direct_ask` refuses it
 * with a 400; the 1:1 ask then holds (and answers) as `group_ask`, which those
 * servers accept. Returns the hold and the purpose it was taken for.
 */
async function holdForChat(requestId: string, choice: AiModelChoice, purpose: AiHoldPurpose) {
  try {
    return { hold: await createAiHold(requestId, choice, purpose), purpose };
  } catch (err) {
    const oldServer =
      purpose === 'direct_ask' &&
      err instanceof AiRequestError &&
      err.status === 400 &&
      (err.code === 'bad_purpose' || err.code === 'bad_input');
    if (!oldServer) throw err;
    return { hold: await createAiHold(requestId, choice, 'group_ask'), purpose: 'group_ask' as const };
  }
}

export async function askInChat(args: {
  chatRoomJid: string;
  isGroup: boolean;
  /** 1:1 only: the other person's name, for the context lines. */
  peerName?: string | null;
  text: string;
  senderJid: string;
  senderName: string | null;
  model?: AiModelChoice;
}): Promise<AiAskResult> {
  const question = stripJewelAiMention(args.text);
  if (!question) return { ok: false, failure: { kind: 'failed', code: 'empty' } };
  const choice = args.model ?? 'auto';
  const requestId = begin(
    { kind: 'chat', roomJid: args.chatRoomJid, isGroup: args.isGroup, question: args.text, holdId: null },
    'holding',
    null,
  );
  if (!requestId) return { ok: false, failure: { kind: 'in_flight' } };

  let purpose: AiHoldPurpose = args.isGroup ? 'group_ask' : 'direct_ask';
  let holdId: string | null = null;
  let serverTookIt = false;
  try {
    try {
      const held = await holdForChat(requestId, choice, purpose);
      const hold = held.hold;
      purpose = held.purpose;
      holdId = hold.holdId;
      store.dispatch(aiAnswerPhase({ requestId, phase: 'streaming', holdId: hold.holdId, model: hold.model }));
    } catch (err) {
      return { ok: false, failure: failureFromError(err) };
    }
    if (cancelRequested) return { ok: false, cancelled: true };

    const context = await contextLines(args.chatRoomJid, { isGroup: args.isGroup, peerName: args.peerName });
    if (cancelRequested) return { ok: false, cancelled: true };
    const { started, result } = await runStream(requestId, {
      requestId: newRequestId(),
      model: choice,
      purpose,
      holdId,
      question,
      context: { messages: context },
    });
    serverTookIt = started;
    if (!result.ok) return result;

    store.dispatch(aiAnswerPhase({ requestId, phase: 'sending' }));
    await sendTextMessage({
      chatRoomJid: args.chatRoomJid,
      isGroupMsg: args.isGroup,
      text: args.text.trim(),
      senderJid: args.senderJid,
      senderName: args.senderName,
    });
    await sendTextMessage({
      chatRoomJid: args.chatRoomJid,
      isGroupMsg: args.isGroup,
      text: result.text.trim(),
      senderJid: args.senderJid,
      senderName: args.senderName,
      aiModel: result.model || 'auto',
    });
    return result;
  } finally {
    if (holdId && !serverTookIt) {
      // The server never started the answer (cancelled, refused or offline
      // before `meta`): give the held answer back now instead of in 5 minutes.
      try {
        store.dispatch(aiBalanceUpdated(await cancelAiHold(holdId)));
      } catch {
        // Already released or expired; the server's sweep covers the rest.
      }
    }
    end(requestId);
  }
}
