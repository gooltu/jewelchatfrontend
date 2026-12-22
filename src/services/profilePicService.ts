import { Directory, File, Paths } from 'expo-file-system';
import type { ImageSourcePropType } from 'react-native';
import { Strophe } from 'react-native-strophe';
import { store } from '../store';
import { getProfilePicUploadUrl } from '@gameserver/getProfilePicUploadUrlApi';
import {
  getProfilePicDownloadUrl,
  NoProfilePictureError,
  type ProfilePicVariant,
} from '@gameserver/getProfilePicDownloadUrlApi';
import { deleteProfilePic } from '@gameserver/deleteProfilePicApi';
import {
  prepareAvatarThumbnail,
  prepareImageForUpload,
  type PickedMedia,
} from '@media/mediaUploadService';
import { putFileToSignedUrl } from '@media/s3Upload';
import { getContactByJid } from '@database/contactRepository';
import { WELCOME_CONTACT_JID } from '../utils/contactDisplay';

export type { ProfilePicVariant };

/**
 * Profile pictures, cached on disk by version so an unchanged photo is
 * downloaded once per device, not once per hour.
 *
 * - Two variants: `thumb` (the small list-size copy, ~15–35 KB, for rows,
 *   headers and pickers) and `full` (the whole photo, only when someone
 *   opens it). The server falls back to the full photo for `thumb` when a
 *   user has no small copy (uploaded by an older app).
 * - Each answer from /getProfilePicDownloadUrl carries `version` (the S3
 *   ETag). The cached file is kept while the version matches; a check that
 *   finds the same version costs no download.
 * - Every cached answer, "no picture" included, is trusted for
 *   CHECK_INTERVAL_MS. After that it is still shown, and checked again in
 *   the background (stale-while-revalidate); views re-render through
 *   subscribeProfilePicChanges if it changed. A failed check keeps showing
 *   the cached photo and is retried after RETRY_AFTER_FAILURE_MS.
 * - Opening a chat or profile checks that person's photo at once
 *   (refreshProfilePic), so a photo you're looking at updates quickly.
 * - Your own upload or removal updates this device's cache directly.
 * - Only people you know get a photo: yourself, Team Jewel Chat, anyone in
 *   your phonebook, and anyone whose online status you can see (they
 *   accepted your presence subscription). This app only ever adds phonebook
 *   contacts to the roster, so the phonebook test covers the roster too.
 *   Everyone else (a stranger who messaged you, a group member you don't
 *   have) shows initials and costs no request or download.
 *
 * The index (userId + variant → version, file, checkedAt) is a JSON file in
 * the cache directory, so it survives relaunches. Files are named per
 * download, never by version, because an ETag has quote characters.
 */

export const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
export const RETRY_AFTER_FAILURE_MS = 5 * 60 * 1000;
/** refreshProfilePic skips a photo checked this recently, so reopening a chat doesn't re-check it. */
export const OPEN_REFRESH_MIN_GAP_MS = 60 * 1000;

const INDEX_FILE_NAME = 'index.json';

interface CacheEntry {
  /** S3 ETag of the cached object; null when the server sent none, or for "no picture". */
  version: string | null;
  /** File name in the cache directory; null means the user has no profile picture. */
  file: string | null;
  checkedAt: number;
}

type CacheIndex = Record<string, CacheEntry>;

let cacheIndex: CacheIndex | null = null;
let saveTimer: ReturnType<typeof setTimeout> | null = null;
const inFlight = new Map<string, Promise<void>>();
const lastFailureAt = new Map<string, number>();
const listeners = new Set<(userId: number) => void>();

function myUserId(): number | null {
  const userId = Number(store.getState().auth.userId);
  return Number.isFinite(userId) ? userId : null;
}

/** JIDs are minted as `${userId}@${domain}`, so no network call is needed. */
function userIdFromJid(jid: string | null): number | null {
  if (!jid) return null;
  const userId = Number(Strophe.getNodeFromJid(jid));
  return Number.isFinite(userId) && userId > 0 ? userId : null;
}

/**
 * Whether this person's photo may be fetched and shown (see the header).
 * Presence counts because the server only sends it to someone the person
 * accepted; chatSlice drops it again when they leave the roster.
 */
async function isKnownPerson(jid: string, userId: number): Promise<boolean> {
  if (userId === myUserId() || jid === WELCOME_CONTACT_JID) return true;
  if (store.getState().chat?.presence?.entities?.[jid]) return true;
  try {
    const contact = await getContactByJid(jid);
    return !!contact && (contact.IS_PHONEBOOK_CONTACT === 1 || !!contact.PHONEBOOK_CONTACT_NAME);
  } catch {
    return false;
  }
}

function entryKey(userId: number, variant: ProfilePicVariant): string {
  return `${userId}:${variant}`;
}

function profilePicCacheDir(): Directory {
  const dir = new Directory(Paths.document, 'profilePicCache');
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/** `.exists` itself can throw for a malformed URI (same as mediaUploadService.ts's helper). */
function fileExists(file: File): boolean {
  try {
    return file.exists;
  } catch {
    return false;
  }
}

function deleteQuietly(file: File): void {
  try {
    file.delete();
  } catch {
    // A leftover file is a disk-space nit, not a correctness issue.
  }
}

function isCacheIndex(value: unknown): value is CacheIndex {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Loaded once per process. With no index yet, the directory still holds the
 * old hourly-bucket files (`profile-<userId>-<bucket>.jpg`), which nothing
 * reads any more, so they are deleted.
 */
function loadIndex(): CacheIndex {
  if (cacheIndex) return cacheIndex;
  const dir = profilePicCacheDir();
  const indexFile = new File(dir, INDEX_FILE_NAME);
  try {
    if (fileExists(indexFile)) {
      const parsed: unknown = JSON.parse(indexFile.textSync());
      if (isCacheIndex(parsed)) {
        cacheIndex = parsed;
        return cacheIndex;
      }
    }
  } catch {
    // Unreadable or corrupt: start over, below.
  }
  for (const entry of dir.list()) {
    if (entry instanceof File && entry.name !== INDEX_FILE_NAME) deleteQuietly(entry);
  }
  cacheIndex = {};
  return cacheIndex;
}

function saveIndexSoon(): void {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      new File(profilePicCacheDir(), INDEX_FILE_NAME).write(JSON.stringify(cacheIndex ?? {}));
    } catch (error) {
      if (__DEV__) console.log('[avatar] index save failed:', String(error));
    }
  }, 300);
}

function cachedFile(entry: CacheEntry | undefined): File | null {
  if (!entry?.file) return null;
  const file = new File(profilePicCacheDir(), entry.file);
  return fileExists(file) ? file : null;
}

/** An entry we can answer from: "no picture", or a photo whose file is still on disk. */
function isUsable(entry: CacheEntry | undefined): entry is CacheEntry {
  return entry !== undefined && (entry.file === null || cachedFile(entry) !== null);
}

function notify(userId: number): void {
  for (const listener of listeners) {
    try {
      listener(userId);
    } catch (error) {
      if (__DEV__) console.log('[avatar] listener failed:', String(error));
    }
  }
}

/** Records a new answer; deletes the replaced file and tells views when what they show changed. */
function replaceEntry(userId: number, variant: ProfilePicVariant, entry: CacheEntry): void {
  const index = loadIndex();
  const key = entryKey(userId, variant);
  const previous = index[key];
  index[key] = entry;
  saveIndexSoon();
  lastFailureAt.delete(key);
  if (previous?.file && previous.file !== entry.file) {
    deleteQuietly(new File(profilePicCacheDir(), previous.file));
  }
  if ((previous?.file ?? null) !== entry.file) notify(userId);
}

function newFileName(userId: number, variant: ProfilePicVariant): string {
  return `${userId}-${variant}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
}

async function checkWithServer(userId: number, variant: ProfilePicVariant): Promise<void> {
  const key = entryKey(userId, variant);
  const previous = loadIndex()[key];
  const isSelf = userId === myUserId();
  const startedAt = Date.now();
  try {
    const { downloadUrl, version } = await getProfilePicDownloadUrl(
      isSelf ? undefined : userId,
      variant,
    );
    if (version !== null && previous?.version === version && cachedFile(previous)) {
      replaceEntry(userId, variant, { ...previous, checkedAt: Date.now() });
      if (__DEV__) console.log(`[avatar] ${key} unchanged (${Date.now() - startedAt}ms)`);
      return;
    }
    const target = new File(profilePicCacheDir(), newFileName(userId, variant));
    const downloaded = await File.downloadFileAsync(downloadUrl, target, { idempotent: true });
    replaceEntry(userId, variant, { version, file: downloaded.name, checkedAt: Date.now() });
    if (__DEV__) {
      console.log(
        `[avatar] ${key} downloaded ${downloaded.size ?? '?'} bytes in ${Date.now() - startedAt}ms`,
      );
    }
  } catch (error) {
    if (error instanceof NoProfilePictureError) {
      replaceEntry(userId, variant, { version: null, file: null, checkedAt: Date.now() });
      if (__DEV__) console.log(`[avatar] ${key} none`);
      return;
    }
    // Network or server failure: keep whatever is cached, retry later.
    lastFailureAt.set(key, Date.now());
    if (__DEV__)
      console.log(`[avatar] ${key} check failed after ${Date.now() - startedAt}ms:`, String(error));
  }
}

/** One check per user + variant at a time; after a failure, none until RETRY_AFTER_FAILURE_MS unless forced. */
function revalidate(userId: number, variant: ProfilePicVariant, force = false): Promise<void> {
  const key = entryKey(userId, variant);
  const running = inFlight.get(key);
  if (running) return running;
  const failedAt = lastFailureAt.get(key);
  if (!force && failedAt !== undefined && Date.now() - failedAt < RETRY_AFTER_FAILURE_MS) {
    return Promise.resolve();
  }
  const check = checkWithServer(userId, variant).finally(() => inFlight.delete(key));
  inFlight.set(key, check);
  return check;
}

/**
 * Resolves a user's profile picture to a local file source, or undefined
 * when they have none (or nothing is cached and the check failed), so every
 * consumer's initials/placeholder fallback stays correct. Network only when
 * nothing usable is cached; a stale answer is returned at once and checked
 * in the background. Someone you don't know (isKnownPerson) always
 * answers undefined, with no network call.
 */
export async function getProfilePicSource(
  jid: string | null,
  variant: ProfilePicVariant = 'thumb',
): Promise<ImageSourcePropType | undefined> {
  const userId = userIdFromJid(jid);
  if (userId === null || !jid) return undefined;
  if (!(await isKnownPerson(jid, userId))) return undefined;
  const key = entryKey(userId, variant);
  let entry = loadIndex()[key];
  if (!isUsable(entry)) {
    await revalidate(userId, variant);
    entry = loadIndex()[key];
    if (!isUsable(entry)) return undefined;
  } else if (Date.now() - entry.checkedAt >= CHECK_INTERVAL_MS) {
    void revalidate(userId, variant);
  }
  const file = cachedFile(entry);
  return file ? { uri: file.uri } : undefined;
}

/**
 * Checks a user's photo now, whatever its age (opening their chat or
 * profile). Covers the full photo too once it has been cached. Skips one
 * checked in the last OPEN_REFRESH_MIN_GAP_MS, and anyone you don't know.
 * Views update through the change listeners.
 */
export function refreshProfilePic(jid: string | null): void {
  void refreshKnownProfilePic(jid);
}

async function refreshKnownProfilePic(jid: string | null): Promise<void> {
  const userId = userIdFromJid(jid);
  if (userId === null || !jid) return;
  if (!(await isKnownPerson(jid, userId))) return;
  const index = loadIndex();
  const variants: ProfilePicVariant[] = index[entryKey(userId, 'full')]
    ? ['thumb', 'full']
    : ['thumb'];
  for (const variant of variants) {
    const entry = index[entryKey(userId, variant)];
    if (entry && Date.now() - entry.checkedAt < OPEN_REFRESH_MIN_GAP_MS) continue;
    void revalidate(userId, variant, true);
  }
}

/** Called with the user id whenever a cached photo of theirs is added, replaced or removed. Returns an unsubscribe function. */
export function subscribeProfilePicChanges(listener: (userId: number) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Whether we may show this person's photo just changed (see isKnownPerson):
 * a chat was matched to a phonebook entry, or they joined or left the
 * phonebook or roster. Views showing them check again, so a row first drawn
 * as a stranger gets the photo without being remounted, and one who left the
 * phonebook goes back to initials. Costs nothing for a view not showing them.
 */
export function knownPersonChanged(jid: string | null): void {
  const userId = userIdFromJid(jid);
  if (userId !== null) notify(userId);
}

/** The user id a jid's photo is cached under (for matching change notifications), or null. */
export function profilePicUserId(jid: string | null): number | null {
  return userIdFromJid(jid);
}

/** Moves a just-uploaded file into the cache as the current answer, so this device never downloads it back. */
async function adoptUploadedFile(
  userId: number,
  variant: ProfilePicVariant,
  localUri: string,
  version: string | null,
): Promise<void> {
  const target = new File(profilePicCacheDir(), newFileName(userId, variant));
  await new File(localUri).move(target);
  replaceEntry(userId, variant, { version, file: target.name, checkedAt: Date.now() });
}

/**
 * Takes an already-picked gallery asset (the screen opens the picker),
 * uploads the full photo, then the small list-size copy (in that order: the
 * server only serves the small copy while it is at least as new as the full
 * one), and records both in this device's cache with S3's ETags as versions.
 * A failed small-copy upload isn't fatal: others then get the full photo.
 */
export async function uploadMyProfilePic(asset: PickedMedia): Promise<void> {
  const full = await prepareImageForUpload(asset);
  const thumb = await prepareAvatarThumbnail(full);
  const { uploadUrl, thumbUploadUrl } = await getProfilePicUploadUrl(full.mimeType);
  const { etag: fullVersion } = await putFileToSignedUrl(full.localUri, uploadUrl, full.mimeType);

  // What the server will answer for `thumb`: the small copy if it went up, else the full photo.
  let thumbVersion = fullVersion;
  if (thumbUploadUrl) {
    try {
      thumbVersion = (await putFileToSignedUrl(thumb.localUri, thumbUploadUrl, thumb.mimeType))
        .etag;
    } catch (error) {
      if (__DEV__)
        console.log('[avatar] small copy upload failed, others get the full photo:', String(error));
    }
  }

  const userId = myUserId();
  if (userId === null) return;
  await adoptUploadedFile(userId, 'full', full.localUri, fullVersion);
  await adoptUploadedFile(userId, 'thumb', thumb.localUri, thumbVersion);
}

/**
 * Removes your own photo on the server, then records "no picture" for both
 * variants here, so every avatar of yours shows the blank placeholder at
 * once. Other devices notice at their next check.
 */
export async function removeMyProfilePic(): Promise<void> {
  await deleteProfilePic();
  const userId = myUserId();
  if (userId === null) return;
  for (const variant of ['thumb', 'full'] as const) {
    replaceEntry(userId, variant, { version: null, file: null, checkedAt: Date.now() });
  }
}

/** Test-only: forget the in-memory index, in-flight checks and listeners. */
export function resetProfilePicCacheForTests(): void {
  cacheIndex = null;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = null;
  inFlight.clear();
  lastFailureAt.clear();
  listeners.clear();
}
