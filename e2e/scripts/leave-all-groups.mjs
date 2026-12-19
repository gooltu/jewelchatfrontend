#!/usr/bin/env node
/**
 * Makes one test account leave every MUC Light group it is in, so its chat
 * list stops growing with each E2E run's leftover groups.
 *
 *   node e2e/scripts/leave-all-groups.mjs <10-digit phone> [--dry-run]
 *
 * It signs in the way the app does (phone -> OTP -> refresh token). Each
 * /verifyCode stores a new code on the account, which invalidates the token
 * the device already holds: the app on that device is signed out and needs
 * signing in again (e.g. run case B01). Test accounts only.
 */
import { randomUUID } from 'node:crypto';
import plainClientPkg from '../bot/plainClient.cjs';

const { plainClient: xmppClient, xml } = plainClientPkg;

const phone = process.argv[2];
const dryRun = process.argv.includes('--dry-run');
if (!/^\d{10}$/.test(phone ?? '')) {
  console.error('usage: leave-all-groups.mjs <10-digit phone> [--dry-run]');
  process.exit(2);
}

const cfg = {
  otp: process.env.E2E_OTP ?? '888888',
  gameserver: (process.env.E2E_GAMESERVER ?? 'https://game.jewelchat.net').replace(/\/$/, ''),
  chatserver: process.env.E2E_CHATSERVER ?? 'wss://chat.jewelchat.net/ws-xmpp',
  countryCode: process.env.E2E_COUNTRY_CODE ?? '91',
};

async function gamePost(path, body) {
  const res = await fetch(`${cfg.gameserver}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
    body: JSON.stringify(body),
  });
  const data = await res.json();
  if (!res.ok || data.error) throw new Error(`${path} -> HTTP ${res.status}: ${data.message ?? ''}`);
  return data;
}

const reg = await gamePost('/registerPhoneNumber', { phone: `${cfg.countryCode}${phone}` });
const { refreshToken } = await gamePost('/verifyCode', { userId: reg.userId, verificationCode: cfg.otp });
const jid = `${reg.userId}@${reg.domain}`;

const client = xmppClient({
  service: cfg.chatserver,
  domain: reg.domain,
  username: String(reg.userId),
  password: refreshToken,
  resource: `e2e-cleanup-${randomUUID().slice(0, 6)}`,
});
client.on('error', (err) => console.error('xmpp error:', err.message));
await client.start();

const items = await client.iqCaller.request(
  xml('iq', { type: 'get', to: `muclight.${reg.domain}` }, xml('query', { xmlns: 'http://jabber.org/protocol/disco#items' })),
  15000,
);
const rooms = items
  .getChild('query')
  .getChildren('item')
  .map((item) => ({ jid: item.attrs.jid, name: item.attrs.name ?? '' }));
console.log(`${jid} (phone ${phone}) is in ${rooms.length} group(s)`);

let left = 0;
for (const room of rooms) {
  if (dryRun) {
    console.log(`  would leave ${room.jid}  ${room.name}`);
    continue;
  }
  try {
    await client.iqCaller.request(
      xml(
        'iq',
        { type: 'set', to: room.jid, id: `e2e-leave-${randomUUID()}` },
        xml('query', { xmlns: 'urn:xmpp:muclight:0#affiliations' }, xml('user', { affiliation: 'none' }, jid)),
      ),
      15000,
    );
    left += 1;
    console.log(`  left ${room.jid}  ${room.name}`);
  } catch (err) {
    console.error(`  failed ${room.jid}  ${room.name}: ${err.message}`);
  }
}
if (!dryRun) console.log(`left ${left} of ${rooms.length}`);
await client.stop();
