import { useEffect, useRef } from 'react';
import { Alert, Platform } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useIncomingShare } from 'expo-sharing';
import { MAX_SHARED_ITEMS, stageIncomingShare } from '@services/incomingShareService';
import type { RootStackParamList } from '@navigation/types';

/**
 * Opens ShareToChat when another app shares photos/videos into JewelChat.
 * Mounted from TabNavigator, so it only runs while signed in: a share that
 * arrives on the sign-in screens waits in expo-sharing until sign-in
 * finishes. useIncomingShare re-reads the share on every return to the
 * foreground, which covers a share into an already-running app.
 *
 * Android only. On iOS, expo-sharing's native calls throw
 * (FailedToResolveAppGroupIdException) unless the share extension and its
 * App Group are configured, which app.config.ts doesn't do yet, so there
 * the hook is a no-op. Platform.OS never changes at runtime, so hook order
 * stays stable.
 */
export const useIncomingShareRouting: () => void =
  Platform.OS === 'android' ? useAndroidIncomingShareRouting : () => {};

function useAndroidIncomingShareRouting(): void {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { sharedPayloads, resolvedSharedPayloads, isResolving, error, clearSharedPayloads } = useIncomingShare();
  const handlingRef = useRef(false);

  useEffect(() => {
    if (handlingRef.current || isResolving || sharedPayloads.length === 0) return;

    if (error) {
      if (__DEV__) console.log('[useIncomingShareRouting] resolve failed:', error);
      clearSharedPayloads();
      Alert.alert("Couldn't open that", 'Try sharing it again.');
      return;
    }
    if (resolvedSharedPayloads.length === 0) return;

    handlingRef.current = true;
    void (async () => {
      try {
        const staged = await stageIncomingShare(resolvedSharedPayloads);
        // Deletes expo-sharing's own copies, so only after staging ours.
        clearSharedPayloads();
        if (staged.items.length === 0) {
          Alert.alert("Can't share that", 'JewelChat can only receive photos and videos.');
          return;
        }
        if (staged.droppedCount > 0) {
          Alert.alert('Too many files', `Only the first ${MAX_SHARED_ITEMS} will be sent.`);
        }
        navigation.navigate('ShareToChat', { items: staged.items });
      } finally {
        handlingRef.current = false;
      }
    })();
  }, [sharedPayloads, resolvedSharedPayloads, isResolving, error, clearSharedPayloads, navigation]);
}
