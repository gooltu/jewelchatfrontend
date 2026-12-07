import type { SQLiteDatabase } from 'expo-sqlite';

/**
 * v8: data repair only, no schema change. Undoes two receive-side bugs that
 * shipped with media in v4:
 *
 * 1. getPendingMediaUploads also matched *received* media (stored with
 *    MEDIA_UPLOADED = 0), so on the next foreground/reconnect
 *    resumePendingMediaUploads found no local file for it and set IS_ERROR:
 *    every received photo/video/voice note showed "Failed to send". Received
 *    rows are the ones with IS_SUBMITTED = 1 (insertIncomingMessage always
 *    sets it); a genuinely failed outgoing upload never has it, since its
 *    stanza only goes out once the upload succeeds.
 * 2. The RN DOM polyfill returns '' for a missing <media/> attribute, so a
 *    received photo was stored with MEDIA_DURATION_MS = 0 and
 *    MEDIA_CLOUD_THUMBNAIL = ''. (No sender ever puts a 0 duration on the wire.)
 *
 * MSG_TYPE literals are frozen here on purpose (IMAGE 4, VIDEO 5, VOICE 6 in
 * types/chat.ts): a migration must keep meaning what it meant when it shipped.
 */
export const REPAIR_SQL = `
  UPDATE ChatMessage SET IS_ERROR = 0
   WHERE MSG_TYPE IN (4, 5, 6) AND IS_SUBMITTED = 1 AND IS_ERROR = 1;
  UPDATE ChatMessage SET MEDIA_CLOUD_THUMBNAIL = NULL
   WHERE MSG_TYPE IN (4, 5, 6) AND IS_SUBMITTED = 1 AND MEDIA_CLOUD_THUMBNAIL = '';
  UPDATE ChatMessage SET MEDIA_DURATION_MS = NULL
   WHERE MSG_TYPE IN (4, 5, 6) AND IS_SUBMITTED = 1 AND MEDIA_DURATION_MS = 0;
`;

export async function up(db: SQLiteDatabase): Promise<void> {
  await db.execAsync(REPAIR_SQL);
}

export const version = 8;
