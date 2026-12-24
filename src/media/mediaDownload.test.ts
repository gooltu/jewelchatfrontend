import { File } from 'expo-file-system';
import { getDownloadUrl } from '@gameserver/getDownloadUrlApi';
import { MediaExpiredError } from './mediaExpiry';
import { downloadMedia } from './mediaUploadService';

// In-memory stand-in for expo-file-system: the set of file URIs that exist.
const mockFs = new Set<string>();

jest.mock('expo-file-system', () => {
  const join = (parent: unknown, name?: string): string => {
    const base = typeof parent === 'string' ? parent : (parent as { uri: string }).uri;
    return name ? `${base.replace(/\/$/, '')}/${name}` : base;
  };
  class MockFile {
    uri: string;
    constructor(parent: unknown, name?: string) {
      this.uri = join(parent, name);
    }
    get exists() {
      return mockFs.has(this.uri);
    }
    static downloadFileAsync = jest.fn(async (_url: string, dest: MockFile) => {
      mockFs.add(dest.uri);
      return dest;
    });
  }
  class MockDirectory {
    uri: string;
    constructor(parent: unknown, name?: string) {
      this.uri = join(parent, name);
    }
    create() {}
  }
  return { File: MockFile, Directory: MockDirectory, Paths: { document: 'file:///doc' } };
});
jest.mock('expo-image-manipulator', () => ({ ImageManipulator: {}, SaveFormat: {} }));
jest.mock('expo-video', () => ({ createVideoPlayer: jest.fn() }));
jest.mock('@gameserver/getUploadUrlApi', () => ({ getUploadUrl: jest.fn() }));
jest.mock('./s3Upload', () => ({ putFileToSignedUrl: jest.fn() }));
jest.mock('@gameserver/getDownloadUrlApi', () => ({ getDownloadUrl: jest.fn() }));

const getUrl = getDownloadUrl as jest.Mock;
const download = (File as unknown as { downloadFileAsync: jest.Mock }).downloadFileAsync;

beforeEach(() => {
  mockFs.clear();
  jest.clearAllMocks();
});

describe('downloadMedia', () => {
  it('downloads once, then answers from the cache', async () => {
    getUrl.mockResolvedValueOnce('https://s3/a');
    const first = await downloadMedia('uploads/media/1/a.jpg');
    expect(first).toEqual({ uri: expect.stringContaining('mediaCache/'), fresh: true });
    expect(await downloadMedia('uploads/media/1/a.jpg')).toEqual({ uri: first?.uri, fresh: false });
    expect(getUrl).toHaveBeenCalledTimes(1);
  });

  it('a 404 from S3 is expired, and is remembered without asking again', async () => {
    getUrl.mockResolvedValueOnce('https://s3/b');
    download.mockRejectedValueOnce(
      new Error('Unable to download a file: response has status: 404'),
    );
    await expect(downloadMedia('uploads/media/1/b.jpg')).rejects.toBeInstanceOf(MediaExpiredError);
    await expect(downloadMedia('uploads/media/1/b.jpg')).rejects.toBeInstanceOf(MediaExpiredError);
    expect(getUrl).toHaveBeenCalledTimes(1);
  });

  it('a 403 from S3 (missing key, no ListBucket) is expired too', async () => {
    getUrl.mockResolvedValueOnce('https://s3/c');
    download.mockRejectedValueOnce(new Error('Unable to download a file: response has status 403'));
    await expect(downloadMedia('uploads/media/1/c.jpg')).rejects.toBeInstanceOf(MediaExpiredError);
  });

  it('a network or server failure is not expired, and the next try asks again', async () => {
    getUrl.mockRejectedValueOnce(new Error('Network Error'));
    await expect(downloadMedia('uploads/media/1/d.jpg')).rejects.not.toBeInstanceOf(
      MediaExpiredError,
    );
    getUrl.mockResolvedValueOnce('https://s3/d');
    download.mockRejectedValueOnce(
      new Error('Unable to download a file: response has status: 500'),
    );
    await expect(downloadMedia('uploads/media/1/d.jpg')).rejects.not.toBeInstanceOf(
      MediaExpiredError,
    );
    getUrl.mockResolvedValueOnce('https://s3/d');
    expect(await downloadMedia('uploads/media/1/d.jpg')).toMatchObject({ fresh: true });
  });

  it('an expired key already on this device still opens', async () => {
    getUrl.mockResolvedValueOnce('https://s3/e');
    await downloadMedia('uploads/media/1/e.jpg');
    getUrl.mockResolvedValueOnce('https://s3/e');
    download.mockRejectedValueOnce(new Error('Unable to download a file: HTTP 404'));
    expect(await downloadMedia('uploads/media/1/e.jpg')).toMatchObject({ fresh: false });
  });
});
