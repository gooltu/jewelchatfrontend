import type {
  NativeStackScreenProps,
  NativeStackNavigationOptions,
} from '@react-navigation/native-stack';
import type {
  BottomTabScreenProps,
  BottomTabNavigationOptions,
} from '@react-navigation/bottom-tabs';
import type { CompositeScreenProps, NavigatorScreenParams } from '@react-navigation/native';
import type { HeaderProps } from '@components/design-system';
import type { ChatMessage } from '@app-types/chat';
import type { SharedMediaItem } from '@services/incomingShareService';
import type { PickedMedia } from '@media/mediaUploadService';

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
    /**
     * Set by MediaViewerScreen's Reply: the local `_ID` to reply to.
     * `replyRequestedAt` makes each request a new value.
     */
    replyToMessageId?: number;
    replyRequestedAt?: number;
  };
  SelectContact: undefined;
  ContactProfile: { name: string | null; phone: number | null };
  /**
   * `mode: 'create'` (default) proceeds to CreateGroupDetails once the user
   * taps Next. `mode: 'add'` (GroupInfoScreen's "Add members") instead
   * invites each selected contact into `existingGroupJid` directly and pops
   * back — no name step, the group already has one.
   */
  SelectGroupMembers: { mode?: 'create' } | { mode: 'add'; existingGroupJid: string };
  CreateGroupDetails: { members: { jid: string; name: string }[] };
  GroupInfo: { chatRoomJid: string; title: string };
  ProfileDetail: { chatRoomJid: string; title: string };
  TaskDetail: { taskId: string };
  /** `giftTaskId` is the GiftTask's `id` — looked up in the already-fetched giftTasks list, like TaskDetail's taskId. */
  GiftTaskDetail: { giftTaskId: string };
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
    | { kind: 'avatar'; jid: string; title: string }
    /**
     * Chat photos/videos as messages (local `_ID`s), swipeable left/right,
     * opened at `index`: one message, or an album's items. Adds the sender and
     * time, caption, and Edit at the top.
     */
    | {
        kind: 'messages';
        chatRoomJid: string;
        isGroup: boolean;
        chatTitle: string;
        messageIds: number[];
        index: number;
      };
  /** An album's photos/videos one under another; tapping one opens MediaViewer. */
  MediaAlbum: {
    chatRoomJid: string;
    isGroup: boolean;
    chatTitle: string;
    messageIds: number[];
  };
  /** Crop, rotate and flip a photo. Done saves it to the gallery and opens
   * the send preview for the same chat with it (MediaCompose). */
  MediaEdit: {
    /** Local file of the photo to edit (left untouched). */
    sourceUri: string;
    chatRoomJid: string;
    isGroup: boolean;
    chatTitle: string;
    /** Opened from the send preview for its item at this index: Done hands
     * the edited copy back to it instead of opening a new one. */
    composeIndex?: number;
  };
  /** Trim, cut and join videos (modules/video-editor). Done saves the result
   * to the gallery and opens the send preview for the same chat with it. */
  VideoEdit: {
    /** Local file of the video to edit (left untouched). */
    sourceUri: string;
    /** Its length, when known; otherwise read from the file. */
    durationMs?: number | null;
    chatRoomJid: string;
    isGroup: boolean;
    chatTitle: string;
    composeIndex?: number;
  };
  /** Send preview for photos/videos picked in a chat (caption, remove, add more). */
  MediaCompose: {
    chatRoomJid: string;
    isGroup: boolean;
    /** The chat's name, shown at the top. */
    title: string;
    assets: PickedMedia[];
    /** Set by MediaEdit/VideoEdit when they hand back an edited item:
     * it replaces the item at `editedIndex`. `editedAt` marks each hand-back. */
    editedIndex?: number;
    editedAsset?: PickedMedia;
    editedAt?: number;
    /** Whether the editor also saved that copy to the gallery (shown as a
     * toast). An editor opened from a message sets these on a new preview too. */
    editedSavedToGallery?: boolean;
  };
  /** One message (long-press → Forward) or a multi-select; forwarded in
   * chat order whatever order they're listed in. */
  ForwardMessage: { messages: ChatMessage[] };
  StarredMessages: undefined;
  /** One of our own messages (selection bar's Info): the bubble, then when it
   * was sent, delivered and read; per member in a group. */
  MessageInfo: { messageId: number; chatRoomJid: string; isGroup: boolean; chatTitle: string };
  ArchivedChats: undefined;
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
