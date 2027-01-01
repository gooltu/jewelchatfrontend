/**
 * App-facing models. Field names intentionally mirror the SQLite column
 * names 1:1 (see src/database/schema.ts) — no renamed/translated model
 * layer, so a DB row can be cast directly to these types.
 */

export interface Contact {
  _ID: number;
  JEWELCHAT_ID: number | null;
  JID: string | null;
  CONTACT_NUMBER: number | null;
  CONTACT_NAME: string | null;
  PHONEBOOK_CONTACT_NAME: string | null;
  IS_GROUP: number;
  STATUS_MSG: string | null;
  IS_REGIS: number;
  IS_GROUP_ADMIN: number | null;
  IS_INVITED: number;
  IS_BLOCKED: number;
  IS_PHONEBOOK_CONTACT: number | null;
  UNREAD_COUNT: number;
  LAST_MSG_CREATED_TIME: number | null;
  MSG_TYPE: number | null;
  MSG_TEXT: string | null;
  SMALL_IMAGE: string | null;
  IMAGE_PATH: string | null;
  IS_ARCHIVED: number;
  IS_PINNED: number;
  PINNED_TIME: number | null;
  /** 1 once the user chose Continue/Add on the unknown-sender prompt (migration 007). */
  IS_UNKNOWN_ACCEPTED: number;
  /** 1 once we left, were removed from, or lost (deleted) this group; the chat stays listed read-only (migration 009). */
  IS_GROUP_LEFT: number;
  /** MUC Light room version the stored GroupMembers roster matches; null = unknown, refetch (migration 015). */
  GROUP_VERSION: string | null;
}

/** A `Contact` row rendered as a chat-list entry — same shape, different lens. */
export type Conversation = Contact;

export interface ChatMessage {
  _ID: number;
  IS_GROUP_MSG: number;
  MSG_TYPE: number | null;
  CREATED_DATE: string | null;
  CREATED_TIME: number | null;
  CHAT_ROOM_JID: string | null;
  CREATOR_JID: string | null;
  SENDER_NAME: string | null;
  SENDER_MSG_ID: string | null;
  IS_READ: number;
  TIME_READ: number | null;
  IS_DELIVERED: number;
  TIME_DELIVERED: number | null;
  IS_SUBMITTED: number;
  TIME_SUBMITTED: number | null;
  TIME_CREATED: number | null;
  IS_ERROR: number;
  JEWEL_TYPE: number | null;
  /** Verification code from the /getJewels batch JEWEL_TYPE was drawn from — see jewelPoolService.ts and PickedJewel. */
  JEWEL_CODE: string | null;
  IS_JEWEL_PICKED: number;
  MSG_TEXT: string | null;
  MEDIA_UPLOADED: number;
  MEDIA_CLOUD: string | null;
  MEDIA_CLOUD_THUMBNAIL: string | null;
  SEQUENCE: number;
  IS_REPLY: number;
  REPLY_PARENT: number | null;
  IS_FORWARD: number;
  MEDIA_WIDTH: number | null;
  MEDIA_HEIGHT: number | null;
  MEDIA_DURATION_MS: number | null;
  MEDIA_SIZE_BYTES: number | null;
  MEDIA_MIME: string | null;
  IS_STARRED: number;
  /** Migration 014. Text sent with a photo/video (or with a whole album, on
   * its first item). Null for every other message. */
  MEDIA_CAPTION?: string | null;
  /** Migration 014. The sender's album id, shared by every photo/video sent
   * together and the same on every device; null for a lone photo/video. */
  MEDIA_GROUP_ID?: string | null;
  /** Migration 014. 0-based position in its album. */
  MEDIA_GROUP_INDEX?: number | null;
}

export interface GroupMember {
  _ID: number;
  GROUP_JID: string | null;
  MEMBER_JID: string | null;
  AFFILIATION: string | null;
}

export interface MessageReaction {
  _ID: number;
  CHAT_ROOM_JID: string | null;
  /** The target message's SENDER_MSG_ID — only unique per author, so always
   * read together with TARGET_CREATOR_JID (migration 010). */
  SENDER_MSG_ID: string | null;
  /** The target message's CREATOR_JID as this device stored it. */
  TARGET_CREATOR_JID: string | null;
  IS_GROUP_MSG: number;
  REACTOR_JID: string | null;
  REACTOR_NAME: string | null;
  EMOJI: string | null;
  REACTED_TIME: number | null;
}

/** Per-member delivered/read tracking for a group message — see schema.ts's CREATE_MESSAGE_RECEIPT_TABLE. */
export interface MessageReceipt {
  _ID: number;
  CHAT_ROOM_JID: string | null;
  SENDER_MSG_ID: string | null;
  MEMBER_JID: string | null;
  IS_DELIVERED: number;
  TIME_DELIVERED: number | null;
  IS_READ: number;
  TIME_READ: number | null;
}

/** A JID's cached game-server identity — see schema.ts's CREATE_RESOLVED_IDENTITY_TABLE. */
export interface ResolvedIdentity {
  JEWELCHAT_ID: number | null;
  JID: string;
  PHONE: string | null;
  NAME: string | null;
  RESOLVED_TIME: number | null;
}

/** One emoji's aggregated reactions on a single message, for rendering a reaction pill. */
export interface ReactionGroup {
  emoji: string;
  count: number;
  reactorJids: string[];
  reactorNames: string[];
}

/**
 * UI-facing message status, derived from ChatMessage's discrete status
 * flags (IS_SUBMITTED/IS_DELIVERED/IS_READ/IS_ERROR) rather than stored
 * redundantly. See messageRepository.deriveMessageStatus.
 */
export type MessageStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

/**
 * Meaning of the ChatMessage.MSG_TYPE integer column — the column already
 * existed (always hardcoded to 0 until now), this just assigns meaning to
 * it. Only numbers what's actually implemented.
 *
 * SYSTEM rows (group created/renamed/roster changes) are synthesized
 * locally, never sent over the wire — CREATOR_JID is null and the UI
 * renders MSG_TEXT via SystemLabel instead of a MessageBubble.
 *
 * IMAGE/VIDEO reuse ChatMessage's existing MEDIA_CLOUD/MEDIA_CLOUD_THUMBNAIL
 * columns the same way STICKER/GIF do, plus the migration-004 metadata
 * columns (MEDIA_WIDTH/HEIGHT/DURATION_MS/SIZE_BYTES/MIME) — see
 * src/media/mediaUploadService.ts.
 *
 * VOICE reuses the same migration-004 columns, but only MEDIA_CLOUD (the S3
 * key)/MEDIA_DURATION_MS/MEDIA_SIZE_BYTES/MEDIA_MIME — no thumbnail, width,
 * or height (always null for this kind).
 */
export const MSG_TYPE = { TEXT: 0, STICKER: 1, GIF: 2, SYSTEM: 3, IMAGE: 4, VIDEO: 5, VOICE: 6 } as const;
