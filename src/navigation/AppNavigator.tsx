import { useMemo } from 'react';
import { NavigationContainer, createNavigationContainerRef } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useTheme } from '@components/design-system';
import { useAppSelector } from '@store/hooks';
import { AuthNavigator } from './AuthNavigator';
import { TabNavigator } from './TabNavigator';
import { renderHeader } from './HeaderAdapter';
import { buildNavigationTheme } from './navigationTheme';
import { SplashScreen } from '@components/screens/auth/SplashScreen';
import { ChatDetailScreen } from '@components/screens/chat/ChatDetailScreen';
import { SelectContactScreen } from '@components/screens/chat/SelectContactScreen';
import { ContactProfileScreen } from '@components/screens/chat/ContactProfileScreen';
import { SelectGroupMembersScreen } from '@components/screens/chat/SelectGroupMembersScreen';
import { CreateGroupDetailsScreen } from '@components/screens/chat/CreateGroupDetailsScreen';
import { GroupInfoScreen } from '@components/screens/chat/GroupInfoScreen';
import { ProfileDetailScreen } from '@components/screens/chat/ProfileDetailScreen';
import { TaskDetailScreen } from '@components/screens/game/TaskDetailScreen';
import { FactoryScreen } from '@components/screens/game/FactoryScreen';
import { GiftTaskDetailScreen } from '@components/screens/game/GiftTaskDetailScreen';
import { ReferralsScreen } from '@components/screens/profile/ReferralsScreen';
import { BlockedContactsScreen } from '@components/screens/profile/BlockedContactsScreen';
import { SettingsScreen } from '@components/screens/profile/SettingsScreen';
import { TransactionHistoryScreen } from '@components/screens/profile/TransactionHistoryScreen';
import { EditProfilePictureScreen } from '@components/screens/profile/EditProfilePictureScreen';
import { MediaViewerScreen } from '@components/screens/chat/MediaViewerScreen';
import { MediaComposeScreen } from '@components/screens/chat/MediaComposeScreen';
import { MediaAlbumScreen } from '@components/screens/chat/MediaAlbumScreen';
import { MediaEditScreen } from '@components/screens/chat/MediaEditScreen';
import { VideoEditScreen } from '@components/screens/chat/VideoEditScreen';
import { ForwardMessageScreen } from '@components/screens/chat/ForwardMessageScreen';
import { StarredMessagesScreen } from '@components/screens/chat/StarredMessagesScreen';
import { MessageInfoScreen } from '@components/screens/chat/MessageInfoScreen';
import { ArchivedChatsScreen } from '@components/screens/chat/ArchivedChatsScreen';
import { ShareToChatScreen } from '@components/screens/chat/ShareToChatScreen';
import type { RootStackParamList } from './types';

/** Exposed so notifications/pushNotifications.ts can navigate from outside React (deep links). */
export const navigationRef = createNavigationContainerRef<RootStackParamList>();

const RootStack = createNativeStackNavigator<RootStackParamList>();

/**
 * The signed-in tree: the tab flow plus full-screen pushes over it
 * (ChatDetail/SelectContact/ContactProfile) as root-level siblings of `App`,
 * not nested inside Tab.Navigator's own stack — see RootStackParamList's
 * doc comment in ./types.ts for why (KeyboardAvoidingView measurement bug).
 */
function SignedInNavigator() {
  return (
    <RootStack.Navigator screenOptions={{ header: renderHeader }}>
      <RootStack.Screen name="App" component={TabNavigator} options={{ headerShown: false }} />
      <RootStack.Screen name="ChatDetail" component={ChatDetailScreen} />
      <RootStack.Screen name="SelectContact" component={SelectContactScreen} />
      <RootStack.Screen name="ContactProfile" component={ContactProfileScreen} />
      <RootStack.Screen name="SelectGroupMembers" component={SelectGroupMembersScreen} />
      <RootStack.Screen name="CreateGroupDetails" component={CreateGroupDetailsScreen} />
      <RootStack.Screen name="GroupInfo" component={GroupInfoScreen} />
      <RootStack.Screen name="ProfileDetail" component={ProfileDetailScreen} />
      <RootStack.Screen name="TaskDetail" component={TaskDetailScreen} />
      <RootStack.Screen name="GiftTaskDetail" component={GiftTaskDetailScreen} />
      <RootStack.Screen name="Factory" component={FactoryScreen} />
      <RootStack.Screen name="Referrals" component={ReferralsScreen} />
      <RootStack.Screen name="Settings" component={SettingsScreen} />
      <RootStack.Screen name="BlockedContacts" component={BlockedContactsScreen} />
      <RootStack.Screen name="TransactionHistory" component={TransactionHistoryScreen} />
      <RootStack.Screen name="EditProfilePicture" component={EditProfilePictureScreen} />
      <RootStack.Screen
        name="MediaViewer"
        component={MediaViewerScreen}
        options={{ presentation: 'fullScreenModal', headerShown: false, animation: 'fade' }}
      />
      <RootStack.Screen
        name="MediaCompose"
        component={MediaComposeScreen}
        options={{ presentation: 'fullScreenModal', headerShown: false, animation: 'slide_from_bottom' }}
      />
      <RootStack.Screen name="MediaAlbum" component={MediaAlbumScreen} />
      <RootStack.Screen
        name="MediaEdit"
        component={MediaEditScreen}
        options={{ presentation: 'fullScreenModal', headerShown: false, animation: 'fade' }}
      />
      <RootStack.Screen
        name="VideoEdit"
        component={VideoEditScreen}
        options={{ presentation: 'fullScreenModal', headerShown: false, animation: 'fade' }}
      />
      <RootStack.Screen name="ForwardMessage" component={ForwardMessageScreen} />
      <RootStack.Screen name="StarredMessages" component={StarredMessagesScreen} />
      <RootStack.Screen name="MessageInfo" component={MessageInfoScreen} />
      <RootStack.Screen name="ArchivedChats" component={ArchivedChatsScreen} />
      <RootStack.Screen name="ShareToChat" component={ShareToChatScreen} />
    </RootStack.Navigator>
  );
}

/** Root switch: Splash (restoring session) vs AuthNavigator vs the signed-in tree, driven by authSlice's status. */
export function AppNavigator() {
  const status = useAppSelector((state) => state.auth.status);
  const { colors, themeName } = useTheme();
  const navigationTheme = useMemo(
    () => buildNavigationTheme(colors, themeName),
    [colors, themeName],
  );

  return (
    <NavigationContainer ref={navigationRef} theme={navigationTheme}>
      {status === 'initializing' ? (
        <SplashScreen />
      ) : status === 'signedIn' ? (
        <SignedInNavigator />
      ) : (
        <AuthNavigator />
      )}
    </NavigationContainer>
  );
}
