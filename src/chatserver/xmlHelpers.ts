/**
 * Generic XML child-lookup helpers shared across the chatserver/ stanza
 * parsers (stropheEvents.ts, messageArchive.ts, muclight.ts). Split into
 * their own module — rather than living on stropheEvents.ts, which several
 * of these consumers also need to import for other reasons — specifically
 * to avoid a circular import between stropheEvents.ts and muclight.ts.
 */

import { MSG_TYPE } from '../types/chat';

/**
 * Namespace of the app's `<meta type forwarded/>` child element. It carries
 * the same MSG_TYPE / IS_FORWARD values as the message's top-level `msgtype` /
 * `forwarded` attributes, because the group server drops those attributes:
 * MongooseIM's mod_muc_light (6.6.0, mod_muc_light_codec_modern) keeps only a
 * groupchat message's `id` and child elements, and rebuilds every copy it
 * delivers or archives with just `id`, `type`, `from` (and `to`). Child
 * elements survive, so the kind travels in one. 1:1 messages keep their
 * attributes, which older app versions still read.
 */
export const MESSAGE_META_NS = 'urn:jewelchat:msg:0';

export function firstChildByTagName(elem: Element, tagName: string): Element | null {
  const nodes = elem.getElementsByTagName(tagName);
  return nodes.length > 0 ? nodes[0] : null;
}

export function firstChildByTagNameNs(elem: Element, tagName: string, ns: string): Element | null {
  const nodes = elem.getElementsByTagName(tagName);
  for (let i = 0; i < nodes.length; i += 1) {
    const node = nodes[i];
    if (node && node.getAttribute('xmlns') === ns) return node;
  }
  return null;
}

/**
 * Reads the app's bare `<media link thumbnail duration/>` element (see
 * syncService.ts). The RN DOM polyfill returns '' rather than null for a
 * missing attribute, so '' counts as absent: otherwise a photo (no
 * `duration`) was stored with MEDIA_DURATION_MS = 0 and a thumbnail of ''.
 */
export function readMediaElement(mediaElem: Element | null): {
  link: string | null;
  thumbnail: string | null;
  durationMs: number | null;
} {
  const attr = (name: string): string | null => mediaElem?.getAttribute(name) || null;
  const duration = Number(attr('duration') ?? NaN);
  return {
    link: attr('link'),
    thumbnail: attr('thumbnail'),
    durationMs: Number.isFinite(duration) ? Math.round(duration) : null,
  };
}

const KNOWN_MSG_TYPES = new Set<number>(Object.values(MSG_TYPE));

/** A wire value as a known MSG_TYPE, or null (missing, '' from the polyfill, junk). */
function asMsgType(value: string | null | undefined): number | null {
  if (value === null || value === undefined || value.trim() === '') return null;
  const n = Number(value);
  return Number.isInteger(n) && KNOWN_MSG_TYPES.has(n) ? n : null;
}

/**
 * The kind of a received `<message/>` (live or archived) and whether it was
 * forwarded. First match wins:
 *   1. the `<meta xmlns=MESSAGE_META_NS type forwarded/>` child (survives groups),
 *   2. the top-level `msgtype` / `forwarded` attributes (1:1, older senders),
 *   3. for the kind only: `<media number/>`, which every media message has
 *      carried all along, so group media from older senders still renders.
 * Falls back to TEXT / not forwarded.
 */
export function readMessageKind(message: Element): { msgType: number; isForwarded: boolean } {
  const meta = firstChildByTagNameNs(message, 'meta', MESSAGE_META_NS);
  const media = firstChildByTagName(message, 'media');
  const msgType =
    asMsgType(meta?.getAttribute('type')) ??
    asMsgType(message.getAttribute('msgtype')) ??
    asMsgType(media?.getAttribute('number')) ??
    MSG_TYPE.TEXT;
  const isForwarded =
    meta?.getAttribute('forwarded') === '1' || message.getAttribute('forwarded') === '1';
  return { msgType, isForwarded };
}

/**
 * A photo/video's caption and album membership (receiptStanzas
 * .withMediaExtrasElements). Absent or blank values come back null; an album
 * needs an id and a whole, non-negative index.
 */
export function readMediaExtras(message: Element): {
  caption: string | null;
  album: { id: string; index: number } | null;
} {
  const captionElem = firstChildByTagNameNs(message, 'caption', MESSAGE_META_NS);
  const caption = captionElem?.textContent?.trim() ? captionElem.textContent : null;
  const albumElem = firstChildByTagNameNs(message, 'album', MESSAGE_META_NS);
  const id = albumElem?.getAttribute('id') || null;
  const index = Number(albumElem?.getAttribute('index') || NaN);
  const album = id && Number.isInteger(index) && index >= 0 ? { id, index } : null;
  return { caption, album };
}

/**
 * The quoted parent from a message's bare `<reply id creator/>` element (see
 * receiptStanzas.withReplyElement): its SENDER_MSG_ID and CREATOR_JID as the
 * sender stored them. Null when absent or incomplete ('' counts as absent).
 */
export function readReplyElement(message: Element): { id: string; creator: string } | null {
  const reply = firstChildByTagName(message, 'reply');
  const id = reply?.getAttribute('id') || null;
  const creator = reply?.getAttribute('creator') || null;
  return id && creator ? { id, creator } : null;
}
