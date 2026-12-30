import { getDatabase } from './index';
import type { AiMessage, AiMessageStatus, AiModelChoice, AiThread } from '../types/ai';

/**
 * Jewel AI threads and their messages (migration 011). Device only: the
 * server never stores prompts or answers. Every read is scoped to the
 * signed-in account (`ownerUserId`), since sign-out keeps the database.
 * Only services/aiService.ts calls this.
 */

const PREVIEW_CHARS = 120;

/** A stored document's title, for the thread preview ("📄 Six largest cities…"). */
function documentTitle(json: string): string | null {
  try {
    const t = (JSON.parse(json) as { title?: unknown }).title;
    return typeof t === 'string' && t.trim() ? t.trim() : null;
  } catch {
    return null;
  }
}

function preview(text: string): string {
  const oneLine = text.replace(/\s+/g, ' ').trim();
  return oneLine.length > PREVIEW_CHARS ? `${oneLine.slice(0, PREVIEW_CHARS - 1)}…` : oneLine;
}

export async function createThread(args: {
  ownerUserId: string;
  title: string;
  modelChoice: AiModelChoice;
  now: number;
}): Promise<AiThread> {
  const db = await getDatabase();
  const result = await db.runAsync(
    `INSERT INTO AiThread (OWNER_USER_ID, TITLE, MODEL_CHOICE, IS_PINNED, CREATED_TIME, UPDATED_TIME, LAST_PREVIEW)
     VALUES (?, ?, ?, 0, ?, ?, NULL);`,
    [args.ownerUserId, args.title, args.modelChoice, args.now, args.now],
  );
  const row = await db.getFirstAsync<AiThread>(`SELECT * FROM AiThread WHERE _ID = ?;`, [
    result.lastInsertRowId,
  ]);
  if (!row) throw new Error('createThread: failed to read back the new thread');
  return row;
}

/** Pinned first, then most recently used. */
export async function listThreads(ownerUserId: string): Promise<AiThread[]> {
  const db = await getDatabase();
  return db.getAllAsync<AiThread>(
    `SELECT * FROM AiThread WHERE OWNER_USER_ID = ? ORDER BY IS_PINNED DESC, UPDATED_TIME DESC, _ID DESC;`,
    [ownerUserId],
  );
}

export async function getThread(ownerUserId: string, threadId: number): Promise<AiThread | null> {
  const db = await getDatabase();
  return db.getFirstAsync<AiThread>(`SELECT * FROM AiThread WHERE _ID = ? AND OWNER_USER_ID = ?;`, [
    threadId,
    ownerUserId,
  ]);
}

export async function renameThread(ownerUserId: string, threadId: number, title: string): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE AiThread SET TITLE = ? WHERE _ID = ? AND OWNER_USER_ID = ?;`, [
    title,
    threadId,
    ownerUserId,
  ]);
}

export async function setThreadPinned(ownerUserId: string, threadId: number, pinned: boolean): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE AiThread SET IS_PINNED = ? WHERE _ID = ? AND OWNER_USER_ID = ?;`, [
    pinned ? 1 : 0,
    threadId,
    ownerUserId,
  ]);
}

export async function setThreadModelChoice(
  ownerUserId: string,
  threadId: number,
  choice: AiModelChoice,
): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`UPDATE AiThread SET MODEL_CHOICE = ? WHERE _ID = ? AND OWNER_USER_ID = ?;`, [
    choice,
    threadId,
    ownerUserId,
  ]);
}

/** Deletes the thread and (ON DELETE CASCADE) its messages. */
export async function deleteThread(ownerUserId: string, threadId: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM AiThread WHERE _ID = ? AND OWNER_USER_ID = ?;`, [threadId, ownerUserId]);
}

/** Oldest first. */
export async function getThreadMessages(threadId: number): Promise<AiMessage[]> {
  const db = await getDatabase();
  return db.getAllAsync<AiMessage>(`SELECT * FROM AiMessage WHERE THREAD_ID = ? ORDER BY _ID ASC;`, [
    threadId,
  ]);
}

export async function insertMessage(args: {
  threadId: number;
  role: 'user' | 'assistant';
  text: string;
  model: string | null;
  modelChoice: AiModelChoice | null;
  status: AiMessageStatus;
  now: number;
}): Promise<AiMessage> {
  const db = await getDatabase();
  const result = await db.runAsync(
    `INSERT INTO AiMessage (THREAD_ID, ROLE, TEXT, MODEL, MODEL_CHOICE, STATUS, ERROR_CODE, CREATED_TIME)
     VALUES (?, ?, ?, ?, ?, ?, NULL, ?);`,
    [args.threadId, args.role, args.text, args.model, args.modelChoice, args.status, args.now],
  );
  await db.runAsync(`UPDATE AiThread SET UPDATED_TIME = ? WHERE _ID = ?;`, [args.now, args.threadId]);
  if (args.text) {
    await db.runAsync(`UPDATE AiThread SET LAST_PREVIEW = ? WHERE _ID = ?;`, [preview(args.text), args.threadId]);
  }
  const row = await db.getFirstAsync<AiMessage>(`SELECT * FROM AiMessage WHERE _ID = ?;`, [
    result.lastInsertRowId,
  ]);
  if (!row) throw new Error('insertMessage: failed to read back the new message');
  return row;
}

/** Final state of an answer: its text, model and status (and the error code, if any). */
export async function finishMessage(args: {
  messageId: number;
  threadId: number;
  text: string;
  model: string | null;
  status: AiMessageStatus;
  errorCode: string | null;
  /** The document this answer became (AiDocument JSON), if any. */
  document?: string | null;
}): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE AiMessage SET TEXT = ?, MODEL = COALESCE(?, MODEL), STATUS = ?, ERROR_CODE = ?, DOCUMENT = ? WHERE _ID = ?;`,
    [args.text, args.model, args.status, args.errorCode, args.document ?? null, args.messageId],
  );
  const title = args.document ? documentTitle(args.document) : null;
  const shown = title ? `📄 ${title}` : args.text;
  if (shown) {
    await db.runAsync(`UPDATE AiThread SET LAST_PREVIEW = ? WHERE _ID = ?;`, [preview(shown), args.threadId]);
  }
}

export async function deleteMessage(messageId: number): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(`DELETE FROM AiMessage WHERE _ID = ?;`, [messageId]);
}

/**
 * An answer still marked `streaming` at launch was cut off by an app kill:
 * mark it cancelled so it isn't sent as history or shown with a spinner.
 */
export async function settleInterruptedAnswers(): Promise<void> {
  const db = await getDatabase();
  await db.runAsync(
    `UPDATE AiMessage SET STATUS = 'cancelled', ERROR_CODE = COALESCE(ERROR_CODE, 'interrupted') WHERE STATUS = 'streaming';`,
  );
}
