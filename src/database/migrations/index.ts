import type { SQLiteDatabase } from 'expo-sqlite';
import * as m001 from './001_initial';
import * as m002 from './002_message_receipt';
import * as m003 from './003_resolved_identity';
import * as m004 from './004_media_metadata';
import * as m005 from './005_message_conversation_actions';
import * as m006 from './006_jewel_code';
import * as m007 from './007_unknown_sender';
import * as m008 from './008_received_media_repair';
import * as m009 from './009_group_left';
import * as m010 from './010_reaction_target';
import * as m011 from './011_jewel_ai';
import * as m012 from './012_ai_preview_repair';
import * as m013 from './013_ai_documents';

/**
 * Ordered list of migrations, applied sequentially against
 * `PRAGMA user_version`. Add new files here (002_*, 003_*, ...) —
 * never edit 001_initial once it has shipped.
 */
export const migrations: { version: number; up: (db: SQLiteDatabase) => Promise<void> }[] = [
  { version: m001.version, up: m001.up },
  { version: m002.version, up: m002.up },
  { version: m003.version, up: m003.up },
  { version: m004.version, up: m004.up },
  { version: m005.version, up: m005.up },
  { version: m006.version, up: m006.up },
  { version: m007.version, up: m007.up },
  { version: m008.version, up: m008.up },
  { version: m009.version, up: m009.up },
  { version: m010.version, up: m010.up },
  { version: m011.version, up: m011.up },
  { version: m012.version, up: m012.up },
  { version: m013.version, up: m013.up },
];
