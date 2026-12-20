import { markGroupLeft, updateLastMessagePreview } from '../database/contactRepository';
import { insertSystemMessage } from '../database/messageRepository';
import { MSG_TYPE } from '../types/chat';

/**
 * A group we're no longer in stays in the chat list, read-only, with a
 * system line saying why, instead of its row being deleted.
 *
 * mod_muc_light's affiliations notification only says our affiliation became
 * `none`: it looks the same whether we left, were removed, or the owner
 * deleted the room. So chatService records what *we* asked for just before
 * sending the IQ (`expectOwnGroupExit`), and whichever of the notification or
 * the IQ result lands first writes the line with that wording.
 */
export type OwnGroupExit = 'left' | 'deleted';

const expectedExits = new Map<string, OwnGroupExit>();

export function expectOwnGroupExit(groupJid: string, kind: OwnGroupExit): void {
  expectedExits.set(groupJid.toLowerCase(), kind);
}

export function cancelOwnGroupExit(groupJid: string): void {
  expectedExits.delete(groupJid.toLowerCase());
}

function exitText(kind: OwnGroupExit | undefined): string {
  if (kind === 'left') return 'You left the group';
  if (kind === 'deleted') return 'You deleted this group';
  return "You're no longer a member of this group";
}

/**
 * Marks the group left and writes the system line (also as the chat-list
 * preview) — once only: a second call for the same exit is a no-op.
 */
export async function recordGroupExit(groupJid: string, stanzaId?: string | null): Promise<boolean> {
  const key = groupJid.toLowerCase();
  const kind = expectedExits.get(key);
  const changed = await markGroupLeft(groupJid);
  if (!changed) return false;
  expectedExits.delete(key);

  const now = Date.now();
  const text = exitText(kind);
  await insertSystemMessage({
    chatRoomJid: groupJid,
    senderMsgId: `sys-exit-${stanzaId ?? now}`,
    text,
    createdTime: now,
  });
  await updateLastMessagePreview(groupJid, { msgText: text, msgType: MSG_TYPE.SYSTEM, createdTime: now });
  return true;
}

