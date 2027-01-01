import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/**
 * WhatsApp-style "Media visibility": when on, a received photo or video is
 * copied into the phone's gallery the first time it is downloaded (which
 * only happens when the user opens it, see services/mediaVisibilityService.ts).
 * Persisted. On by default: Android 10+ saves without any permission, and iOS
 * asks for add-only access the first time.
 *
 * `saveReceivedMedia` replaced the old off-by-default `saveToGallery`. A
 * persisted state from before has no such key (redux-persist restores the
 * slice as it was saved), so read it through selectSaveReceivedMedia, which
 * treats a missing value as on.
 */
interface MediaVisibilitySliceState {
  saveReceivedMedia?: boolean;
}

const initialState: MediaVisibilitySliceState = { saveReceivedMedia: true };

const mediaVisibilitySlice = createSlice({
  name: 'mediaVisibility',
  initialState,
  reducers: {
    saveReceivedMediaSet(state, action: PayloadAction<boolean>) {
      state.saveReceivedMedia = action.payload;
    },
  },
});

export function selectSaveReceivedMedia(state: {
  mediaVisibility: MediaVisibilitySliceState;
}): boolean {
  return state.mediaVisibility.saveReceivedMedia !== false;
}

export const { saveReceivedMediaSet } = mediaVisibilitySlice.actions;
export default mediaVisibilitySlice.reducer;
