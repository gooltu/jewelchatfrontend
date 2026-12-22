import { DOMParser } from '@xmldom/xmldom';
import { isGenuineRosterPush, readRosterItems } from './roster';

// Strophe's real JID helpers, inlined: the package can't load under jest.
jest.mock('react-native-strophe', () => ({
  $iq: jest.fn(),
  $pres: jest.fn(),
  Strophe: {
    NS: { ROSTER: 'jabber:iq:roster' },
    getBareJidFromJid: (jid: string) => (jid ? jid.split('/')[0] : null),
  },
}));

const ME = '2@jewelchat.net';
const parse = (xml: string) => new DOMParser().parseFromString(xml, 'text/xml').documentElement as unknown as Element;

describe('readRosterItems', () => {
  it('reads each item as a bare JID and its subscription; anything odd reads as "none"', () => {
    const iq = parse(`<iq type="result" xmlns="jabber:client"><query xmlns="jabber:iq:roster">
      <item jid="5@jewelchat.net" subscription="both" name="Bob"/>
      <item jid="6@jewelchat.net/phone" subscription="to"/>
      <item jid="7@jewelchat.net" subscription="from" ask="subscribe"/>
      <item jid="8@jewelchat.net"/>
      <item jid="9@jewelchat.net" subscription="bogus"/>
      <item jid="10@jewelchat.net" subscription="remove"/>
      <item/>
    </query></iq>`);
    expect(readRosterItems(iq)).toEqual([
      { jid: '5@jewelchat.net', subscription: 'both' },
      { jid: '6@jewelchat.net', subscription: 'to' },
      { jid: '7@jewelchat.net', subscription: 'from' },
      { jid: '8@jewelchat.net', subscription: 'none' },
      { jid: '9@jewelchat.net', subscription: 'none' },
      { jid: '10@jewelchat.net', subscription: 'remove' },
    ]);
  });

  it('ignores a query in another namespace', () => {
    const iq = parse(`<iq type="set"><query xmlns="urn:other"><item jid="5@jewelchat.net" subscription="both"/></query></iq>`);
    expect(readRosterItems(iq)).toEqual([]);
  });
});

describe('isGenuineRosterPush', () => {
  it('accepts a push with no "from" or from our own account, and nothing else', () => {
    expect(isGenuineRosterPush(parse('<iq type="set"/>'), ME)).toBe(true);
    expect(isGenuineRosterPush(parse(`<iq type="set" from="${ME}"/>`), `${ME}/res`)).toBe(true);
    expect(isGenuineRosterPush(parse('<iq type="set" from="9@jewelchat.net"/>'), ME)).toBe(false);
  });
});
