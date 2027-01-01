// expo-contacts' top-level getContactsAsync/requestPermissionsAsync were
// deprecated in SDK 57 in favor of a new class-based API; the legacy
// sub-import keeps the same function-based surface we use here.
import { Alert, AppState, Platform } from 'react-native';
import * as Contacts from 'expo-contacts/legacy';
import { Contact as DeviceContact, addContactsChangeListener } from 'expo-contacts';
import * as IntentLauncher from 'expo-intent-launcher';
import * as contactRepository from '@database/contactRepository';
import * as contactLookupApi from '@gameserver/contactLookupApi';
import * as chatService from './chatService';
import { COUNTRY_CODE, getStoredDomain } from './authService';
import type { Contact } from '@app-types/chat';
import { store } from '@store/index';
import { contactsDisclosureAccepted } from '@store/slices/consentSlice';

/**
 * Orchestrates the device phonebook and the lazy JewelChat identity lookup —
 * screens call this, never expo-contacts/contactRepository/contactLookupApi
 * directly.
 */

/** Strips formatting and applies this app's single-country-code convention (see authService.COUNTRY_CODE). */
function normalizePhoneNumber(raw: string): number | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) return Number(`${COUNTRY_CODE}${digits}`);
  if (digits.length > 10 && digits.startsWith(COUNTRY_CODE)) return Number(digits);
  return null;
}

let disclosurePrompt: Promise<boolean> | null = null;

/**
 * Google Play prominent disclosure for contacts. It must appear in the app,
 * before the OS permission prompt, say what is collected and why, and need an
 * affirmative tap. Shown until accepted once (persisted in consentSlice).
 * Single-flight, so screens that mount at the same time share one dialog.
 */
export function ensureContactsDisclosureAccepted(): Promise<boolean> {
  if (store.getState().consent.contactsDisclosureAccepted) return Promise.resolve(true);
  if (!disclosurePrompt) {
    disclosurePrompt = new Promise<boolean>((resolve) => {
      Alert.alert(
        'Find friends on Jewel Chat',
        'Jewel Chat reads the names and phone numbers in your contacts to show which of your contacts use ' +
          "Jewel Chat. Your contact list stays on this device. When you tap a contact, that contact's phone " +
          "number is sent to Jewel Chat's server to check whether they have an account.",
        [
          { text: 'Not now', style: 'cancel', onPress: () => resolve(false) },
          {
            text: 'Continue',
            onPress: () => {
              store.dispatch(contactsDisclosureAccepted());
              resolve(true);
            },
          },
        ],
        { cancelable: true, onDismiss: () => resolve(false) },
      );
    }).finally(() => {
      disclosurePrompt = null;
    });
  }
  return disclosurePrompt;
}

/**
 * Interactive phonebook sync: shows the disclosure and the OS permission
 * prompt if needed, then reconciles. Used by the contact pickers when they
 * open, their Refresh action, and the unknown-sender "Add to contacts" flow.
 */
export async function syncPhonebook(): Promise<void> {
  try {
    if (!(await ensureContactsDisclosureAccepted())) return;
    const { status } = await Contacts.requestPermissionsAsync();
    if (status !== 'granted') return;
    await runReconcile();
    // Access may have been granted just now: start listening for changes.
    void onInteractiveSync?.();
  } catch (error) {
    if (__DEV__) console.log('[contactSyncService] syncPhonebook failed:', error);
  }
}

/**
 * Background phonebook sync (foreground return, phonebook change events):
 * never shows the disclosure or a permission prompt. Does nothing until the
 * user has accepted the disclosure and granted access from a picker.
 */
export async function syncPhonebookSilently(): Promise<void> {
  try {
    if (!(await canSyncSilently())) return;
    await runReconcile();
  } catch (error) {
    if (__DEV__) console.log('[contactSyncService] syncPhonebookSilently failed:', error);
  }
}

async function canSyncSilently(): Promise<boolean> {
  if (!store.getState().consent.contactsDisclosureAccepted) return false;
  const { status } = await Contacts.getPermissionsAsync();
  return status === 'granted';
}

/** Set while startPhonebookAutoSync runs: attaches the change listener after an interactive sync. */
let onInteractiveSync: (() => Promise<void>) | null = null;

/** Time of the last finished reconcile (any trigger), for the foreground throttle. */
let lastReconciledAt = 0;
let reconcileInFlight: Promise<void> | null = null;
let reconcileAgain = false;

/**
 * Single-flight: a request that arrives during a reconcile runs one more pass
 * after it (the phonebook may have changed meanwhile), and every caller's
 * promise settles once that pass is done.
 */
function runReconcile(): Promise<void> {
  if (reconcileInFlight) {
    reconcileAgain = true;
    return reconcileInFlight;
  }
  reconcileInFlight = (async () => {
    do {
      reconcileAgain = false;
      await reconcilePhonebook();
      lastReconciledAt = Date.now();
    } while (reconcileAgain);
  })().finally(() => {
    reconcileInFlight = null;
  });
  return reconcileInFlight;
}

/**
 * Reads the device phonebook and reconciles it into the Contact table.
 * Local-only: never resolves JewelChat identity (that's lazy, see
 * resolveContactOnTap). Compares against what's stored and writes only the
 * differences, in one transaction, so an unchanged phonebook costs one
 * phonebook read and one SELECT, and no writes.
 */
async function reconcilePhonebook(): Promise<void> {
  const permission = await Contacts.getPermissionsAsync();
  const { data } = await Contacts.getContactsAsync({
    fields: [Contacts.Fields.PhoneNumbers, Contacts.Fields.Name],
  });

  const phonebook = new Map<number, string>();
  for (const person of data) {
    const name = person.name?.trim();
    if (!name || !person.phoneNumbers?.length) continue;
    // Every number, not just the first: a friend's JewelChat account may be
    // on their second (e.g. "Work") number. One Contact row per number,
    // since CONTACT_NUMBER is the unique key. Numbers that don't normalize
    // (landlines, foreign) are skipped individually, not the whole contact.
    // The same number saved twice (or on two contacts) keeps the first name.
    for (const phone of person.phoneNumbers) {
      const contactNumber = normalizePhoneNumber(phone.number ?? '');
      if (contactNumber !== null && !phonebook.has(contactNumber)) {
        phonebook.set(contactNumber, name);
      }
    }
  }

  const stored = await contactRepository.getPhonebookEntries();
  const storedNames = new Map(stored.map((entry) => [entry.contactNumber, entry.phonebookName]));

  const upserts: contactRepository.PhonebookEntry[] = [];
  for (const [contactNumber, phonebookName] of phonebook) {
    if (storedNames.get(contactNumber) !== phonebookName)
      upserts.push({ contactNumber, phonebookName });
  }

  // Never remove on a partial read: iOS "limited" access returns only the
  // contacts the user picked, and an empty read is far more likely a failed
  // read than a phone with every contact deleted.
  const fullRead = permission.accessPrivileges !== 'limited' && phonebook.size > 0;
  const removedNumbers = fullRead
    ? stored.map((entry) => entry.contactNumber).filter((n) => !phonebook.has(n))
    : [];

  if (upserts.length === 0 && removedNumbers.length === 0) return;
  const roster = await contactRepository.applyPhonebookChanges({ upserts, removedNumbers });
  chatService.notifyAllRooms();
  chatService.queueRosterChanges([
    ...roster.removedJids.map((jid) => ({ jid, change: { op: 'remove' as const } })),
    ...roster.restored.map(({ jid, name }) => ({ jid, change: { op: 'add' as const, name } })),
  ]);
}

/** At most one automatic sync per this interval on return to the foreground. */
export const FOREGROUND_SYNC_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Phonebook change events come in bursts (Android sends one per table, and sync apps write often). */
export const CHANGE_DEBOUNCE_MS = 10_000;

/**
 * Keeps the Contact table in step with the phonebook while signed in, with no
 * prompts (see syncPhonebookSilently). Mounted once, from usePhonebookAutoSync:
 * - phonebook change events (expo-contacts: Android ContentObserver, iOS
 *   CNContactStoreDidChange), debounced; only while the app is running, and
 *   a change seen in the background syncs on the next foreground;
 * - start (cold launch / sign-in) and return to the foreground, at most once
 *   per FOREGROUND_SYNC_INTERVAL_MS unless a change was seen.
 * Every sync waits for chatService.whenChatSynced(), so it never competes
 * with message catch-up for the database.
 * Returns the cleanup.
 */
export function startPhonebookAutoSync(): () => void {
  let stopped = false;
  let changedSinceSync = false;
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;
  let changeSubscription: { remove: () => void } | null = null;

  const syncAfterChat = (): void => {
    void chatService.whenChatSynced().then(async () => {
      if (stopped) return;
      changedSinceSync = false;
      await syncPhonebookSilently();
      // Subscribed only once access is granted: Android refuses a contacts
      // observer without READ_CONTACTS.
      if (!stopped) await ensureChangeSubscription();
    });
  };

  const syncIfDue = (): void => {
    // Without a change listener (access granted only this session, from a
    // picker) a phonebook edit made outside the app can't have been seen, so
    // the throttle can't be trusted: sync.
    if (
      !changeSubscription ||
      changedSinceSync ||
      Date.now() - lastReconciledAt >= FOREGROUND_SYNC_INTERVAL_MS
    ) {
      syncAfterChat();
    } else {
      void ensureChangeSubscription();
    }
  };

  const onPhonebookChanged = (): void => {
    changedSinceSync = true;
    if (AppState.currentState !== 'active') return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      if (!stopped && AppState.currentState === 'active') syncAfterChat();
    }, CHANGE_DEBOUNCE_MS);
  };

  async function ensureChangeSubscription(): Promise<void> {
    if (changeSubscription || stopped) return;
    try {
      if (!(await canSyncSilently()) || changeSubscription || stopped) return;
      changeSubscription = addContactsChangeListener(onPhonebookChanged);
    } catch (error) {
      if (__DEV__) console.log('[contactSyncService] contacts change listener failed:', error);
    }
  }

  let previousAppState = AppState.currentState;
  const appStateSubscription = AppState.addEventListener('change', (next) => {
    if (previousAppState === 'background' && next === 'active') syncIfDue();
    previousAppState = next;
  });

  onInteractiveSync = ensureChangeSubscription;
  syncIfDue();

  return () => {
    stopped = true;
    if (onInteractiveSync === ensureChangeSubscription) onInteractiveSync = null;
    if (debounceTimer) clearTimeout(debounceTimer);
    appStateSubscription.remove();
    changeSubscription?.remove();
    changeSubscription = null;
  };
}

/**
 * Opens the OS "new contact" form so the user saves the contact themselves.
 * On Android it's an ACTION_INSERT intent, so no WRITE_CONTACTS permission
 * (deliberately stripped in app.config.ts).
 *
 * With a number (the unknown-sender prompt) it's pre-filled through
 * expo-contacts. Google Contacts answers any pre-filled insert with its short
 * "Add to contacts" sheet, which is fine when the number is already there.
 *
 * Without one (the Contacts screen's New contact button) that sheet shows only
 * a Name field. expo-contacts always attaches a data extra, even an empty one,
 * so on Android we send a bare insert through expo-intent-launcher instead,
 * which opens the full editor with a phone field. finishActivityOnSaveCompleted
 * returns to the app after Save instead of showing the saved contact.
 *
 * Resolves true if the OS reports a contact was saved. Android's reply is not
 * always reliable, so callers should re-sync the phonebook either way.
 */
export async function presentCreateContactForm(phone?: number | string): Promise<boolean> {
  try {
    if (phone == null && Platform.OS === 'android') {
      const result = await IntentLauncher.startActivityAsync('android.intent.action.INSERT', {
        type: 'vnd.android.cursor.dir/contact',
        extra: { finishActivityOnSaveCompleted: true },
      });
      return result.resultCode === IntentLauncher.ResultCode.Success;
    }
    return await DeviceContact.presentCreateForm(
      phone == null
        ? {}
        : {
            phones: [{ label: 'mobile', number: typeof phone === 'number' ? `+${phone}` : phone }],
          },
    );
  } catch (error) {
    if (__DEV__) console.log('[contactSyncService] presentCreateContactForm failed:', error);
    return false;
  }
}

export type AddPhoneNumberResult =
  | { outcome: 'exists'; name: string; jid: string | null; number: number }
  | { outcome: 'saved' | 'cancelled' };

/**
 * A phone number tapped in a message: if it's already in the phonebook
 * (the synced `Contact` rows), says so instead of opening the form;
 * otherwise opens the OS create-contact form with it pre-filled, then
 * re-syncs the phonebook. `raw` is the number as found in the text (digits,
 * "+" kept if typed). A number in this app's country format is matched
 * against the phonebook; any other is just offered to the form. Without
 * contacts access nothing is synced, so the form opens.
 */
export async function addPhoneNumberToContacts(raw: string): Promise<AddPhoneNumberResult> {
  const normalized = normalizePhoneNumber(raw);
  if (normalized != null) {
    const existing = await contactRepository.getContactByNumber(normalized);
    if (existing?.IS_PHONEBOOK_CONTACT === 1) {
      return {
        outcome: 'exists',
        name: existing.PHONEBOOK_CONTACT_NAME ?? existing.CONTACT_NAME ?? `+${normalized}`,
        jid: existing.JID,
        number: normalized,
      };
    }
  }
  const saved = await presentCreateContactForm(normalized ?? raw);
  void syncPhonebookSilently();
  return { outcome: saved ? 'saved' : 'cancelled' };
}

export type ResolveContactResult =
  { outcome: 'chat'; jid: string } | { outcome: 'bareProfile'; contact: Contact };

/**
 * Tap-to-resolve: uses an already-known JID immediately, otherwise makes a
 * single lazy lookup call (see plan Assumption 3 — lookup is deliberately
 * per-contact, never bulk during sync).
 */
export async function resolveContactOnTap(contact: Contact): Promise<ResolveContactResult> {
  if (contact.JEWELCHAT_ID != null && contact.JID) {
    return { outcome: 'chat', jid: contact.JID };
  }

  if (contact.CONTACT_NUMBER == null) {
    return { outcome: 'bareProfile', contact };
  }

  const result = await contactLookupApi.downloadContactByPhone(String(contact.CONTACT_NUMBER));
  if (!result) {
    return { outcome: 'bareProfile', contact };
  }

  const domain = await getStoredDomain();
  if (!domain) {
    if (__DEV__)
      console.log('[contactSyncService] resolveContactOnTap: no stored domain, cannot build JID');
    return { outcome: 'bareProfile', contact };
  }

  const jid = `${result.jewelchatId}@${domain}`;
  await contactRepository.attachJewelchatIdentity({
    contactNumber: contact.CONTACT_NUMBER,
    jewelchatId: result.jewelchatId,
    jid,
    statusMsg: result.status,
  });

  // This device's first-ever discovery that this phonebook contact is a
  // JewelChat user — the one moment to tell the XMPP server about the new
  // relationship. Fire-and-forget, best-effort, matching every other XMPP
  // housekeeping call in this codebase (see roster-presence-subscriptions
  // plan). Naturally fires only once per contact: the early-return above
  // short-circuits every subsequent tap once JEWELCHAT_ID/JID are set.
  chatService.addToRosterAndSubscribe(
    jid,
    contact.CONTACT_NAME ?? contact.PHONEBOOK_CONTACT_NAME ?? undefined,
  );

  return { outcome: 'chat', jid };
}
