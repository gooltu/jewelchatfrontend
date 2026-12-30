import { Directory, File, Paths } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Clipboard from 'expo-clipboard';
import { getAiDocumentUrl } from '../gameserver/aiApi';
import { isMissingObjectError } from '../media/mediaExpiry';
import { markdownToPlainText } from '@components/design-system/markdown';
import { isOpenable } from '../utils/aiDocument';
import type { AiDocument } from '../types/ai';

/**
 * Jewel AI documents on this phone (ServerProjextX "Jewel AI documents"):
 * the page (`page.html`) and its Markdown (`source.md`) live in S3 under the
 * document's prefix, and are fetched through a 5-minute signed URL
 * (`POST /ai/documents/url`), like chat media.
 *
 * - Each file is kept in `<documents>/aiDocs/<docId>/` once fetched, so a
 *   document opens offline and still opens after S3 has deleted it.
 * - S3 answering 403/404 means the server's copy is gone: AiDocumentExpiredError.
 * - The asker's phone fetches both files as soon as the document is done
 *   (prefetchDocument); anyone it was sent to fetches on first open.
 * - Screens reach this only through this module.
 */

type DocFile = 'page' | 'source';
const FILE_NAMES: Record<DocFile, string> = { page: 'page.html', source: 'source.md' };

export class AiDocumentExpiredError extends Error {
  constructor() {
    super('Document expired');
    this.name = 'AiDocumentExpiredError';
  }
}

/** Prefixes S3 no longer has, for this run, so a second open doesn't ask again. */
const expired = new Set<string>();
const inFlight = new Map<string, Promise<File>>();

function docDir(docId: string): Directory {
  const dir = new Directory(Paths.document, 'aiDocs', docId);
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

function cachedFile(doc: { docId: string }, file: DocFile): File {
  return new File(docDir(doc.docId), FILE_NAMES[file]);
}

/** Whether this phone has the document's page, so it opens without the network. */
export function isDocumentOnPhone(doc: AiDocument | null): boolean {
  if (!isOpenable(doc)) return false;
  try {
    return cachedFile(doc, 'page').exists;
  } catch {
    return false;
  }
}

/** Whether S3 has said the document is gone (and it isn't on this phone). */
export function isDocumentExpired(doc: AiDocument | null): boolean {
  return !!doc?.prefix && expired.has(doc.prefix) && !isDocumentOnPhone(doc);
}

async function fetchFile(doc: AiDocument, file: DocFile): Promise<File> {
  if (!isOpenable(doc)) throw new Error('Not an openable document');
  const target = cachedFile(doc, file);
  if (target.exists) return target;
  if (expired.has(doc.prefix)) throw new AiDocumentExpiredError();
  const key = `${doc.prefix}${file}`;
  const pending = inFlight.get(key);
  if (pending) return pending;
  const run = (async () => {
    try {
      const url = await getAiDocumentUrl(doc.prefix, file);
      return await File.downloadFileAsync(url, target, { idempotent: true });
    } catch (err) {
      if (isMissingObjectError(err)) {
        expired.add(doc.prefix);
        throw new AiDocumentExpiredError();
      }
      throw err;
    }
  })();
  inFlight.set(key, run);
  try {
    return await run;
  } finally {
    inFlight.delete(key);
  }
}

/** The page's HTML, from this phone or downloaded (then kept). */
export async function loadDocumentPage(doc: AiDocument): Promise<string> {
  return (await fetchFile(doc, 'page')).text();
}

/** Fetches both files in the background (the asker's phone, right after writing). */
export function prefetchDocument(doc: AiDocument): void {
  if (!isOpenable(doc)) return;
  void fetchFile(doc, 'page')
    .then(() => fetchFile(doc, 'source'))
    .catch((err) => {
      if (__DEV__) console.log('[aiDocumentService] prefetch failed', err);
    });
}

/** The document as plain text (its Markdown, simplified), for Copy. */
export async function documentPlainText(doc: AiDocument): Promise<string> {
  const markdown = await (await fetchFile(doc, 'source')).text();
  return `${doc.title}\n\n${markdownToPlainText(markdown)}`.trim();
}

export async function copyDocumentText(doc: AiDocument): Promise<void> {
  await Clipboard.setStringAsync(await documentPlainText(doc));
}

/** Adds a class to the page's `<html>` (theme-dark, theme-light or print). */
export function withHtmlClass(html: string, cls: string): string {
  return /<html\b[^>]*\bclass="/i.test(html)
    ? html.replace(/(<html\b[^>]*\bclass=")/i, `$1${cls} `)
    : html.replace(/<html\b/i, `<html class="${cls}"`);
}

/**
 * The system print dialog with the page in its print look, where "Save as
 * PDF" saves it. Nothing is shared with another app.
 */
export async function printDocument(doc: AiDocument): Promise<void> {
  const html = await loadDocumentPage(doc);
  await Print.printAsync({ html: withHtmlClass(html, 'print') });
}

/** Deletes this phone's copies (a deleted AI chat takes its documents with it). */
export function forgetDocuments(docs: AiDocument[]): void {
  for (const doc of docs) {
    if (!doc.docId) continue;
    try {
      const dir = new Directory(Paths.document, 'aiDocs', doc.docId);
      if (dir.exists) dir.delete();
    } catch {
      // Nothing to delete.
    }
  }
}
