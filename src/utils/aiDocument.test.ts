import {
  answersUsed,
  applyDocumentEvent,
  docIdFromPrefix,
  documentMessageText,
  isDocPrefix,
  isOpenable,
  outlineSummary,
  parseDocument,
  serializeDocument,
  sharedDocument,
} from './aiDocument';
import type { AiDocument, AiStreamEvent } from '../types/ai';

const DOC_ID = '0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8';
const PREFIX = `uploads/aidocs/7/${DOC_ID}/`;

function run(events: AiStreamEvent[]): AiDocument | null {
  return events.reduce<AiDocument | null>((doc, e) => applyDocumentEvent(doc, e), null);
}

describe('applyDocumentEvent', () => {
  it('builds a document from the stream: announced, writing with progress, done', () => {
    const announced = run([{ type: 'document', kind: 'report', size: 'long', title: '  Six  cities ', outline: ['Delhi', 'Mumbai'] }]);
    expect(announced).toMatchObject({ kind: 'report', title: 'Six cities', size: 'long', status: 'writing', prefix: null });

    const writing = run([
      { type: 'document', kind: 'report', size: 'long', title: 'Six cities', outline: [] },
      { type: 'document_start', docId: DOC_ID, prefix: PREFIX, size: 'long', units: 3 },
      { type: 'document_progress', section: 2, of: 6 },
    ]);
    expect(writing).toMatchObject({ status: 'writing', prefix: PREFIX, units: 3, progress: { section: 2, of: 6 } });

    const done = applyDocumentEvent(writing, {
      type: 'document_done',
      docId: DOC_ID,
      prefix: PREFIX,
      status: 'done',
      size: 'short',
      units: 1,
      sections: 6,
      charts: 2,
    });
    // A long document that came out short is charged as short.
    expect(done).toMatchObject({ status: 'done', size: 'short', units: 1, sections: 6, charts: 2, progress: null });
    expect(answersUsed(done!)).toBe(2);
  });

  it('marks a failed document and ignores events that are not about one', () => {
    expect(run([{ type: 'delta', t: 'hi' }])).toBeNull();
    const failed = run([
      { type: 'document', kind: 'guide', size: 'short', title: 'T', outline: [] },
      { type: 'document_failed', code: 'store_failed' },
    ]);
    expect(failed?.status).toBe('failed');
    expect(isOpenable(failed)).toBe(false);
  });

  it('reads an unknown kind as a report', () => {
    expect(run([{ type: 'document', kind: 'code' as never, size: 'short', title: 'T', outline: [] }])?.kind).toBe('report');
  });
});

describe('parseDocument', () => {
  const done: AiDocument = {
    kind: 'data',
    title: 'Rain',
    size: 'short',
    status: 'done',
    docId: DOC_ID,
    prefix: PREFIX,
    progress: null,
    outline: ['Mumbai', 'Delhi', ' '],
    sections: 2,
    charts: 1,
    units: 1,
  };

  it('round-trips a stored document', () => {
    expect(parseDocument(serializeDocument(done))).toEqual(done);
    expect(isOpenable(parseDocument(serializeDocument(done)))).toBe(true);
  });

  it('is null for nothing or bad JSON', () => {
    expect(parseDocument(null)).toBeNull();
    expect(parseDocument('{')).toBeNull();
  });

  it('never trusts a prefix that is not a document prefix', () => {
    const doc = parseDocument(JSON.stringify({ ...done, prefix: 'uploads/media/7/a.jpg' }));
    expect(doc).toMatchObject({ prefix: null, status: 'failed' });
  });

  it('takes the docId from the prefix, not the JSON', () => {
    expect(parseDocument(JSON.stringify({ ...done, docId: 'other' }))?.docId).toBe(DOC_ID);
  });

  it('says what a card shows', () => {
    expect(outlineSummary(done)).toBe('Mumbai · Delhi');
    expect(documentMessageText(done)).toBe('📄 Rain');
    expect(sharedDocument(done)).toMatchObject({ units: null, outline: [] });
  });
});

describe('prefixes', () => {
  it('accepts only uploads/aidocs/<userId>/<uuid>/', () => {
    expect(isDocPrefix(PREFIX)).toBe(true);
    expect(isDocPrefix(`uploads/aidocs/7/${DOC_ID}`)).toBe(false);
    expect(isDocPrefix(`uploads/aidocs/x/${DOC_ID}/`)).toBe(false);
    expect(isDocPrefix(42)).toBe(false);
    expect(docIdFromPrefix(PREFIX)).toBe(DOC_ID);
  });
});
