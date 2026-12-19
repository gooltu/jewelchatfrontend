import { Strophe } from 'react-native-strophe';
import { downloadContactById } from '../gameserver/contactLookupApi';
import { getContactByNumber } from '../database/contactRepository';
import { getResolvedIdentity, upsertResolvedIdentity } from '../database/resolvedIdentityRepository';

/**
 * In-memory, session-lifetime memoization on top of the SQLite cache below
 * — a chat room can render many message rows from the same sender, each
 * independently calling this; without this, every single one would still
 * hit SQLite (cheap, but redundant) or momentarily flicker unresolved while
 * a concurrent request for the same JID is already in flight.
 */
const inFlight = new Map<string, Promise<string>>();

/**
 * Resolves a group member's JID into a display string, never a raw JID —
 * JIDs are minted as `${userId}@${domain}` (see authService.ts), so the
 * node is the game server's userid. Cached locally in ResolvedIdentity so a
 * chatty group doesn't re-hit the game server per message.
 *
 * Display rule (explicit product decision): a local phonebook match wins
 * as `PhonebookName(phone)`; otherwise the phone number alone — the game
 * server's own `name` field is fetched but deliberately never shown.
 * Best-effort throughout: any failure falls back to the raw JID rather than
 * blocking whatever's rendering it.
 */
export function resolveGroupMemberDisplayName(jid: string): Promise<string> {
  jid = memberJidOf(jid);
  const existing = inFlight.get(jid);
  if (existing) return existing;

  const promise = resolveGroupMemberDisplayNameUncached(jid).finally(() => inFlight.delete(jid));
  inFlight.set(jid, promise);
  return promise;
}

/**
 * A group message's CREATOR_JID is the full MUC-Light occupant JID,
 * `<room>@muclight.<domain>/<member bare JID>` — the member is the resource,
 * not the node (the node is the room id). Unwrap it so the userid lookup
 * below sees the member; a bare member JID passes through unchanged.
 */
function memberJidOf(jid: string): string {
  const resource = Strophe.getResourceFromJid(jid);
  return resource && resource.includes('@') ? resource : jid;
}

async function resolveGroupMemberDisplayNameUncached(jid: string): Promise<string> {
  const phone = await resolvePhoneForJid(jid);
  return phone ? formatFromPhone(phone) : jid;
}

/**
 * A group member's phone number (country code + digits, no plus), from the
 * same ResolvedIdentity cache / game-server lookup the display name uses.
 * Null when it can't be resolved. Group Info's member sheet shows it.
 */
export async function resolveGroupMemberPhone(jid: string): Promise<number | null> {
  const phone = await resolvePhoneForJid(memberJidOf(jid)).catch(() => null);
  const asNumber = Number(phone);
  return phone != null && Number.isFinite(asNumber) ? asNumber : null;
}

async function resolvePhoneForJid(jid: string): Promise<string | null> {
  const cached = await getResolvedIdentity(jid);
  // Rows cached by an iOS build before the fix in upsertResolvedIdentity hold
  // the number as "919000000011.0".
  if (cached?.PHONE) return String(cached.PHONE).replace(/\.0+$/, '');

  const userId = Number(Strophe.getNodeFromJid(jid));
  if (!Number.isFinite(userId)) return null; // defensive — shouldn't happen, JIDs are always `${userId}@${domain}`

  const result = await downloadContactById(userId).catch(() => null);
  if (!result) return null;

  await upsertResolvedIdentity({
    jid,
    jewelchatId: result.jewelchatId,
    phone: result.phone,
    name: result.name,
    resolvedTime: Date.now(),
  });
  return result.phone == null ? null : String(result.phone);
}

// The game server sends `phone` as a JSON number, despite ContactLookupResult
// typing it as a string. Coerce here: callers render this as a name, and
// Group Info's avatar initials call .split on it (crashed on the first
// open of a group with members outside the phonebook, e2e G17).
async function formatFromPhone(rawPhone: string | number): Promise<string> {
  const phone = String(rawPhone);
  const phoneNumber = Number(phone);
  const match = Number.isFinite(phoneNumber) ? await getContactByNumber(phoneNumber) : null;
  return match?.PHONEBOOK_CONTACT_NAME ? `${match.PHONEBOOK_CONTACT_NAME}(${phone})` : phone;
}
