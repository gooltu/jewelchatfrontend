import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * v13: Jewel AI documents (ServerProjextX "Jewel AI documents").
 * - `AiMessage.DOCUMENT`: an answer that became a document, as AiDocument
 *   JSON (utils/aiDocument.ts). The chat reply stays in `TEXT`.
 * - `ChatMessage.AI_DOCUMENT`: a document sent into a chat (`<aidoc/>`,
 *   chatserver/jewelAi.ts), same JSON. Its `MSG_TEXT` is a readable line for
 *   older apps and previews.
 */
export async function up(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(`
    ALTER TABLE AiMessage ADD COLUMN DOCUMENT TEXT;
    ALTER TABLE ChatMessage ADD COLUMN AI_DOCUMENT TEXT;
  `);
}

export const version = 13;
