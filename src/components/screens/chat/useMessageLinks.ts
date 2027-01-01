import { useCallback, useState } from 'react';
import { Alert, Linking } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import type { NavigationProp, ParamListBase } from '@react-navigation/native';
import * as contactSyncService from '@services/contactSyncService';
import { formatPhoneNumber } from '../../../utils/contactDisplay';
import { findTextLinks, type TextLink } from '../../../utils/textLinks';

// Rows re-render often (receipts, reactions, playback); parse each text once.
// Bounded, since a long chat session can show thousands of messages.
const linkCache = new Map<string, TextLink[]>();
const LINK_CACHE_LIMIT = 500;

function cachedLinks(text: string): TextLink[] {
  let links = linkCache.get(text);
  if (!links) {
    links = findTextLinks(text);
    if (linkCache.size >= LINK_CACHE_LIMIT) linkCache.clear();
    linkCache.set(text, links);
  }
  return links;
}

/**
 * Tappable links and phone numbers in ChatDetailScreen's bubbles (text
 * messages and media captions). Tap a link: opens it in the browser. Tap a
 * number: says so if it's already in the phonebook (with Message when they
 * use JewelChat), otherwise opens the add-contact form. Long-press either:
 * copies it, with a "Copied" toast.
 */
export function useMessageLinks(navigation: NavigationProp<ParamListBase>, currentChatJid: string) {
  const [copied, setCopied] = useState<string | null>(null);
  const dismissCopied = useCallback(() => setCopied(null), []);

  const onPressLink = useCallback(
    (link: TextLink) => {
      if (link.kind === 'url') {
        Linking.openURL(link.value).catch(() => Alert.alert("Can't open this link", link.value));
        return;
      }
      void (async () => {
        const result = await contactSyncService.addPhoneNumberToContacts(link.value);
        if (result.outcome !== 'exists') return;
        const { name, jid, number } = result;
        const canMessage = jid != null && jid !== currentChatJid;
        Alert.alert(
          'Already in your contacts',
          `${formatPhoneNumber(number) ?? link.value} is saved as ${name}.`,
          canMessage
            ? [
                { text: 'OK', style: 'cancel' },
                {
                  text: 'Message',
                  onPress: () =>
                    navigation.dispatch({
                      type: 'PUSH',
                      payload: {
                        name: 'ChatDetail',
                        params: { chatRoomJid: jid, title: name, isGroup: false },
                      },
                    }),
                },
              ]
            : [{ text: 'OK' }],
        );
      })();
    },
    [navigation, currentChatJid],
  );

  const onLongPressLink = useCallback((link: TextLink) => {
    void Clipboard.setStringAsync(link.value);
    setCopied(link.kind === 'url' ? 'Link copied' : 'Phone number copied');
  }, []);

  /** Spread into text content or a caption's content: nothing when the text has no links. */
  const linkProps = useCallback(
    (text: string | null | undefined) => {
      if (!text) return {};
      const links = cachedLinks(text);
      return links.length > 0 ? { links, onPressLink, onLongPressLink } : {};
    },
    [onPressLink, onLongPressLink],
  );

  return { linkProps, copied, dismissCopied };
}
