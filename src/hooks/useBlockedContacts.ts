import { useCallback, useEffect, useState } from 'react';
import { getBlockedContacts } from '@database/contactRepository';
import { subscribeToAllRooms } from '@services/chatService';
import type { Contact } from '@app-types/chat';

interface UseBlockedContactsResult {
  contacts: Contact[];
  loading: boolean;
}

/** Blocked 1:1 contacts, live: blocking and unblocking notify their room. Backs Settings › Blocked contacts. */
export function useBlockedContacts(): UseBlockedContactsResult {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    setContacts(await getBlockedContacts());
    setLoading(false);
  }, []);

  useEffect(() => {
    // Initial SQLite read on mount, as in useArchivedConversations.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void refresh();
  }, [refresh]);

  useEffect(() => subscribeToAllRooms(() => void refresh()), [refresh]);

  return { contacts, loading };
}
