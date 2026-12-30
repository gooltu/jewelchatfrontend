/**
 * The audience ServerProjextX puts on the batch `code` JWT from GET /getJewels, and
 * requires (all-or-nothing) on every item sent to POST /bulkPickJewelVerified.
 * Codes issued before that server change (deployed 2026-12-24) have no `aud`.
 */
export const JEWEL_CODE_AUDIENCE = 'jewel-code';

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Decodes base64url to a UTF-8 string; null on any malformed input. No dependency
 * on a global `atob`, so it behaves the same under Hermes and Jest. */
function decodeBase64Url(input: string): string | null {
  const b64 = input.replace(/-/g, '+').replace(/_/g, '/');
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const ch of b64) {
    if (ch === '=') break;
    const value = BASE64_ALPHABET.indexOf(ch);
    if (value < 0) return null;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  try {
    // Percent-encode each byte so decodeURIComponent does the UTF-8 decoding.
    return decodeURIComponent(bytes.map((b) => '%' + b.toString(16).padStart(2, '0')).join(''));
  } catch {
    return null;
  }
}

/**
 * Whether `code` is a jewel code the server will currently accept, judged only by its
 * `aud` claim. Reads the JWT payload without verifying the signature (the server does
 * that); this only lets the app drop codes it already knows will be refused, so one
 * stale code can't block a whole /bulkPickJewelVerified request. Anything that isn't
 * a parseable JWT counts as invalid.
 */
export function isJewelCode(code: string | null | undefined): boolean {
  if (typeof code !== 'string') return false;
  const parts = code.split('.');
  if (parts.length !== 3 || !parts[1]) return false;
  const json = decodeBase64Url(parts[1]);
  if (json === null) return false;
  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch {
    return false;
  }
  if (!payload || typeof payload !== 'object') return false;
  const aud = (payload as { aud?: unknown }).aud;
  if (typeof aud === 'string') return aud === JEWEL_CODE_AUDIENCE;
  if (Array.isArray(aud)) return aud.includes(JEWEL_CODE_AUDIENCE);
  return false;
}
