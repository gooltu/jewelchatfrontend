import type { AiDocKind, AiDocSize, AiDocStatus, AiDocument, AiStreamEvent } from '../types/ai';

/**
 * Jewel AI documents, the pure part (no React, no native modules): the JSON
 * stored on AiMessage.DOCUMENT and ChatMessage.AI_DOCUMENT, how stream events
 * build one up, and the wording the card shows. Network, cache and screens
 * are services/aiDocumentService.ts.
 */

export const DOC_KINDS: readonly AiDocKind[] = ['report', 'study', 'letter', 'data', 'guide'];

/** The server's prefix shape: `uploads/aidocs/<userId>/<uuid>/`. Anything else
 * (from a stanza, say) is not a document, so it is never sent to the server. */
const PREFIX_RE = /^uploads\/aidocs\/\d{1,10}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/$/;
const DOC_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const TITLE_MAX = 160;

export function isDocPrefix(value: unknown): value is string {
  return typeof value === 'string' && PREFIX_RE.test(value);
}

/** The docId inside a prefix (its last path segment). */
export function docIdFromPrefix(prefix: string): string | null {
  const id = prefix.split('/').filter(Boolean).pop() ?? '';
  return DOC_ID_RE.test(id) ? id : null;
}

function kindOf(value: unknown): AiDocKind {
  return DOC_KINDS.includes(value as AiDocKind) ? (value as AiDocKind) : 'report';
}

function sizeOf(value: unknown): AiDocSize {
  return value === 'long' ? 'long' : 'short';
}

function countOf(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}

function titleOf(value: unknown): string {
  const t = typeof value === 'string' ? value.replace(/\s+/g, ' ').trim() : '';
  return (t || 'Untitled document').slice(0, TITLE_MAX);
}

/** A document as the `document` event announces it, before anything is written. */
export function newDocument(event: Extract<AiStreamEvent, { type: 'document' }>): AiDocument {
  return {
    kind: kindOf(event.kind),
    title: titleOf(event.title),
    size: sizeOf(event.size),
    status: 'writing',
    docId: null,
    prefix: null,
    progress: null,
    outline: Array.isArray(event.outline) ? event.outline.filter((s) => typeof s === 'string').slice(0, 12) : [],
    sections: null,
    charts: null,
    units: null,
  };
}

/** Folds one stream event into the document. Events that aren't about it return it unchanged. */
export function applyDocumentEvent(doc: AiDocument | null, event: AiStreamEvent): AiDocument | null {
  if (event.type === 'document') return newDocument(event);
  if (!doc) return null;
  switch (event.type) {
    case 'document_start':
      return { ...doc, docId: event.docId, prefix: event.prefix, size: sizeOf(event.size), units: event.units };
    case 'document_progress':
      return { ...doc, progress: { section: event.section, of: event.of } };
    case 'document_done':
      return {
        ...doc,
        status: event.status,
        docId: event.docId,
        prefix: event.prefix,
        size: sizeOf(event.size),
        units: event.units,
        sections: event.sections,
        charts: event.charts,
        progress: null,
      };
    case 'document_failed':
      return { ...doc, status: 'failed', progress: null };
    default:
      return doc;
  }
}

/**
 * A stored document, or null when the JSON is missing or not one. A document
 * still `writing` when it was stored was cut off (the app was killed): it is
 * read as failed, since the server gives those answers back.
 */
export function parseDocument(json: string | null | undefined): AiDocument | null {
  if (!json) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object') return null;
  const prefix = isDocPrefix(raw.prefix) ? raw.prefix : null;
  const statuses: AiDocStatus[] = ['writing', 'done', 'partial', 'failed'];
  let status: AiDocStatus = statuses.includes(raw.status as AiDocStatus) ? (raw.status as AiDocStatus) : 'failed';
  if ((status === 'done' || status === 'partial') && !prefix) status = 'failed';
  const progress = raw.progress as AiDocument['progress'];
  return {
    kind: kindOf(raw.kind),
    title: titleOf(raw.title),
    size: sizeOf(raw.size),
    status,
    docId: prefix ? docIdFromPrefix(prefix) : null,
    prefix,
    progress:
      progress && typeof progress === 'object' && Number.isFinite(progress.section)
        ? { section: progress.section, of: countOf(progress.of) }
        : null,
    outline: Array.isArray(raw.outline) ? (raw.outline as unknown[]).filter((s): s is string => typeof s === 'string').slice(0, 12) : [],
    sections: countOf(raw.sections),
    charts: countOf(raw.charts),
    units: countOf(raw.units),
  };
}

export function serializeDocument(doc: AiDocument): string {
  return JSON.stringify(doc);
}

/** A document that can be opened: finished (or kept unfinished) and stored. */
export function isOpenable(doc: AiDocument | null): doc is AiDocument & { prefix: string; docId: string } {
  return !!doc && (doc.status === 'done' || doc.status === 'partial') && !!doc.prefix && !!doc.docId;
}

/** What a chat message carries when a document is sent (`<aidoc/>`): no cost, no progress. */
export function sharedDocument(doc: AiDocument): AiDocument {
  return { ...doc, progress: null, outline: [], units: null };
}

/** The text a document message carries for previews, copies and older apps. */
export function documentMessageText(doc: AiDocument): string {
  return `📄 ${doc.title}`;
}

/** A one-line summary from the announced outline: "Delhi · Mumbai · Kolkata". */
export function outlineSummary(doc: AiDocument): string | undefined {
  const parts = doc.outline.map((s) => s.trim()).filter(Boolean);
  return parts.length ? parts.join(' · ') : undefined;
}

/** All answers a document used, the chat reply's own included (for "Uses 2 answers"). */
export function answersUsed(doc: AiDocument): number | undefined {
  return doc.units ? doc.units + 1 : undefined;
}
