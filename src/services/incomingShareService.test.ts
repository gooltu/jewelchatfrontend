import type { ResolvedSharePayload } from 'expo-sharing';

import { MAX_SHARED_ITEMS, stageIncomingShare } from './incomingShareService';

jest.mock('./chatService', () => ({ sendImageMessage: jest.fn(), sendVideoMessage: jest.fn() }));
jest.mock('../media/mediaUploadService', () => ({
  checkMediaCaps: jest.fn(() => ({ ok: true })),
  prepareImageForUpload: jest.fn(),
  prepareVideoForUpload: jest.fn(),
}));
jest.mock('../media/sharedMedia', () => ({
  stageSharedFile: jest.fn(async (uri: string, kind: string, mimeType: string | null) => ({
    uri: `file:///cache/incomingShares/${uri.split('/').pop()}`,
    kind,
    mimeType,
    sizeBytes: 1,
  })),
  discardStagedFiles: jest.fn(),
  copyStagedFile: jest.fn(),
  toPickedMedia: jest.fn(),
}));

function payload(overrides: Partial<ResolvedSharePayload>): ResolvedSharePayload {
  return {
    value: '',
    shareType: 'file',
    mimeType: undefined,
    contentUri: 'file:/data/cache/expo-sharing/x/a.bin',
    contentType: 'file',
    contentMimeType: null,
    contentSize: 1,
    originalName: null,
    ...overrides,
  } as ResolvedSharePayload;
}

describe('stageIncomingShare', () => {
  it('keeps photos and videos, by content type or MIME fallback, and counts the rest', async () => {
    const result = await stageIncomingShare([
      payload({ contentType: 'image', contentUri: 'file:/c/1.jpg', contentMimeType: 'image/jpeg' }),
      payload({ contentType: 'file', contentUri: 'file:/c/2.mp4', contentMimeType: 'video/mp4' }),
      payload({ contentType: 'text', contentUri: null, shareType: 'text', value: 'hi' }),
      payload({ contentType: 'file', contentUri: 'file:/c/3.pdf', contentMimeType: 'application/pdf' }),
    ]);
    expect(result.items.map((item) => item.kind)).toEqual(['image', 'video']);
    expect(result.unsupportedCount).toBe(2);
    expect(result.droppedCount).toBe(0);
  });

  it(`caps a share at ${MAX_SHARED_ITEMS} items`, async () => {
    const many = Array.from({ length: MAX_SHARED_ITEMS + 3 }, (_, i) =>
      payload({ contentType: 'image', contentUri: `file:/c/${i}.jpg` }),
    );
    const result = await stageIncomingShare(many);
    expect(result.items).toHaveLength(MAX_SHARED_ITEMS);
    expect(result.droppedCount).toBe(3);
  });
});
