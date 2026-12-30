import type { NativeStackScreenProps, NativeStackNavigationOptions } from '@react-navigation/native-stack';
import type { BottomTabScreenProps, BottomTabNavigationOptions } from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps, NavigatorScreenParams } from '@react-navigation/native';
import type { HeaderProps } from '@components/design-system';
import type { ChatMessage } from '@app-types/chat';
import type { SharedMediaItem } from '@services/incomingShareService';

export type AuthStackParamList = {
  Splash: undefined;
  Onboarding: undefined;
  PhoneEntry: undefined;
  Otp: { userId: number; phone: string; active: boolean; domain: string; name: string };
  ProfileName: { userId: number };
  ReferralCode: { userId: number; name: string };
};

export type ChatStackParamList = {
  ChatList: undefined;
};

export type TabParamList = {
  ChatsTab: NavigatorScreenParams<ChatStackParamList>;
  GameTab: undefined;
  ProfileTab: undefined;
};

/**
 * ChatDetail/SelectContact/ContactProfile are root-stack screens (siblings
 * of `App`, pushed over the whole tab flow) rather than nested inside
 * ChatStack — nesting them one level deeper under Tab.Navigator's own
 * native-screens container broke KeyboardAvoidingView's on-screen
 * measurement for ChatInputBar on Android. Matches NocturnalFlowRN's
 * RootNavigator, where `Conversation`/`SelectContacts` are root-level pushes
 * alongside `Tabs`, not nested inside the tab flow.
 */
export type RootStackParamList = {
  Auth: NavigatorScreenParams<AuthStackParamList>;
  App: NavigatorScreenParams<TabParamList>;
  ChatDetail: {
    chatRoomJid: string;
    title: string;
    isGroup: boolean;
    /**
     * Set by ForwardMessageScreen when it returns here after forwarding:
     * how many chats the messages went to. `forwardedAt` makes each forward
     * a new value, so forwarding to the same count twice shows the toast again.
     */
    forwardedCount?: number;
    forwardedAt?: number;
    /** Unread messages when opened from the chat list: a busy group offers a Jewel AI catch-up. */
    unreadCount?: number;
  };
  SelectContact: undefined;
  ContactProfile: { name: string | null; phone: number | null };
  /**
   * `mode: 'create'` (default) proceeds to CreateGroupDetails once the user
   * taps Next. `mode: 'add'` (GroupInfoScreen's "Add members") instead
   * invites each selected contact into `existingGroupJid` directly and pops
   * back — no name step, the group already has one.
   */
  SelectGroupMembers:
    | { mode?: 'create' }
    | { mode: 'add'; existingGroupJid: string };
  CreateGroupDetails: { members: { jid: string; name: string }[] };
  GroupInfo: { chatRoomJid: string; title: string };
  ProfileDetail: { chatRoomJid: string; title: string };
  TaskDetail: { taskId: string };
  /** `giftId` is the Gift's `id` — looked up in the already-fetched gift catalog, like TaskDetail's taskId. */
  GiftDetail: { giftId: string };
  Factory: undefined;
  Referrals: undefined;
  Settings: undefined;
  BlockedContacts: undefined;
  TransactionHistory: undefined;
  EditProfilePicture: undefined;
  /**
   * `key`/`thumbnailKey` are this app's own S3 keys (or a still-local
   * file:// placeholder for an own message still uploading), not a
   * resolved URI — durable/serializable as a route param; the viewer
   * resolves it itself via useViewedMediaUri; opening it is what downloads
   * a received photo/video.
   *
   * `avatar` shows a user's profile picture full size (tap on a chat-list
   * row's avatar): `jid` is resolved through useAvatarSource's cache, never
   * the media download path, so it is never saved to the gallery.
   */
  MediaViewer:
    | { kind: 'image'; key: string }
    | { kind: 'video'; key: string; thumbnailKey: string | null }
    | { kind: 'avatar'; jid: string; title: string };
  /** One message (long-press → Forward) or a multi-select; forwarded in
   * chat order whatever order they're listed in. Or `texts`: questions and
   * answers selected in a Jewel AI chat, which have no chat message behind
   * them, in the order listed; `aiModel` marks an answer, `aiDocument` a
   * Jewel AI document (AiDocument JSON) sent as a card. */
  ForwardMessage:
    | { messages: ChatMessage[] }
    | { texts: { text: string; aiModel: string | null; aiDocument?: string | null }[] };
  StarredMessages: undefined;
  ArchivedChats: undefined;
  /** Jewel AI's own chat list (device-only threads). */
  AiThreads: undefined;
  /** A Jewel AI thread; no `threadId` = a new chat, created by its first question. */
  AiChat: {
    threadId?: number;
    /** Set by ForwardMessageScreen on its way back, as for ChatDetail. */
    forwardedCount?: number;
    forwardedAt?: number;
  };
  /** Jewel AI answers per model, spend order and history. */
  AiWallet: undefined;
  /** A Jewel AI document's page (AiDocument as JSON), from an AI chat or a chat it was sent to. */
  AiDocument: { document: string };
  /** Photos/videos shared into JewelChat from another app, already copied to our cache (useIncomingShareRouting). */
  ShareToChat: { items: SharedMediaItem[] };
};

export type AuthScreenProps<T extends keyof AuthStackParamList> = NativeStackScreenProps<
  AuthStackParamList,
  T
>;
/** Composite so ChatList (nested under Tabs > ChatStack) can still type-check navigating up to root-level screens like SelectContact/ChatDetail. */
export type ChatScreenProps<T extends keyof ChatStackParamList> = CompositeScreenProps<
  NativeStackScreenProps<ChatStackParamList, T>,
  NativeStackScreenProps<RootStackParamList>
>;
export type RootScreenProps<T extends keyof RootStackParamList> = NativeStackScreenProps<
  RootStackParamList,
  T
>;
export type TabScreenProps<T extends keyof TabParamList> = BottomTabScreenProps<TabParamList, T>;
/** Composite so GameTab (a bare Tab.Screen, no nested stack) can still type-check navigating up to root-level screens like TaskDetail. */
export type GameScreenProps = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'GameTab'>,
  NativeStackScreenProps<RootStackParamList>
>;
/** Composite so ProfileTab (a bare Tab.Screen, no nested stack) can still type-check navigating up to root-level screens like Factory. */
export type ProfileScreenProps = CompositeScreenProps<
  BottomTabScreenProps<TabParamList, 'ProfileTab'>,
  NativeStackScreenProps<RootStackParamList>
>;

declare global {
  namespace ReactNavigation {
    // Empty on purpose: this is React Navigation's documented TypeScript
    // pattern (declaration-merge RootParamList via `extends`) for global
    // route typing — not a real empty-interface mistake.
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    interface RootParamList extends RootStackParamList {}
  }
}

/** Everything `Header` needs beyond `title`/`onBack` (which the navigator itself
 * derives from `options.title` and the back-stack). Set via `navigation.setOptions`. */
export type HeaderExtraProps = Partial<Omit<HeaderProps, 'title' | 'onBack'>>;

/** `NativeStackNavigationOptions`/`BottomTabNavigationOptions` are `type` aliases in
 * @react-navigation 7.x, not `interface`s, so they can't be declaration-merged —
 * these intersections are the options shape actually passed to `Stack.Screen`/
 * `Tab.Screen`/`navigation.setOptions` throughout `src/`. Matches NocturnalFlowRN's
 * navigation/types.ts. */
export type AppStackOptions = NativeStackNavigationOptions & { headerProps?: HeaderExtraProps };
export type AppTabOptions = BottomTabNavigationOptions & { headerProps?: HeaderExtraProps };
