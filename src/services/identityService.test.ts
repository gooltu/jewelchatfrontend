import { downloadContactById } from '../gameserver/contactLookupApi';
import { getResolvedIdentity } from '../database/resolvedIdentityRepository';
import { resolveGroupMemberDisplayName } from './identityService';

// jest.mock calls are hoisted above these imports by babel-jest.
// Strophe's real JID helpers, inlined: the package can't load under jest.
jest.mock('react-native-strophe', () => ({
  Strophe: {
    getNodeFromJid: (jid: string) => (jid.includes('@') ? jid.split('@')[0] : null),
    getResourceFromJid: (jid: string) => {
      const i = jid.indexOf('/');
      return i < 0 ? null : jid.slice(i + 1);
    },
  },
}));
jest.mock('../gameserver/contactLookupApi', () => ({
  downloadContactById: jest.fn(async (userId: number) => ({
    jewelchatId: userId,
    phone: '9000000001',
    name: 'ignored',
  })),
}));
jest.mock('../database/contactRepository', () => ({ getContactByNumber: jest.fn(async () => null) }));
jest.mock('../database/resolvedIdentityRepository', () => ({
  getResolvedIdentity: jest.fn(async () => null),
  upsertResolvedIdentity: jest.fn(async () => undefined),
}));

describe('resolveGroupMemberDisplayName', () => {
  beforeEach(() => jest.clearAllMocks());

  it('resolves the member from a MUC-Light occupant JID, not the room id', async () => {
    const name = await resolveGroupMemberDisplayName(
      '1795-629911-546769@muclight.jewelchat.net/5@jewelchat.net',
    );
    expect(downloadContactById).toHaveBeenCalledWith(5);
    expect(name).toBe('9000000001');
  });

  it('returns a string when the server sends the phone as a number', async () => {
    jest.mocked(downloadContactById).mockResolvedValueOnce({
      jewelchatId: 9,
      phone: 919000000020 as unknown as string,
      name: null,
      status: '',
    });
    const name = await resolveGroupMemberDisplayName('9@jewelchat.net');
    expect(name).toBe('919000000020');
    expect(typeof name).toBe('string');
  });

  it('drops the ".0" an iOS build cached on the phone', async () => {
    jest.mocked(getResolvedIdentity).mockResolvedValueOnce({
      JID: '19@jewelchat.net',
      JEWELCHAT_ID: 19,
      PHONE: '919000000011.0',
      NAME: null,
      RESOLVED_TIME: 0,
    } as never);
    expect(await resolveGroupMemberDisplayName('19@jewelchat.net')).toBe('919000000011');
    expect(downloadContactById).not.toHaveBeenCalled();
  });

  it('still resolves a bare member JID', async () => {
    await resolveGroupMemberDisplayName('7@jewelchat.net');
    expect(downloadContactById).toHaveBeenCalledWith(7);
  });
});
