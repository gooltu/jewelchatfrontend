import { useEffect } from 'react';
import { startPhonebookAutoSync } from '@services/contactSyncService';

/**
 * Keeps the Contact table in step with the phonebook while signed in: on
 * phonebook changes, at start and on return to the foreground (throttled),
 * never with a prompt. Mounted once, in TabNavigator. See
 * contactSyncService.startPhonebookAutoSync.
 */
export function usePhonebookAutoSync(): void {
  useEffect(() => startPhonebookAutoSync(), []);
}
