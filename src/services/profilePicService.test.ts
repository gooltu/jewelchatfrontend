import { File } from 'expo-file-system';
import {
  getProfilePicDownloadUrl,
  NoProfilePictureError,
} from '@gameserver/getProfilePicDownloadUrlApi';
import { getProfilePicUploadUrl } from '@gameserver/getProfilePicUploadUrlApi';
import { deleteProfilePic } from '@gameserver/deleteProfilePicApi';
import { prepareAvatarThumbnail, prepareImageForUpload } from '@media/mediaUploadService';
import { putFileToSignedUrl } from '@media/s3Upload';
import { getContactByJid } from '@database/contactRepository';
import {
  CHECK_INTERVAL_MS,
  OPEN_REFRESH_MIN_GAP_MS,
  RETRY_AFTER_FAILURE_MS,
  getProfilePicSource,
  knownPersonChanged,
  refreshProfilePic,
  removeMyProfilePic,
  resetProfilePicCacheForTests,
  subscribeProfilePicChanges,
  uploadMyProfilePic,
} from './profilePicService';

// In-memory stand-in for expo-file-system: a map of file URI → contents.
const mockFs = new Map<string, string>();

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
    get name() {
      return this.uri.split('/').pop() as string;
    }
    get exists() {
      return mockFs.has(this.uri);
    }
    get size() {
      return (mockFs.get(this.uri) ?? '').length;
    }
    textSync() {
      const text = mockFs.get(this.uri);
      if (text === undefined) throw new Error('missing');
      return text;
    }
    write(text: string) {
      mockFs.set(this.uri, text);
    }
    delete() {
      mockFs.delete(this.uri);
    }
    async move(dest: MockFile) {
      mockFs.set(dest.uri, mockFs.get(this.uri) ?? '');
      mockFs.delete(this.uri);
      this.uri = dest.uri;
    }
    static downloadFileAsync = jest.fn(async (url: string, dest: MockFile) => {
      mockFs.set(dest.uri, `bytes of ${url}`);
      return dest;
    });
  }
  class MockDirectory {
    uri: string;
    constructor(parent: unknown, name?: string) {
      this.uri = join(parent, name);
    }
    create() {}
    list() {
      const prefix = `${this.uri}/`;
      return [...mockFs.keys()]
        .filter((uri) => uri.startsWith(prefix) && !uri.slice(prefix.length).includes('/'))
        .map((uri) => new MockFile(uri));
    }
  }
  return { File: MockFile, Directory: MockDirectory, Paths: { document: 'file:///doc' } };
});

jest.mock('react-native-strophe', () => ({
  Strophe: { getNodeFromJid: (jid: string) => jid.split('@')[0] },
}));

const mockPresence: Record<string, unknown> = {};
jest.mock('../store', () => ({
  store: {
    getState: () => ({ auth: { userId: '7' }, chat: { presence: { entities: mockPresence } } }),
  },
}));

jest.mock('@database/contactRepository', () => ({ getContactByJid: jest.fn() }));

jest.mock('@gameserver/getProfilePicDownloadUrlApi', () => {
  class NoProfilePictureError extends Error {}
  return { getProfilePicDownloadUrl: jest.fn(), NoProfilePictureError };
});
jest.mock('@gameserver/getProfilePicUploadUrlApi', () => ({ getProfilePicUploadUrl: jest.fn() }));
jest.mock('@gameserver/deleteProfilePicApi', () => ({ deleteProfilePic: jest.fn() }));
jest.mock('@media/mediaUploadService', () => ({
  prepareImageForUpload: jest.fn(),
  prepareAvatarThumbnail: jest.fn(),
}));
jest.mock('@media/s3Upload', () => ({ putFileToSignedUrl: jest.fn() }));

const getUrl = getProfilePicDownloadUrl as jest.Mock;
const getContact = getContactByJid as jest.Mock;
const download = (File as unknown as { downloadFileAsync: jest.Mock }).downloadFileAsync;
const CACHE = 'file:///doc/profilePicCache';
const BOB = '42@jewelchat.net';

let now = 1_000_000_000_000;
const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

function answer(version: string | null, url = `https://s3/${version}`) {
  getUrl.mockResolvedValueOnce({ downloadUrl: url, version });
}

beforeEach(() => {
  mockFs.clear();
  resetProfilePicCacheForTests();
  jest.clearAllMocks();
  now = 1_000_000_000_000;
  jest.spyOn(Date, 'now').mockImplementation(() => now);
  for (const jid of Object.keys(mockPresence)) delete mockPresence[jid];
  // Everyone below is a phonebook contact unless a test says otherwise.
  getContact.mockResolvedValue({ IS_PHONEBOOK_CONTACT: 1, PHONEBOOK_CONTACT_NAME: 'Bob' });
});

afterEach(() => {
  jest.restoreAllMocks();
});

describe('getProfilePicSource', () => {
  it('downloads the small copy once and then answers from disk', async () => {
    answer('"v1"');
    const first = await getProfilePicSource(BOB);
    expect(getUrl).toHaveBeenCalledWith(42, 'thumb');
    expect(first).toEqual({ uri: expect.stringContaining(`${CACHE}/42-thumb-`) });

    now += CHECK_INTERVAL_MS - 1;
    const second = await getProfilePicSource(BOB);
    expect(second).toEqual(first);
    expect(getUrl).toHaveBeenCalledTimes(1);
    expect(download).toHaveBeenCalledTimes(1);
  });

  it('after a day, shows the cached photo and checks without downloading when unchanged', async () => {
    answer('"v1"');
    const first = await getProfilePicSource(BOB);
    now += CHECK_INTERVAL_MS;
    answer('"v1"');
    expect(await getProfilePicSource(BOB)).toEqual(first);
    await flush();
    expect(getUrl).toHaveBeenCalledTimes(2);
    expect(download).toHaveBeenCalledTimes(1);

    // The check refreshed checkedAt: no check for another day.
    now += CHECK_INTERVAL_MS - 1;
    await getProfilePicSource(BOB);
    expect(getUrl).toHaveBeenCalledTimes(2);
  });

  it('downloads a changed photo in the background, tells listeners, and deletes the old file', async () => {
    answer('"v1"');
    const first = (await getProfilePicSource(BOB)) as { uri: string };
    const listener = jest.fn();
    subscribeProfilePicChanges(listener);

    now += CHECK_INTERVAL_MS;
    answer('"v2"');
    expect(await getProfilePicSource(BOB)).toEqual(first); // stale shown at once
    await flush();
    expect(listener).toHaveBeenCalledWith(42);
    const second = (await getProfilePicSource(BOB)) as { uri: string };
    expect(second.uri).not.toBe(first.uri);
    expect(mockFs.has(first.uri)).toBe(false);
  });

  it('remembers "no picture" for a day', async () => {
    getUrl.mockRejectedValueOnce(new NoProfilePictureError());
    expect(await getProfilePicSource(BOB)).toBeUndefined();
    now += CHECK_INTERVAL_MS - 1;
    expect(await getProfilePicSource(BOB)).toBeUndefined();
    expect(getUrl).toHaveBeenCalledTimes(1);
  });

  it('keeps showing the cached photo when a check fails, and waits before retrying', async () => {
    answer('"v1"');
    const first = await getProfilePicSource(BOB);
    now += CHECK_INTERVAL_MS;
    getUrl.mockRejectedValueOnce(new Error('offline'));
    expect(await getProfilePicSource(BOB)).toEqual(first);
    await flush();

    now += RETRY_AFTER_FAILURE_MS - 1;
    expect(await getProfilePicSource(BOB)).toEqual(first);
    expect(getUrl).toHaveBeenCalledTimes(2);

    now += 1;
    answer('"v1"');
    await getProfilePicSource(BOB);
    await flush();
    expect(getUrl).toHaveBeenCalledTimes(3);
  });

  it('with nothing cached and the check failing, answers undefined', async () => {
    getUrl.mockRejectedValueOnce(new Error('offline'));
    expect(await getProfilePicSource(BOB)).toBeUndefined();
  });

  it('shares one check between many views of the same person', async () => {
    answer('"v1"');
    const results = await Promise.all([
      getProfilePicSource(BOB),
      getProfilePicSource(BOB),
      getProfilePicSource(BOB),
    ]);
    expect(getUrl).toHaveBeenCalledTimes(1);
    expect(new Set(results.map((r) => (r as { uri: string }).uri)).size).toBe(1);
  });

  it('keeps the small copy and the full photo apart', async () => {
    answer('"thumb"');
    answer('"full"');
    const thumb = (await getProfilePicSource(BOB)) as { uri: string };
    const full = (await getProfilePicSource(BOB, 'full')) as { uri: string };
    expect(getUrl).toHaveBeenNthCalledWith(2, 42, 'full');
    expect(full.uri).toContain('42-full-');
    expect(thumb.uri).not.toBe(full.uri);
  });

  it('survives a relaunch through the index file', async () => {
    answer('"v1"');
    const first = await getProfilePicSource(BOB);
    await new Promise((resolve) => setTimeout(resolve, 350)); // index save
    resetProfilePicCacheForTests();
    expect(await getProfilePicSource(BOB)).toEqual(first);
    expect(getUrl).toHaveBeenCalledTimes(1);
  });

  it('re-downloads when the cached file was deleted', async () => {
    answer('"v1"');
    const first = (await getProfilePicSource(BOB)) as { uri: string };
    mockFs.delete(first.uri);
    answer('"v1"');
    expect(await getProfilePicSource(BOB)).toEqual({ uri: expect.stringContaining('42-thumb-') });
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('deletes old hourly-bucket files when there is no index yet', async () => {
    mockFs.set(`${CACHE}/profile-42-123.jpg`, 'old');
    answer('"v1"');
    await getProfilePicSource(BOB);
    expect(mockFs.has(`${CACHE}/profile-42-123.jpg`)).toBe(false);
  });

  it('asks for your own photo without a userId', async () => {
    answer('"me"');
    await getProfilePicSource('7@jewelchat.net');
    expect(getUrl).toHaveBeenCalledWith(undefined, 'thumb');
  });
});

describe('only people you know', () => {
  it('fetches nothing for a stranger who messaged you', async () => {
    getContact.mockResolvedValue({ IS_PHONEBOOK_CONTACT: 0, PHONEBOOK_CONTACT_NAME: null });
    expect(await getProfilePicSource(BOB)).toBeUndefined();
    refreshProfilePic(BOB);
    await flush();
    expect(getUrl).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
  });

  it('fetches nothing for someone with no contact row (a group member you lack)', async () => {
    getContact.mockResolvedValue(null);
    expect(await getProfilePicSource(BOB)).toBeUndefined();
    expect(getUrl).not.toHaveBeenCalled();
  });

  it('fetches for someone outside the phonebook whose presence you can see', async () => {
    getContact.mockResolvedValue(null);
    mockPresence[BOB] = { jid: BOB, isOnline: true, lastSeenMs: null };
    answer('"v1"');
    expect(await getProfilePicSource(BOB)).toEqual({ uri: expect.any(String) });
  });

  it('always fetches your own photo and Team Jewel Chat\'s', async () => {
    getContact.mockResolvedValue(null);
    answer('"me"');
    expect(await getProfilePicSource('7@jewelchat.net')).toEqual({ uri: expect.any(String) });
    answer('"team"');
    expect(await getProfilePicSource('1@jewelchat.net')).toEqual({ uri: expect.any(String) });
  });

  it('tells views to check again when a chat is matched to a phonebook contact', async () => {
    getContact.mockResolvedValue({ IS_PHONEBOOK_CONTACT: 0, PHONEBOOK_CONTACT_NAME: null });
    expect(await getProfilePicSource(BOB)).toBeUndefined();
    const changed: number[] = [];
    const unsubscribe = subscribeProfilePicChanges((userId) => changed.push(userId));
    // The sender lookup merged the phonebook entry into the chat's row.
    getContact.mockResolvedValue({ IS_PHONEBOOK_CONTACT: 1, PHONEBOOK_CONTACT_NAME: 'Bob' });
    knownPersonChanged(BOB);
    expect(changed).toEqual([42]);
    answer('"v1"');
    expect(await getProfilePicSource(BOB)).toEqual({ uri: expect.any(String) });
    unsubscribe();
  });

  it('ignores a jid with no user id', () => {
    const changed: number[] = [];
    const unsubscribe = subscribeProfilePicChanges((userId) => changed.push(userId));
    knownPersonChanged('muclight.jewelchat.net');
    knownPersonChanged(null);
    expect(changed).toEqual([]);
    unsubscribe();
  });

  it('stops showing a cached photo once they leave the phonebook', async () => {
    answer('"v1"');
    expect(await getProfilePicSource(BOB)).toBeDefined();
    getContact.mockResolvedValue({ IS_PHONEBOOK_CONTACT: 0, PHONEBOOK_CONTACT_NAME: null });
    expect(await getProfilePicSource(BOB)).toBeUndefined();
  });
});

describe('refreshProfilePic', () => {
  it('checks at once whatever the age, but not twice within the minimum gap', async () => {
    answer('"v1"');
    await getProfilePicSource(BOB);
    refreshProfilePic(BOB);
    expect(getUrl).toHaveBeenCalledTimes(1); // just checked

    now += OPEN_REFRESH_MIN_GAP_MS;
    answer('"v2"');
    refreshProfilePic(BOB);
    await flush();
    expect(getUrl).toHaveBeenCalledTimes(2);
    expect(download).toHaveBeenCalledTimes(2);
  });

  it('also checks the full photo once it has been cached', async () => {
    answer('"t"');
    answer('"f"');
    await getProfilePicSource(BOB);
    await getProfilePicSource(BOB, 'full');
    now += OPEN_REFRESH_MIN_GAP_MS;
    answer('"t"');
    answer('"f"');
    refreshProfilePic(BOB);
    await flush();
    expect(getUrl).toHaveBeenCalledWith(42, 'full');
    expect(getUrl).toHaveBeenCalledTimes(4);
  });
});

describe('your own photo', () => {
  beforeEach(() => {
    mockFs.set('file:///pending/full.jpg', 'full bytes');
    mockFs.set('file:///pending/thumb.jpg', 'thumb bytes');
    (prepareImageForUpload as jest.Mock).mockResolvedValue({
      localUri: 'file:///pending/full.jpg',
      width: 1600,
      height: 1200,
      mimeType: 'image/jpeg',
    });
    (prepareAvatarThumbnail as jest.Mock).mockResolvedValue({
      localUri: 'file:///pending/thumb.jpg',
      mimeType: 'image/jpeg',
    });
  });

  it('uploads full then small, and caches both under their ETags without downloading', async () => {
    (getProfilePicUploadUrl as jest.Mock).mockResolvedValue({
      uploadUrl: 'put-full',
      thumbUploadUrl: 'put-thumb',
    });
    (putFileToSignedUrl as jest.Mock)
      .mockResolvedValueOnce({ etag: '"full-etag"' })
      .mockResolvedValueOnce({ etag: '"thumb-etag"' });
    const listener = jest.fn();
    subscribeProfilePicChanges(listener);

    await uploadMyProfilePic({} as never);

    expect((putFileToSignedUrl as jest.Mock).mock.calls.map((c) => c[1])).toEqual([
      'put-full',
      'put-thumb',
    ]);
    expect(listener).toHaveBeenCalledWith(7);
    const thumb = (await getProfilePicSource('7@jewelchat.net')) as { uri: string };
    expect(mockFs.get(thumb.uri)).toBe('thumb bytes');
    expect(mockFs.has('file:///pending/thumb.jpg')).toBe(false); // moved, not copied

    // A day later the server reports the same ETag: nothing is downloaded.
    now += CHECK_INTERVAL_MS;
    answer('"thumb-etag"');
    await getProfilePicSource('7@jewelchat.net');
    await flush();
    expect(download).not.toHaveBeenCalled();
  });

  it("a failed small-copy upload isn't fatal; the small copy is versioned as the full photo", async () => {
    (getProfilePicUploadUrl as jest.Mock).mockResolvedValue({
      uploadUrl: 'put-full',
      thumbUploadUrl: 'put-thumb',
    });
    (putFileToSignedUrl as jest.Mock)
      .mockResolvedValueOnce({ etag: '"full-etag"' })
      .mockRejectedValueOnce(new Error('network'));

    await uploadMyProfilePic({} as never);

    now += CHECK_INTERVAL_MS;
    answer('"full-etag"'); // the server falls back to the full photo for `thumb`
    await getProfilePicSource('7@jewelchat.net');
    await flush();
    expect(download).not.toHaveBeenCalled();
  });

  it('removal records "no picture" for both variants at once', async () => {
    answer('"v1"');
    await getProfilePicSource('7@jewelchat.net');
    await removeMyProfilePic();
    expect(deleteProfilePic).toHaveBeenCalled();
    expect(await getProfilePicSource('7@jewelchat.net')).toBeUndefined();
    expect(await getProfilePicSource('7@jewelchat.net', 'full')).toBeUndefined();
    expect(getUrl).toHaveBeenCalledTimes(1);
  });
});
