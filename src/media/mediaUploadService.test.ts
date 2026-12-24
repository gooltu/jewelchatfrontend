import {
  prepareVideoForUpload,
  scaleToMaxDimension,
  VIDEO_BITRATE,
  VIDEO_MAX_DIMENSION,
  type PickedMedia,
} from './mediaUploadService';

const mockSizes = new Map<string, number>();
const mockDeleted: string[] = [];
const mockMoved: { from: string; to: string }[] = [];

jest.mock('expo-file-system', () => {
  class File {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    get exists() {
      return mockSizes.has(this.uri);
    }
    get size() {
      return mockSizes.get(this.uri) ?? 0;
    }
    delete() {
      mockDeleted.push(this.uri);
      mockSizes.delete(this.uri);
    }
    async move(dest: File) {
      mockMoved.push({ from: this.uri, to: dest.uri });
      mockSizes.set(dest.uri, mockSizes.get(this.uri) ?? 0);
      mockSizes.delete(this.uri);
      this.uri = dest.uri;
    }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) {
      this.uri = parts.map((p) => (typeof p === 'string' ? p : p.uri)).join('/');
    }
    get exists() {
      return true;
    }
    create() {}
  }
  return { File, Directory, Paths: { document: { uri: 'file:///doc' }, cache: { uri: 'file:///cache' } } };
});

jest.mock('expo-video', () => ({
  createVideoPlayer: () => ({
    status: 'readyToPlay',
    generateThumbnailsAsync: async () => [],
    release: () => {},
  }),
}));
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: { JPEG: 'jpeg' } }));
jest.mock('@gameserver/getUploadUrlApi', () => ({ getUploadUrl: jest.fn() }));
jest.mock('@gameserver/getDownloadUrlApi', () => ({ getDownloadUrl: jest.fn() }));
jest.mock('./s3Upload', () => ({ putFileToSignedUrl: jest.fn() }));

const mockCompress = jest.fn();
jest.mock('react-native-compressor', () => ({ Video: { compress: (...args: unknown[]) => mockCompress(...args) } }));

const SOURCE = 'file:///picker/clip.mov';
const OUTPUT = 'file:///cache/compressed.mp4';

function pickedVideo(): PickedMedia {
  return {
    uri: SOURCE,
    type: 'video',
    width: 1920,
    height: 1080,
    duration: 12_345.6,
    mimeType: 'video/quicktime',
  } as PickedMedia;
}

beforeEach(() => {
  mockSizes.clear();
  mockDeleted.length = 0;
  mockMoved.length = 0;
  mockCompress.mockReset();
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  mockSizes.set(SOURCE, 40_000_000);
});

describe('scaleToMaxDimension', () => {
  it('scales the long edge down and keeps the ratio', () => {
    expect(scaleToMaxDimension(1920, 1080, 1280)).toEqual({ width: 1280, height: 720 });
    expect(scaleToMaxDimension(1080, 1920, 1280)).toEqual({ width: 720, height: 1280 });
  });

  it('never scales up, and passes unknown sizes through', () => {
    expect(scaleToMaxDimension(640, 360, 1280)).toEqual({ width: 640, height: 360 });
    expect(scaleToMaxDimension(0, 0, 1280)).toEqual({ width: null, height: null });
  });
});

describe('prepareVideoForUpload', () => {
  it('sends the compressed 720p MP4 and removes the original', async () => {
    mockCompress.mockImplementation(async () => {
      mockSizes.set(OUTPUT, 3_000_000);
      return OUTPUT;
    });

    const prepared = await prepareVideoForUpload(pickedVideo());

    expect(mockCompress).toHaveBeenCalledWith(SOURCE, {
      compressionMethod: 'manual',
      maxSize: VIDEO_MAX_DIMENSION,
      bitrate: VIDEO_BITRATE,
      preserveMetadata: false,
    });
    expect(mockMoved).toEqual([{ from: OUTPUT, to: prepared.localUri }]);
    expect(prepared.localUri).toMatch(/\.mp4$/);
    expect(mockDeleted).toContain(SOURCE);
    expect(prepared).toMatchObject({
      width: 1280,
      height: 720,
      durationMs: 12_346,
      sizeBytes: 3_000_000,
      mimeType: 'video/mp4',
    });
  });

  it('sends the original when compression fails', async () => {
    mockCompress.mockRejectedValue(new Error('codec unavailable'));

    const prepared = await prepareVideoForUpload(pickedVideo());

    expect(mockMoved).toEqual([{ from: SOURCE, to: prepared.localUri }]);
    expect(prepared.localUri).toMatch(/\.mov$/);
    expect(prepared).toMatchObject({ width: 1920, height: 1080, sizeBytes: 40_000_000, mimeType: 'video/quicktime' });
  });

  it('sends the original, and drops the output, when compression makes it no smaller', async () => {
    mockCompress.mockImplementation(async () => {
      mockSizes.set(OUTPUT, 41_000_000);
      return OUTPUT;
    });

    const prepared = await prepareVideoForUpload(pickedVideo());

    expect(mockDeleted).toEqual([OUTPUT]);
    expect(mockMoved).toEqual([{ from: SOURCE, to: prepared.localUri }]);
    expect(prepared.sizeBytes).toBe(40_000_000);
  });
});
