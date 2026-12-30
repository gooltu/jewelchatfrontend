/**
 * Chat media is deleted from S3 after a while by a lifecycle rule (ChatServerConf
 * infra/s3/uploads-lifecycle.json). The app never knows or checks how long:
 * a download that finds the file gone is simply "expired", so the retention
 * can change on the server alone. Profile pictures expire the same way, and
 * a missing one just shows initials.
 */

/** The media is no longer on the server (expired and deleted): a final answer, unlike a network failure. */
export class MediaExpiredError extends Error {
  constructor() {
    super('Media expired');
    this.name = 'MediaExpiredError';
  }
}

/**
 * True when expo-file-system's download failed because S3 answered 403 or
 * 404: the object is gone (S3 answers 403 for a missing key when the signer
 * has no s3:ListBucket). Android words it "response has status: 404", iOS
 * "response has status 404", the resumable task "HTTP 404".
 */
export function isMissingObjectError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(?:status:? |HTTP )(?:403|404)\b/.test(message);
}
