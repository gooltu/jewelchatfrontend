import { combineReducers, configureStore } from '@reduxjs/toolkit';
import {
  persistReducer,
  persistStore,
  FLUSH,
  REHYDRATE,
  PAUSE,
  PERSIST,
  PURGE,
  REGISTER,
} from 'redux-persist';
import AsyncStorage from '@react-native-async-storage/async-storage';
import devToolsEnhancer from 'redux-devtools-expo-dev-plugin';

import achievementsReducer from './slices/achievementsSlice';
import aiReducer from './slices/aiSlice';
import authReducer from './slices/authSlice';
import chatReducer from './slices/chatSlice';
import childrenReducer from './slices/childrenSlice';
import factoryReducer from './slices/factorySlice';
import gameReducer from './slices/gameSlice';
import giftCatalogReducer from './slices/giftCatalogSlice';
import inviteesReducer from './slices/inviteesSlice';
import jewelPoolReducer from './slices/jewelPoolSlice';
import loadingReducer from './slices/loadingSlice';
import mediaVisibilityReducer from './slices/mediaVisibilitySlice';
import purchasesReducer from './slices/purchasesSlice';
import reactionsReducer from './slices/reactionsSlice';
import rosterReducer from './slices/rosterSlice';
import consentReducer from './slices/consentSlice';
import taskElementsReducer from './slices/taskElementsSlice';
import tasksReducer from './slices/tasksSlice';
import themeReducer from './slices/themeSlice';
import userAchievementsReducer from './slices/userAchievementsSlice';
import userFactoryReducer from './slices/userFactorySlice';

// Jewel AI: only what the server last said about availability and models
// (see the note in persistConfig below). Re-read on every launch anyway.
const aiPersistConfig = {
  key: 'ai',
  storage: AsyncStorage,
  whitelist: ['availability', 'models'],
};

const rootReducer = combineReducers({
  achievements: achievementsReducer,
  ai: persistReducer(aiPersistConfig, aiReducer),
  auth: authReducer,
  chat: chatReducer,
  children: childrenReducer,
  factory: factoryReducer,
  game: gameReducer,
  giftCatalog: giftCatalogReducer,
  invitees: inviteesReducer,
  jewelPool: jewelPoolReducer,
  loading: loadingReducer,
  mediaVisibility: mediaVisibilityReducer,
  purchases: purchasesReducer,
  reactions: reactionsReducer,
  roster: rosterReducer,
  consent: consentReducer,
  taskElements: taskElementsReducer,
  tasks: tasksReducer,
  theme: themeReducer,
  userAchievements: userAchievementsReducer,
  userFactory: userFactoryReducer,
});

const persistConfig = {
  key: 'root',
  storage: AsyncStorage,
  // Only non-sensitive UI state is persisted. Deliberately excluded:
  //  - `chat`: activeConversationJid/typing/connectionStatus/drafts are all
  //    ephemeral session state (see chatSlice's own doc comment) — reviving
  //    a stale XMPP connection status or a days-old typing indicator on
  //    launch would be actively wrong, not just unnecessary.
  //  - `auth`: this slice never holds tokens (those live in
  //    expo-secure-store via authService), but session status itself is
  //    re-derived from a secure-store token check at startup, not
  //    rehydrated from AsyncStorage.
  //  - Message history and conversation lists are never in Redux at all —
  //    SQLite (src/database/) is their source of truth.
  //  - `game` (score/jewels) IS persisted, unlike chat/auth above — the last
  //    known value should render immediately on relaunch, ahead of the
  //    fresh fetch that runs on every login/foreground (authService.ts).
  //  - `tasks` is refetched on every login/foreground the same way `game`
  //    is, but isn't persisted — no relaunch-freshness requirement given
  //    for it (unlike `game`), so it defaults to the same ephemeral
  //    treatment as `chat`.
  //  - `taskElements` is a per-task_id in-session cache (see
  //    useTaskElements.ts) — "don't refetch on re-entering the same task"
  //    only needs to survive navigation within a session, which plain
  //    (non-persisted) Redux state already does.
  //  - `giftCatalog` (the Game tab's /gifts/catalog + selected tab/chip)
  //    is NOT persisted — stock, wins and AI availability change on the
  //    server, so GameScreen refetches it on every focus anyway; same
  //    ephemeral treatment as `tasks`/`taskElements`.
  //  - `factory` (the /getFactories catalog: definitions + material costs)
  //    IS persisted, like `game` — it's static reference data, not per-user
  //    state, so authService.refreshFactories fetches it once ever (skipped
  //    whenever it's already populated) rather than refetching on every
  //    login/foreground.
  //  - `userFactory` (the /getUserFactory per-user is_on/start_time rows)
  //    is the per-user counterpart to `factory` and gets the same ephemeral
  //    treatment as `tasks` — refetched every login/foreground, not
  //    persisted.
  //  - `jewelPool` (the local draw-down queue of server-issued jewels fed by
  //    GET /getJewels — see jewelPoolService.ts) IS persisted, unlike most
  //    ephemeral/reactive slices here: unredeemed inventory shouldn't be
  //    wasted on relaunch, and `lastFetchedAt` must survive a kill for its
  //    15-minute minimum gap between /getJewels calls to actually hold as a
  //    rate limit rather than just a same-session guard.
  //  - `purchases` (Google Play prices + the in-flight purchase, see
  //    purchaseService.ts) is NOT persisted: prices are re-read from Play on
  //    the first Profile open of each launch, and a purchase in flight never
  //    survives a relaunch (an unfinished one is recovered from Play itself).
  //  - `loading` (FloatingLoadingPanel's activeCount/message — see
  //    loadingService.ts) is transient by definition: persisting a stuck
  //    "loading" state across an app relaunch would show a permanent
  //    spinner for a request that already finished or was killed with the
  //    app.
  //  - `achievements` (the /getAchievements catalog: definitions + diamond
  //    rewards) IS persisted, like `factory` — static reference data,
  //    fetched once ever (see authService.refreshAchievements).
  //  - `userAchievements` (the /getUsersAchievement per-achievement level
  //    rows) is NOT persisted — refetched once per cold launch, but (per an
  //    explicit choice for this feature, unlike `userFactory`) skipped on
  //    every foreground within the same session if already present, see
  //    authService.refreshUserAchievements.
  //  - `invitees`/`children` are placeholders (empty arrays, no backend
  //    flow wired up yet — see childrenSlice.ts/inviteesSlice.ts) for
  //    achievements 1 and 3-17's current_value. Persisted so whatever gets
  //    populated into them later survives a relaunch, same as `game`.
  //  - `roster` holds a persisted boolean (backfillComplete) gating
  //    chatService.backfillRosterSubscriptions — must survive relaunch, or
  //    the one-time roster/presence-subscription backfill would re-run
  //    (harmlessly, but needlessly) on every cold launch forever — and the
  //    roster adds/removes the phonebook sync queued while offline
  //    (pendingChanges), so a removal isn't lost to an app kill.
  //  - `consent` records accepted in-app disclosures (the contacts
  //    prominent disclosure). It must survive relaunch so the user isn't
  //    asked again on every contact-picker visit.
  //  - `mediaVisibility` holds the user's "save received media to the
  //    gallery" choice, a setting that must survive relaunch.
  //  - `ai` is persisted only in part, through its own nested config
  //    (aiPersistConfig): `availability` and `models`, so the Chats tab's
  //    Jewel AI row and model names show at once on launch instead of after
  //    the first /ai/models. The wallet and the answer in flight are not:
  //    the wallet is re-read, and an answer never survives a relaunch.
  //  - `reactions` is the outbox of our own reaction changes not yet sent
  //    (the reactions themselves are in SQLite). Persisted like `roster`'s
  //    pendingChanges, so a reaction made offline isn't lost to an app kill.
  whitelist: [
    'theme',
    'game',
    'factory',
    'achievements',
    'invitees',
    'children',
    'roster',
    'jewelPool',
    'consent',
    'mediaVisibility',
    'reactions',
  ],
};

const persistedReducer = persistReducer(persistConfig, rootReducer);

export const store = configureStore({
  reducer: persistedReducer,
  middleware: (getDefaultMiddleware) =>
    getDefaultMiddleware({
      serializableCheck: {
        // redux-persist dispatches non-serializable actions during
        // rehydration/persistence; this is the standard exemption from
        // the redux-persist + RTK integration docs.
        ignoredActions: [FLUSH, REHYDRATE, PAUSE, PERSIST, PURGE, REGISTER],
      },
      // Dev-only mutation-detection middleware (deep-clones + diffs the
      // whole state tree around every dispatch) — disabled entirely in
      // production, so this only affects local dev console noise. Default
      // warnAfter (32ms) is tuned for small web app states; this app's
      // combined state (chat/game/tasks/factory/userFactory/etc.) routinely
      // exceeds that on-device, per RTK's own docs' recommended remedy for
      // this exact warning: raise the threshold rather than disable the
      // check and lose real accidental-mutation detection.
      immutableCheck: { warnAfter: 128 },
    }),
  // Expo's own DevTools plugin (works in Expo Go, no dev-client needed) —
  // opened via `Shift+M` in the `npx expo start` terminal. Dev-only: the
  // built-in browser-extension devTools stay off entirely in production.
  devTools: false,
  enhancers: __DEV__
    ? (getDefaultEnhancers) => getDefaultEnhancers().concat(devToolsEnhancer())
    : undefined,
});

export const persistor = persistStore(store);

export type RootState = ReturnType<typeof rootReducer>;
export type AppDispatch = typeof store.dispatch;
