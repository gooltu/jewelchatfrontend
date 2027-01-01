import { StackActions, type NavigationProp } from '@react-navigation/native';
import type { PickedMedia } from '@media/mediaUploadService';
import type { RootStackParamList } from '@navigation/types';

/**
 * Returns an editor's result to the send preview it was opened from
 * (MediaEdit/VideoEdit with `composeIndex`): pops back to MediaCompose, which
 * swaps the item at that index for `asset` and says whether the editor also
 * saved it to the gallery. Goes back plainly if that preview is no longer on
 * the stack.
 */
export function handBackToCompose(
  navigation: NavigationProp<RootStackParamList>,
  composeIndex: number,
  asset: PickedMedia,
  savedToGallery: boolean,
): void {
  const compose = navigation.getState()?.routes.find((route) => route.name === 'MediaCompose');
  if (!compose) {
    navigation.goBack();
    return;
  }
  navigation.dispatch(
    StackActions.popTo(
      'MediaCompose',
      {
        ...(compose.params as RootStackParamList['MediaCompose']),
        editedIndex: composeIndex,
        editedAsset: asset,
        editedAt: Date.now(),
        editedSavedToGallery: savedToGallery,
      },
      { merge: true },
    ),
  );
}

/**
 * An editor opened from a message (not from the send preview): replaces the
 * editor with a new send preview for the same chat holding the edited copy,
 * for a caption. The hand-back params make it show the gallery toast.
 */
export function openComposeWithEdit(
  navigation: NavigationProp<RootStackParamList>,
  chat: { chatRoomJid: string; isGroup: boolean; chatTitle: string },
  asset: PickedMedia,
  savedToGallery: boolean,
): void {
  navigation.dispatch(
    StackActions.replace('MediaCompose', {
      chatRoomJid: chat.chatRoomJid,
      isGroup: chat.isGroup,
      title: chat.chatTitle,
      assets: [asset],
      editedIndex: 0,
      editedAsset: asset,
      editedAt: Date.now(),
      editedSavedToGallery: savedToGallery,
    }),
  );
}
