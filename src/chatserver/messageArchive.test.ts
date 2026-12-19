import { DOMParser } from '@xmldom/xmldom';
import { handleResultStanza, type ArchivedMessage } from './messageArchive';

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
      replyTo: { senderMsgId: 'p1', creatorJid: '2@jewelchat.net' },
    });
  });

  it('has no reply without the element', () => {
    expect(archived('')).toMatchObject({ replyTo: null });
  });
});
