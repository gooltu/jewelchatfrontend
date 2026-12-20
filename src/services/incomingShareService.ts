import type { ResolvedSharePayload } from 'expo-sharing';
import {
  checkMediaCaps,
  prepareImageForUpload,
  prepareVideoForUpload,
} from '../media/mediaUploadService';
import {
  copyStagedFile,
  discardStagedFiles,
  stageSharedFile,
  toPickedMedia,
  type SharedMediaItem,
} from '../media/sharedMedia';
import * as chatService from './chatService';

export type { SharedMediaItem } from '../media/sharedMedia';

/** More than this many files in one share are cut to the first N. */
export const MAX_SHARED_ITEMS = 10;

export interface StagedShare {
  items: SharedMediaItem[];
  /** Shared things that aren't a photo or video (text, links, PDFs…), or failed to copy. */
  unsupportedCount: number;
  /** Photos/videos beyond MAX_SHARED_ITEMS that were dropped. */
  droppedCount: number;
}

function mediaKind(payload: ResolvedSharePayload): SharedMediaItem['kind'] | null {
  if (payload.contentType === 'image') return 'image';
  if (payload.contentType === 'video') return 'video';
  // Some galleries share with a generic `file` type; fall back to the MIME type.
  const mime = payload.contentMimeType ?? payload.mimeType ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('video/')) return 'video';
  return null;
}

/**
 * Copies the photos and videos of an incoming share into our own cache
 * folder. Must run before clearSharedPayloads(), which deletes expo-sharing's
 * copies.
 */
export async function stageIncomingShare(payloads: ResolvedSharePayload[]): Promise<StagedShare> {
  const items: SharedMediaItem[] = [];
  let unsupportedCount = 0;
  let droppedCount = 0;
  for (const payload of payloads) {
    const kind = mediaKind(payload);
    if (!kind || !payload.contentUri) {
      unsupportedCount += 1;
      continue;
    }
    if (items.length >= MAX_SHARED_ITEMS) {
      droppedCount += 1;
      continue;
    }
    try {
      items.push(await stageSharedFile(payload.contentUri, kind, payload.contentMimeType ?? payload.mimeType ?? null));
    } catch (error) {
      if (__DEV__) console.log('[incomingShareService] staging failed:', error);
      unsupportedCount += 1;
    }
  }
  return { items, unsupportedCount, droppedCount };
}

export interface ShareTarget {
  jid: string;
  isGroup: boolean;
}

export interface SendSharedMediaResult {
  /** Messages written (one per item per target). */
  sentCount: number;
  /** User-facing reasons for items that were skipped (cap overage or a prepare failure), deduplicated. */
  errors: string[];
}

/**
 * Sends every shared item to every target, in shared order, through the
 * same offline-first path as the in-chat gallery picker: cap check, prepare
 * (downscale / poster frame) into pendingUploads, then
 * chatService.sendImageMessage/sendVideoMessage, which writes the row and
 * uploads in the background. Staged copies are removed afterwards.
 */
export async function sendSharedMedia(
  items: SharedMediaItem[],
  targets: ShareTarget[],
  senderJid: string,
): Promise<SendSharedMediaResult> {
  const errors = new Set<string>();
  let sentCount = 0;

  try {
    for (const item of items) {
      let asset;
      try {
        asset = await toPickedMedia(item);
      } catch (error) {
        if (__DEV__) console.log('[incomingShareService] probing failed:', error);
        errors.add("Some files couldn't be read.");
        continue;
      }
      const capCheck = checkMediaCaps(asset);
      if (!capCheck.ok) {
        errors.add(capCheck.reason ?? "Some files can't be sent.");
        continue;
      }

      for (const target of targets) {
        try {
          const base = {
            chatRoomJid: target.jid,
            isGroupMsg: target.isGroup,
            senderJid,
            senderName: null,
          };
          if (item.kind === 'video') {
            // prepareVideoForUpload moves its source, so each target gets its own copy.
            const prepared = await prepareVideoForUpload({ ...asset, uri: await copyStagedFile(item) });
            await chatService.sendVideoMessage({ ...base, prepared });
          } else {
            // prepareImageForUpload writes a new file and leaves the source alone.
            const prepared = await prepareImageForUpload(asset);
            await chatService.sendImageMessage({ ...base, prepared });
          }
          sentCount += 1;
        } catch (error) {
          if (__DEV__) console.log('[incomingShareService] send failed:', error);
          errors.add("Some files couldn't be prepared.");
        }
      }
    }
  } finally {
    discardStagedFiles(items);
  }

  return { sentCount, errors: Array.from(errors) };
}

/** Share cancelled: drop the staged copies. */
export function discardIncomingShare(items: SharedMediaItem[]): void {
  discardStagedFiles(items);
}
