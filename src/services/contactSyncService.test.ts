import * as Contacts from 'expo-contacts/legacy';
import * as contactRepository from '@database/contactRepository';
import * as chatService from './chatService';
import { AppState } from 'react-native';
import { addContactsChangeListener } from 'expo-contacts';
import { Contact as DeviceContact } from 'expo-contacts';
import {
  addPhoneNumberToContacts,
  startPhonebookAutoSync,
  syncPhonebook,
  syncPhonebookSilently,
} from './contactSyncService';

// jest.mock calls are hoisted above these imports by babel-jest.
jest.mock('expo-contacts/legacy', () => ({
  Fields: { PhoneNumbers: 'phoneNumbers', Name: 'name' },
  requestPermissionsAsync: jest.fn(async () => ({ status: 'granted' })),
  getPermissionsAsync: jest.fn(async () => ({ status: 'granted', accessPrivileges: 'all' })),
  getContactsAsync: jest.fn(),
}));
jest.mock('expo-contacts', () => ({
  Contact: { presentCreateForm: jest.fn() },
  addContactsChangeListener: jest.fn(() => ({ remove: jest.fn() })),
}));
jest.mock('@database/contactRepository', () => ({
  getPhonebookEntries: jest.fn(async () => []),
  getContactByNumber: jest.fn(async () => null),
  applyPhonebookChanges: jest.fn(async () => ({ removedJids: [], restored: [] })),
}));
jest.mock('@gameserver/contactLookupApi', () => ({}));
jest.mock('./chatService', () => ({
  notifyAllRooms: jest.fn(),
  queueRosterChanges: jest.fn(),
  whenChatSynced: jest.fn(async () => undefined),
}));
jest.mock('./authService', () => ({ COUNTRY_CODE: '91', getStoredDomain: jest.fn() }));
const mockConsent = { contactsDisclosureAccepted: true };
jest.mock('@store/index', () => ({
  store: { getState: () => ({ consent: mockConsent }), dispatch: jest.fn() },
}));

const getContactsAsync = Contacts.getContactsAsync as jest.Mock;
const getPermissionsAsync = Contacts.getPermissionsAsync as jest.Mock;
const getPhonebookEntries = contactRepository.getPhonebookEntries as jest.Mock;
const applyChanges = contactRepository.applyPhonebookChanges as jest.Mock;

const phonebook = (...people: { name: string; numbers: string[] }[]) => ({
  data: people.map((p) => ({
    name: p.name,
    phoneNumbers: p.numbers.map((number) => ({ number })),
  })),
});

describe('syncPhonebook', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConsent.contactsDisclosureAccepted = true;
  });

  it('stores every valid number of a contact, once each', async () => {
    getContactsAsync.mockResolvedValueOnce({
      data: [
        {
          name: ' Asha ',
          phoneNumbers: [
            { number: '+1 415 555 0100' }, // foreign, doesn't normalize: skipped alone
            { number: '+91 90000 00001' },
            { number: '9000000002' },
            { number: '90000-00001' }, // same as the second, formatted differently
          ],
        },
        { name: 'No numbers', phoneNumbers: [] },
        { name: '', phoneNumbers: [{ number: '9000000009' }] },
      ],
    });

    await syncPhonebook();

    expect(applyChanges).toHaveBeenCalledWith({
      upserts: [
        { contactNumber: 919000000001, phonebookName: 'Asha' },
        { contactNumber: 919000000002, phonebookName: 'Asha' },
      ],
      removedNumbers: [],
    });
    expect(chatService.notifyAllRooms).toHaveBeenCalledTimes(1);
  });

  it('writes only what changed: new and renamed numbers, and removed ones', async () => {
    getPhonebookEntries.mockResolvedValueOnce([
      { contactNumber: 919000000001, phonebookName: 'Asha' }, // unchanged
      { contactNumber: 919000000002, phonebookName: 'Ravi' }, // renamed below
      { contactNumber: 919000000003, phonebookName: 'Gone' }, // deleted from the phone
    ]);
    getContactsAsync.mockResolvedValueOnce(
      phonebook(
        { name: 'Asha', numbers: ['9000000001'] },
        { name: 'Ravi K', numbers: ['9000000002'] },
        { name: 'New', numbers: ['9000000004'] },
      ),
    );

    await syncPhonebook();

    expect(applyChanges).toHaveBeenCalledWith({
      upserts: [
        { contactNumber: 919000000002, phonebookName: 'Ravi K' },
        { contactNumber: 919000000004, phonebookName: 'New' },
      ],
      removedNumbers: [919000000003],
    });
  });

  it('takes a deleted JewelChat contact off the roster, and puts a re-added one back', async () => {
    getPhonebookEntries.mockResolvedValueOnce([
      { contactNumber: 919000000003, phonebookName: 'Gone' },
    ]);
    getContactsAsync.mockResolvedValueOnce(phonebook({ name: 'Back', numbers: ['9000000005'] }));
    applyChanges.mockResolvedValueOnce({
      removedJids: ['3@jewelchat.net'],
      restored: [{ jid: '5@jewelchat.net', name: 'Back' }],
    });

    await syncPhonebook();

    expect(chatService.queueRosterChanges).toHaveBeenCalledWith([
      { jid: '3@jewelchat.net', change: { op: 'remove' } },
      { jid: '5@jewelchat.net', change: { op: 'add', name: 'Back' } },
    ]);
  });

  it('does no writes and no refresh when nothing changed', async () => {
    getPhonebookEntries.mockResolvedValueOnce([
      { contactNumber: 919000000001, phonebookName: 'Asha' },
    ]);
    getContactsAsync.mockResolvedValueOnce(phonebook({ name: 'Asha', numbers: ['9000000001'] }));

    await syncPhonebook();

    expect(applyChanges).not.toHaveBeenCalled();
    expect(chatService.notifyAllRooms).not.toHaveBeenCalled();
  });

  it('never removes on iOS limited access or an empty read', async () => {
    const stored = [{ contactNumber: 919000000003, phonebookName: 'Kept' }];

    getPermissionsAsync.mockResolvedValueOnce({ status: 'granted', accessPrivileges: 'limited' });
    getPhonebookEntries.mockResolvedValueOnce(stored);
    getContactsAsync.mockResolvedValueOnce(phonebook({ name: 'Picked', numbers: ['9000000005'] }));
    await syncPhonebook();
    expect(applyChanges).toHaveBeenLastCalledWith({
      upserts: [{ contactNumber: 919000000005, phonebookName: 'Picked' }],
      removedNumbers: [],
    });

    applyChanges.mockClear();
    getPhonebookEntries.mockResolvedValueOnce(stored);
    getContactsAsync.mockResolvedValueOnce({ data: [] });
    await syncPhonebook();
    expect(applyChanges).not.toHaveBeenCalled();
  });
});

describe('syncPhonebookSilently', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockConsent.contactsDisclosureAccepted = true;
  });

  it('never prompts: skips before the disclosure is accepted or access is granted', async () => {
    mockConsent.contactsDisclosureAccepted = false;
    await syncPhonebookSilently();
    mockConsent.contactsDisclosureAccepted = true;
    getPermissionsAsync.mockResolvedValueOnce({ status: 'undetermined' });
    await syncPhonebookSilently();

    expect(Contacts.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(getContactsAsync).not.toHaveBeenCalled();
  });

  it('syncs once the user has allowed it', async () => {
    getContactsAsync.mockResolvedValueOnce(
      phonebook({ name: 'Asha', numbers: ['9000000001', '9000000002'] }),
    );
    await syncPhonebookSilently();

    expect(Contacts.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(applyChanges).toHaveBeenCalledWith({
      upserts: [
        { contactNumber: 919000000001, phonebookName: 'Asha' },
        { contactNumber: 919000000002, phonebookName: 'Asha' },
      ],
      removedNumbers: [],
    });
  });
});

describe('startPhonebookAutoSync', () => {
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  let appStateListener: ((state: string) => void) | null = null;

  beforeEach(() => {
    jest.clearAllMocks();
    mockConsent.contactsDisclosureAccepted = true;
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
      appStateListener = listener as (state: string) => void;
      return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
    });
    Object.defineProperty(AppState, 'currentState', { value: 'active', configurable: true });
  });

  it('starts listening once access is granted from a picker, and syncs on the next return to the app', async () => {
    // Signed in, but contacts access not granted yet: nothing to do.
    getPermissionsAsync.mockResolvedValue({ status: 'undetermined' });
    const stop = startPhonebookAutoSync();
    await flush();
    expect(getContactsAsync).not.toHaveBeenCalled();
    expect(addContactsChangeListener).not.toHaveBeenCalled();

    // The user opens Select Contact and allows access.
    getPermissionsAsync.mockResolvedValue({ status: 'granted', accessPrivileges: 'all' });
    getContactsAsync.mockResolvedValue(
      phonebook({ name: 'Asha', numbers: ['9000000001', '9000000002'] }),
    );
    await syncPhonebook();
    await flush();
    expect(addContactsChangeListener).toHaveBeenCalledTimes(1);

    stop();

    // A later run where the change listener couldn't attach: a phonebook edit
    // made outside the app can't have been seen, so returning to the app
    // syncs even though the last sync was moments ago.
    (addContactsChangeListener as jest.Mock).mockImplementation(() => {
      throw new Error('observer refused');
    });
    const stopAgain = startPhonebookAutoSync();
    await flush();
    applyChanges.mockClear();
    const stored = [
      { contactNumber: 919000000001, phonebookName: 'Asha' },
      { contactNumber: 919000000002, phonebookName: 'Asha' },
    ];
    getPhonebookEntries.mockResolvedValue(stored);
    getContactsAsync.mockResolvedValue(phonebook({ name: 'Asha', numbers: ['9000000001'] }));
    appStateListener?.('background');
    appStateListener?.('active');
    await flush();
    await flush();
    expect(applyChanges).toHaveBeenCalledWith({ upserts: [], removedNumbers: [919000000002] });
    stopAgain();
    (addContactsChangeListener as jest.Mock).mockImplementation(() => ({ remove: jest.fn() }));
    getPhonebookEntries.mockResolvedValue([]);
  });
});

describe('addPhoneNumberToContacts', () => {
  const getContactByNumber = contactRepository.getContactByNumber as jest.Mock;
  const presentCreateForm = DeviceContact.presentCreateForm as jest.Mock;

  beforeEach(() => {
    getContactByNumber.mockReset().mockResolvedValue(null);
    presentCreateForm.mockReset().mockResolvedValue(true);
    getContactsAsync.mockResolvedValue(phonebook());
  });

  it('says a phonebook contact is already saved, without opening the form', async () => {
    getContactByNumber.mockResolvedValue({
      IS_PHONEBOOK_CONTACT: 1,
      PHONEBOOK_CONTACT_NAME: 'Priya',
      CONTACT_NAME: null,
      JID: '7@jewelchat.net',
    });
    await expect(addPhoneNumberToContacts('98765 43210'.replace(/\D/g, ''))).resolves.toEqual({
      outcome: 'exists',
      name: 'Priya',
      jid: '7@jewelchat.net',
      number: 919876543210,
    });
    expect(getContactByNumber).toHaveBeenCalledWith(919876543210);
    expect(presentCreateForm).not.toHaveBeenCalled();
  });

  it('opens the form for a number not in the phonebook, pre-filled in +country form', async () => {
    getContactByNumber.mockResolvedValue({ IS_PHONEBOOK_CONTACT: 0, JID: '7@jewelchat.net' });
    await expect(addPhoneNumberToContacts('+919876543210')).resolves.toEqual({ outcome: 'saved' });
    expect(presentCreateForm).toHaveBeenCalledWith({
      phones: [{ label: 'mobile', number: '+919876543210' }],
    });
  });

  it('offers a foreign number to the form as typed, without a phonebook check', async () => {
    presentCreateForm.mockResolvedValue(false);
    await expect(addPhoneNumberToContacts('+14155550123')).resolves.toEqual({
      outcome: 'cancelled',
    });
    expect(getContactByNumber).not.toHaveBeenCalled();
    expect(presentCreateForm).toHaveBeenCalledWith({
      phones: [{ label: 'mobile', number: '+14155550123' }],
    });
  });
});
