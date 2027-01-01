import { MSG_TYPE, type ChatMessage } from '../types/chat';

/**
 * A photo/video's album key in its room: the sender's MEDIA_GROUP_ID is only
 * unique per sender, so the creator is part of it. Null for anything that
 * isn't an album photo/video.
 */
export function albumKeyOf(message: ChatMessage): string | null {
  if (!message.MEDIA_GROUP_ID) return null;
  if (message.MSG_TYPE !== MSG_TYPE.IMAGE && message.MSG_TYPE !== MSG_TYPE.VIDEO) return null;
  return `${message.CREATOR_JID ?? ''}|${message.MEDIA_GROUP_ID}`;
}

/** One list row: a single message, or two or more album items drawn as one bubble. */
export type MessageRun =
  | { kind: 'single'; message: ChatMessage }
  | {
      kind: 'album';
      /** Album order (MEDIA_GROUP_INDEX, then SEQUENCE). */
      items: ChatMessage[];
    };

/**
 * Groups consecutive messages of one album into one run, keeping the input
 * order otherwise. Works on either list order (ChatDetailScreen passes
 * newest-first). Items of one album that are not next to each other (another
 * message arrived in between, e.g. in a busy group) form separate runs; a run
 * of one item is a plain message.
 */
export function groupAlbumRuns(messages: ChatMessage[]): MessageRun[] {
  const runs: MessageRun[] = [];
  let index = 0;
  while (index < messages.length) {
    const message = messages[index]!;
    const key = albumKeyOf(message);
    let end = index + 1;
    if (key) {
      while (end < messages.length && albumKeyOf(messages[end]!) === key) end += 1;
    }
    if (end - index >= 2) {
      runs.push({ kind: 'album', items: sortAlbumItems(messages.slice(index, end)) });
    } else {
      runs.push({ kind: 'single', message });
    }
    index = end;
  }
  return runs;
}

export function sortAlbumItems(items: ChatMessage[]): ChatMessage[] {
  return [...items].sort(
    (a, b) =>
      (a.MEDIA_GROUP_INDEX ?? 0) - (b.MEDIA_GROUP_INDEX ?? 0) ||
      (a.SEQUENCE ?? 0) - (b.SEQUENCE ?? 0),
  );
}

/** The album's caption: carried by its first item, but take any item's if that one is missing. */
export function albumCaption(items: ChatMessage[]): string | null {
  for (const item of items) {
    if (item.MEDIA_CAPTION?.trim()) return item.MEDIA_CAPTION;
  }
  return null;
}
