import { useCallback, useEffect, useState } from 'react';
import { getAllContactsForPicker } from '@database/contactRepository';
import { syncPhonebook } from '@services/contactSyncService';
import { subscribeToAllRooms } from '@services/chatService';
import type { Contact } from '@app-types/chat';

interface UseSelectableContactsResult {
  contacts: Contact[];
  loading: boolean;
  /** Re-reads the phonebook (with any needed prompt), then the list. */
  refresh: () => Promise<void>;
  refreshing: boolean;
}

function contactSortKey(contact: Contact): string {
  return (contact.CONTACT_NAME ?? contact.PHONEBOOK_CONTACT_NAME ?? '').toLowerCase();
}

/** "Active" = resolved, registered JewelChat user — see plan Assumption 1 (no real presence signal exists). */
export function isActive(contact: Contact): boolean {
  return contact.IS_REGIS === 1 && contact.JEWELCHAT_ID != null;
}

function byActiveThenName(a: Contact, b: Contact): number {
  const aActive = isActive(a);
  const bActive = isActive(b);
  if (aActive !== bActive) return aActive ? -1 : 1;
  return contactSortKey(a).localeCompare(contactSortKey(b));
}

/**
 * Backs the contact pickers: resyncs the phonebook on open, then returns one
 * list, active contacts on top and alphabetical otherwise. Later Contact-table
 * changes (messages, background phonebook syncs) only re-read SQLite.
 */
export function useSelectableContacts(): UseSelectableContactsResult {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  const reload = useCallback(async () => {
    const rows = await getAllContactsForPicker();
    setContacts([...rows].sort(byActiveThenName));
    setLoading(false);
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    try {
      await syncPhonebook();
      await reload();
    } finally {
      setRefreshing(false);
    }
  }, [reload]);

  useEffect(() => {
    // Initial phonebook resync + SQLite read — an external-system fetch,
    // not derivable from props/state during render.
    void (async () => {
      await syncPhonebook();
      await reload();
    })();
  }, [reload]);

  useEffect(() => subscribeToAllRooms(() => void reload()), [reload]);

  return { contacts, loading, refresh, refreshing };
}
