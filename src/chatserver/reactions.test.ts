import { DOMParser } from '@xmldom/xmldom';
import { getMessageCreatorsBySenderMsgId } from '../database/messageRepository';
import {
  buildReactionStanza,
  readReactionsElement,
  resolveReactionTargetCreator,
} from './reactions';

// A tiny stand-in for Strophe's builder that renders XML, so the stanza's
// shape can be checked as text. The real package can't load under jest.
jest.mock('react-native-strophe', () => {
  interface MockNode {
    name: string;
    attrs: Record<string, string>;
    children: (MockNode | string)[];
    parent: MockNode | null;
  }
  const render = (n: MockNode): string => {
    const attrs = Object.entries(n.attrs)
      .map(([k, v]) => ` ${k}="${v}"`)
      .join('');
    const inner = n.children.map((c) => (typeof c === 'string' ? c : render(c))).join('');
    return inner ? `<${n.name}${attrs}>${inner}</${n.name}>` : `<${n.name}${attrs}/>`;
  };
  const builder = (root: MockNode) => {
    let node = root;
    const b = {
      c(name: string, attrs: Record<string, string> = {}) {
        const child: MockNode = { name, attrs, children: [], parent: node };
        node.children.push(child);
        node = child;
        return b;
      },
      t(text: string) {
        node.children.push(text);
        return b;
      },
      up() {
        node = node.parent ?? node;
        return b;
      },
      tree: () => render(root),
    };
    return b;
  };
  return {
    $msg: (attrs: Record<string, string>) =>
      builder({ name: 'message', attrs, children: [], parent: null }),
    Strophe: {
      getResourceFromJid: (jid: string) =>
        jid.includes('/') ? jid.slice(jid.indexOf('/') + 1) : null,
    },
  };
});
jest.mock('../database/messageRepository', () => ({ getMessageCreatorsBySenderMsgId: jest.fn() }));

const ME = '2@jewelchat.net';
const PEER = '11@jewelchat.net';
const ROOM = 'g1@muclight.jewelchat.net';

function parse(xml: string): Element {
  return new DOMParser().parseFromString(xml, 'text/xml').documentElement as unknown as Element;
}

describe('buildReactionStanza', () => {
  it('sends the full set, the target author, and a store hint', () => {
    const xml = buildReactionStanza({
      to: PEER,
      isGroupMsg: false,
      stanzaId: 'reaction-1',
      targetId: '12',
      creator: PEER,
      emojis: ['👍'],
    }).tree() as unknown as string;
    expect(xml).toBe(
      `<message to="${PEER}" type="chat" id="reaction-1">` +
        `<reactions xmlns="urn:xmpp:reactions:0" id="12" creator="${PEER}"><reaction>👍</reaction></reactions>` +
        `<store xmlns="urn:xmpp:hints"/></message>`,
    );
  });

  it('clears with an empty set, as groupchat in a group', () => {
    const xml = buildReactionStanza({
      to: ROOM,
      isGroupMsg: true,
      stanzaId: 'reaction-2',
      targetId: '7',
      creator: `${ROOM}/${PEER}`,
      emojis: [],
    }).tree() as unknown as string;
    expect(xml).toContain('type="groupchat"');
    expect(xml).toContain(
      `<reactions xmlns="urn:xmpp:reactions:0" id="7" creator="${ROOM}/${PEER}"/>`,
    );
  });
});

describe('readReactionsElement', () => {
  it('reads the target, author and emojis, dropping blanks and repeats', () => {
    const message = parse(
      `<message><reactions xmlns="urn:xmpp:reactions:0" id="12" creator="${ME}">` +
        `<reaction>❤️</reaction><reaction> </reaction><reaction>❤️</reaction><reaction>😂</reaction>` +
        `</reactions></message>`,
    );
    expect(readReactionsElement(message)).toEqual({
      targetId: '12',
      creator: ME,
      emojis: ['❤️', '😂'],
    });
  });

  it('treats a missing creator as unknown, and ignores other namespaces and missing ids', () => {
    expect(
      readReactionsElement(
        parse('<message><reactions xmlns="urn:xmpp:reactions:0" id="3"/></message>'),
      ),
    ).toEqual({ targetId: '3', creator: null, emojis: [] });
    expect(
      readReactionsElement(parse('<message><reactions xmlns="other" id="3"/></message>')),
    ).toBeNull();
    expect(
      readReactionsElement(parse('<message><reactions xmlns="urn:xmpp:reactions:0"/></message>')),
    ).toBeNull();
    expect(readReactionsElement(parse('<message><body>hi</body></message>'))).toBeNull();
  });
});

describe('resolveReactionTargetCreator', () => {
  const creators = getMessageCreatorsBySenderMsgId as jest.Mock;
  beforeEach(() => creators.mockReset());

  it('keeps a 1:1 creator as sent: both sides store bare JIDs', async () => {
    await expect(
      resolveReactionTargetCreator({
        chatRoomJid: PEER,
        isGroupMsg: false,
        myJid: ME,
        payload: { targetId: '12', creator: ME, emojis: ['👍'] },
      }),
    ).resolves.toBe(ME);
    expect(creators).not.toHaveBeenCalled();
  });

  it('maps a group creator to how this device stored the message', async () => {
    const base = { chatRoomJid: ROOM, isGroupMsg: true, myJid: ME };
    // The reactor quoted our message under their occupant form of us.
    await expect(
      resolveReactionTargetCreator({
        ...base,
        payload: { targetId: '5', creator: `${ROOM}/${ME}`, emojis: [] },
      }),
    ).resolves.toBe(ME);
    // The reactor reacted to their own message, which they stored under their bare JID.
    await expect(
      resolveReactionTargetCreator({
        ...base,
        payload: { targetId: '5', creator: PEER, emojis: [] },
      }),
    ).resolves.toBe(`${ROOM}/${PEER}`);
  });

  it('without a creator, places it only when the id is unambiguous', async () => {
    const args = {
      chatRoomJid: PEER,
      isGroupMsg: false,
      myJid: ME,
      payload: { targetId: '12', creator: null, emojis: ['👍'] },
    };
    creators.mockResolvedValueOnce([PEER]);
    await expect(resolveReactionTargetCreator(args)).resolves.toBe(PEER);
    creators.mockResolvedValueOnce([PEER, ME]);
    await expect(resolveReactionTargetCreator(args)).resolves.toBeNull();
    creators.mockResolvedValueOnce([]);
    await expect(resolveReactionTargetCreator(args)).resolves.toBeNull();
  });
});
