import { File } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Clipboard from 'expo-clipboard';
import { getAiDocumentUrl } from '../gameserver/aiApi';
import {
  AiDocumentExpiredError,
  copyDocumentText,
  forgetDocuments,
  isDocumentExpired,
  isDocumentOnPhone,
  loadDocumentPage,
  printDocument,
  withHtmlClass,
} from './aiDocumentService';
import type { AiDocument } from '../types/ai';

// In-memory stand-in for expo-file-system: file URI → contents.
const mockFiles = new Map<string, string>();
const mockDownloads: Record<string, string> = {};

jest.mock('expo-file-system', () => {
  const join = (parts: unknown[]): string =>
    parts.map((p) => (typeof p === 'string' ? p : (p as { uri: string }).uri).replace(/\/$/, '')).join('/');
  class MockFile {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    get exists() {
      return mockFiles.has(this.uri);
    }
    async text() {
      return mockFiles.get(this.uri) ?? '';
    }
    static downloadFileAsync = jest.fn(async (url: string, dest: MockFile) => {
      if (!(url in mockDownloads)) throw new Error('response has status: 404');
      mockFiles.set(dest.uri, mockDownloads[url]);
      return dest;
    });
  }
  class MockDirectory {
    uri: string;
    constructor(...parts: unknown[]) {
      this.uri = join(parts);
    }
    create() {}
    get exists() {
      return [...mockFiles.keys()].some((k) => k.startsWith(`${this.uri}/`));
    }
    delete() {
      for (const k of [...mockFiles.keys()]) if (k.startsWith(`${this.uri}/`)) mockFiles.delete(k);
    }
  }
  return { File: MockFile, Directory: MockDirectory, Paths: { document: 'file:///doc' } };
});
jest.mock('expo-print', () => ({ printAsync: jest.fn(async () => undefined) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn(async () => true) }));
jest.mock('../gameserver/aiApi', () => ({ getAiDocumentUrl: jest.fn() }));

const urlFor = getAiDocumentUrl as jest.Mock;

function doc(n: number): AiDocument {
  const id = `0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e${n}`;
  return {
    kind: 'report',
    title: 'Six cities',
    size: 'short',
    status: 'done',
    docId: id,
    prefix: `uploads/aidocs/7/${id}/`,
    progress: null,
    outline: [],
    sections: 1,
    charts: 0,
    units: 1,
  };
}

const PAGE = '<!doctype html><html lang="en"><head></head><body><h1>Six cities</h1></body></html>';

beforeEach(() => {
  jest.clearAllMocks();
  urlFor.mockImplementation(async (prefix: string, file: string) => `https://s3.test/${prefix}${file}`);
});

describe('loadDocumentPage', () => {
  it('downloads the page once, then reads it from the phone', async () => {
    const d = doc(1);
    mockDownloads[`https://s3.test/${d.prefix}page`] = PAGE;
    expect(isDocumentOnPhone(d)).toBe(false);
    await expect(loadDocumentPage(d)).resolves.toBe(PAGE);
    await expect(loadDocumentPage(d)).resolves.toBe(PAGE);
    expect(urlFor).toHaveBeenCalledTimes(1);
    expect(urlFor).toHaveBeenCalledWith(d.prefix, 'page');
    expect(isDocumentOnPhone(d)).toBe(true);
  });

  it('a 403/404 means the server copy is gone, and is remembered', async () => {
    const d = doc(2);
    await expect(loadDocumentPage(d)).rejects.toBeInstanceOf(AiDocumentExpiredError);
    expect(isDocumentExpired(d)).toBe(true);
    await expect(loadDocumentPage(d)).rejects.toBeInstanceOf(AiDocumentExpiredError);
    expect(urlFor).toHaveBeenCalledTimes(1);
    expect(File.downloadFileAsync).toHaveBeenCalledTimes(1);
  });

  it('other failures are not expiry', async () => {
    const d = doc(3);
    urlFor.mockRejectedValueOnce(new Error('offline'));
    await expect(loadDocumentPage(d)).rejects.toThrow('offline');
    expect(isDocumentExpired(d)).toBe(false);
  });

  it('refuses a document that cannot be opened', async () => {
    await expect(loadDocumentPage({ ...doc(4), status: 'failed' })).rejects.toThrow();
    expect(urlFor).not.toHaveBeenCalled();
  });
});

describe('copy, print and forget', () => {
  it('copies the title and the Markdown as plain text', async () => {
    const d = doc(5);
    mockDownloads[`https://s3.test/${d.prefix}source`] = '## Delhi\n\n**33 million** people.';
    await copyDocumentText(d);
    const text = (Clipboard.setStringAsync as jest.Mock).mock.calls[0][0] as string;
    expect(text.startsWith('Six cities\n\nDelhi')).toBe(true);
    expect(text).toContain('33 million people.');
    expect(text).not.toContain('**');
  });

  it('prints the page in its print look', async () => {
    const d = doc(6);
    mockDownloads[`https://s3.test/${d.prefix}page`] = PAGE;
    await printDocument(d);
    expect((Print.printAsync as jest.Mock).mock.calls[0][0].html).toContain('<html class="print" lang="en">');
  });

  it('forgets the phone copy of a deleted chat\'s documents', async () => {
    const d = doc(7);
    mockDownloads[`https://s3.test/${d.prefix}page`] = PAGE;
    await loadDocumentPage(d);
    forgetDocuments([d]);
    expect(isDocumentOnPhone(d)).toBe(false);
  });
});

describe('withHtmlClass', () => {
  it('adds a class to <html>, keeping one that is there', () => {
    expect(withHtmlClass('<html lang="en">', 'theme-dark')).toBe('<html class="theme-dark" lang="en">');
    expect(withHtmlClass('<html class="x" lang="en">', 'print')).toBe('<html class="print x" lang="en">');
  });
});
