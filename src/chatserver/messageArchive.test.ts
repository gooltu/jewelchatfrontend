import { DOMParser } from '@xmldom/xmldom';
import { handleResultStanza, type ArchivedMessage, type ArchivedReaction } from './messageArchive';

// jest.mock calls are hoisted above these imports by babel-jest. Strophe's
// real JID helpers, inlined: the package can't load under jest.
jest.mock('react-native-strophe', () => ({
  $iq: jest.fn(),
  Strophe: {
    getBareJidFromJid: (jid: string) => jid.split('/')[0],
    getDomainFromJid: (jid: string) => jid.split('/')[0].split('@')[1] ?? null,
    getResourceFromJid: (jid: string) =>
      jid.includes('/') ? jid.slice(jid.indexOf('/') + 1) : null,
  },
}));
jest.mock('./stropheClient', () => ({}));
jest.mock('./stropheEvents', () => jest.requireActual('./xmlHelpers'));
jest.mock('../database/messageRepository', () => ({}));

const ME = '2@jewelchat.net';
const QUERY = 'mam-1';

function archived(attrs: string, extra = ''): ArchivedMessage | null {
  const xml = `<message xmlns="jabber:client" to="${ME}">
    <result xmlns="urn:xmpp:mam:2" queryid="${QUERY}" id="a1">
      <forwarded xmlns="urn:xmpp:forward:0">
        <delay xmlns="urn:xmpp:delay" stamp="2026-12-19T03:00:00Z"/>
        <message from="11@jewelchat.net/res" to="${ME}" id="m1" type="chat" ${attrs}>
          <body>hello</body>${extra}
        </message>
      </forwarded>
    </result>
  </message>`;
  const stanza = new DOMParser().parseFromString(xml, 'text/xml')
    .documentElement as unknown as Element;
  let got: ArchivedMessage | null = null;
  handleResultStanza(stanza, QUERY, ME, (m) => {
    got = m;
  });
  return got;
}

describe('handleResultStanza', () => {
  it('keeps the forwarded marker on a message fetched from history', () => {
    expect(archived('forwarded="1"')).toMatchObject({ senderMsgId: 'm1', isForwarded: true });
  });

  it('is not forwarded without the marker', () => {
    expect(archived('')).toMatchObject({ senderMsgId: 'm1', isForwarded: false });
  });

  it('keeps what a reply quotes', () => {
    expect(archived('', '<reply id="p1" creator="2@jewelchat.net"/>')).toMatchObject({
      replyTo: { id: 'p1', creator: '2@jewelchat.net' },
    });
  });

  it('has no reply without the element', () => {
    expect(archived('')).toMatchObject({ replyTo: null });
  });
});

describe('archived reactions', () => {
  function archivedReaction(
    from: string,
    to: string,
    type: string,
  ): {
    message: ArchivedMessage | null;
    reaction: ArchivedReaction | null;
  } {
    const xml = `<message xmlns="jabber:client" to="${ME}">
      <result xmlns="urn:xmpp:mam:2" queryid="${QUERY}" id="a2">
        <forwarded xmlns="urn:xmpp:forward:0">
          <delay xmlns="urn:xmpp:delay" stamp="2026-12-19T03:00:00Z"/>
          <message from="${from}" to="${to}" id="reaction-9" type="${type}">
            <reactions xmlns="urn:xmpp:reactions:0" id="12" creator="${ME}"><reaction>👍</reaction></reactions>
            <store xmlns="urn:xmpp:hints"/>
          </message>
        </forwarded>
      </result>
    </message>`;
    const stanza = new DOMParser().parseFromString(xml, 'text/xml')
      .documentElement as unknown as Element;
    let message: ArchivedMessage | null = null;
    let reaction: ArchivedReaction | null = null;
    handleResultStanza(
      stanza,
      QUERY,
      ME,
      (m) => {
        message = m;
      },
      (r) => {
        reaction = r;
      },
    );
    return { message, reaction };
  }

  const payload = { targetId: '12', creator: ME, emojis: ['👍'] };
  const timestampMs = Date.parse('2026-12-19T03:00:00Z');

  it('a peer reaction in the 1:1 archive is theirs, in their chat', () => {
    expect(archivedReaction('11@jewelchat.net/res', ME, 'chat')).toEqual({
      message: null,
      reaction: {
        chatRoomJid: '11@jewelchat.net',
        isGroupMsg: false,
        reactorJid: '11@jewelchat.net',
        reaction: payload,
        timestampMs,
      },
    });
  });

  it('our own reaction in the 1:1 archive is in the chat it was sent to', () => {
    expect(archivedReaction(`${ME}/res`, '11@jewelchat.net', 'chat').reaction).toMatchObject({
      chatRoomJid: '11@jewelchat.net',
      reactorJid: ME,
    });
  });

  it("a group reaction is the occupant member's, in the room", () => {
    expect(
      archivedReaction('g1@muclight.jewelchat.net/11@jewelchat.net', ME, 'groupchat').reaction,
    ).toMatchObject({
      chatRoomJid: 'g1@muclight.jewelchat.net',
      isGroupMsg: true,
      reactorJid: '11@jewelchat.net',
    });
  });

  it('skips error bounces', () => {
    expect(archivedReaction('11@jewelchat.net/res', ME, 'error')).toEqual({
      message: null,
      reaction: null,
    });
  });

  it('carries the model of a Jewel AI answer', () => {
    expect(archived('', '<jewelai xmlns="urn:jewelchat:ai" model="llama"/>')).toMatchObject({
      aiModel: 'llama',
    });
  });

  it('is no Jewel AI answer without the element', () => {
    expect(archived('')?.aiModel ?? null).toBeNull();
  });

  it('carries a Jewel AI document sent into the chat', () => {
    const prefix = 'uploads/aidocs/8/0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8/';
    const m = archived('', `<jewelai xmlns="urn:jewelchat:ai" model="llama"/><aidoc xmlns="urn:jewelchat:ai" prefix="${prefix}" kind="guide" title="Trip"/>`);
    expect(JSON.parse(m?.aiDocument ?? 'null')).toMatchObject({ kind: 'guide', title: 'Trip', prefix, status: 'done' });
  });

  it('ignores <aidoc/> on a message that is not from Jewel AI', () => {
    const prefix = 'uploads/aidocs/8/0b1c2d3e-4f50-4a61-8b72-93a4b5c6d7e8/';
    expect(archived('', `<aidoc xmlns="urn:jewelchat:ai" prefix="${prefix}" title="Trip"/>`)?.aiDocument ?? null).toBeNull();
  });
});
