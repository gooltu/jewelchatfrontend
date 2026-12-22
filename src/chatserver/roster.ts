import { $iq, $pres, Strophe, type StropheConnection } from 'react-native-strophe';

/**
 * XMPP roster + presence-subscription protocol layer — same shape/
 * conventions as muclight.ts/receiptStanzas.ts. Stanza shapes confirmed
 * against this exact server via the reference
 * ChatServerConf/xmpp/strophe.roster.js implementation (`jabber:iq:roster`
 * IQs + RFC 6121 presence `subscribe`/`subscribed`/`unsubscribed` types).
 * No roster versioning (XEP-237). The local `Contact` table is still the
 * source of truth for "who do we know"; the roster is fetched only for its
 * subscription states, which decide whose profile picture we may show
 * (fetchRoster on each connect, then the server's roster pushes).
 */

/** RFC 6121 subscription states, as this user's roster item for a contact holds them. */
export type RosterSubscription = 'none' | 'to' | 'from' | 'both';

/** One roster item; `remove` only appears in a push for a contact taken off the roster. */
export interface RosterItem {
  jid: string;
  subscription: RosterSubscription | 'remove';
}

const SUBSCRIPTIONS = new Set(['none', 'to', 'from', 'both', 'remove']);
const FETCH_TIMEOUT_MS = 15_000;

/** The items of a `jabber:iq:roster` <query/> (a fetch result or a push). Bare JIDs; unknown states read as `none`. */
export function readRosterItems(iq: Element): RosterItem[] {
  const query = iq.getElementsByTagName('query')[0];
  if (!query || query.getAttribute('xmlns') !== Strophe.NS.ROSTER) return [];
  const items: RosterItem[] = [];
  const elems = query.getElementsByTagName('item');
  for (let i = 0; i < elems.length; i++) {
    const jid = Strophe.getBareJidFromJid(elems[i].getAttribute('jid') ?? '');
    if (!jid) continue;
    const raw = elems[i].getAttribute('subscription') ?? 'none';
    const subscription = (SUBSCRIPTIONS.has(raw) ? raw : 'none') as RosterItem['subscription'];
    items.push({ jid, subscription });
  }
  return items;
}

/** The whole roster (RFC 6121 §2.1.3). Rejects on an error answer or a timeout. */
export function fetchRoster(connection: StropheConnection): Promise<RosterItem[]> {
  return new Promise((resolve, reject) => {
    connection.sendIQ(
      $iq({ type: 'get' }).c('query', { xmlns: Strophe.NS.ROSTER }),
      (result) => resolve(readRosterItems(result)),
      () => reject(new Error('fetchRoster: failed or timed out')),
      FETCH_TIMEOUT_MS,
    );
  });
}

/**
 * A roster push (RFC 6121 §2.1.6) is only genuine from our own account: no
 * `from`, or our bare JID. Anything else must be ignored (§2.1.6 security).
 */
export function isGenuineRosterPush(iq: Element, myJid: string): boolean {
  const from = iq.getAttribute('from');
  return !from || Strophe.getBareJidFromJid(from) === Strophe.getBareJidFromJid(myJid);
}

/** Every roster push must be answered with an empty result (RFC 6121 §2.1.6). */
export function sendRosterPushResult(connection: StropheConnection, iq: Element): void {
  const id = iq.getAttribute('id');
  if (id) connection.send($iq({ type: 'result', id }).tree());
}

export function sendRosterAdd(connection: StropheConnection, jid: string, name?: string): void {
  const itemAttrs: Record<string, string> = { jid };
  if (name) itemAttrs.name = name;
  const iq = $iq({ type: 'set' }).c('query', { xmlns: Strophe.NS.ROSTER }).c('item', itemAttrs);
  connection.send(iq.tree());
}

export function sendPresenceSubscribe(connection: StropheConnection, jid: string): void {
  connection.send($pres({ to: jid, type: 'subscribe' }).tree());
}

/** Accept an incoming subscription request. */
export function sendPresenceSubscribed(connection: StropheConnection, jid: string): void {
  connection.send($pres({ to: jid, type: 'subscribed' }).tree());
}

/** Reject an incoming subscription request — explicit, not silence. */
export function sendPresenceUnsubscribed(connection: StropheConnection, jid: string): void {
  connection.send($pres({ to: jid, type: 'unsubscribed' }).tree());
}

/**
 * Removes a contact from our roster (RFC 6121 §2.5, `subscription="remove"`,
 * as strophe.roster.js `remove` sends it). The server cancels the presence
 * subscription both ways: it sends them `unsubscribe` and `unsubscribed`, so
 * neither side sees the other's presence any more.
 */
export function sendRosterRemove(connection: StropheConnection, jid: string): void {
  const iq = $iq({ type: 'set' })
    .c('query', { xmlns: Strophe.NS.ROSTER })
    .c('item', { jid, subscription: 'remove' });
  connection.send(iq.tree());
}
