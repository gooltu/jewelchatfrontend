import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/**
 * WhatsApp-style "Media visibility": when on, a received photo or video is
 * copied into the phone's JewelChat album the first time it is downloaded
 * (which only happens when the user opens it, see
 * services/mediaVisibilityService.ts). Persisted. Off by default, so the
 * photo-library permission is only asked for when the user turns it on.
 */
interface MediaVisibilitySliceState {
  saveToGallery: boolean;
}

const initialState: MediaVisibilitySliceState = { saveToGallery: false };

const mediaVisibilitySlice = createSlice({
  name: 'mediaVisibility',
  initialState,
  reducers: {
    saveToGallerySet(state, action: PayloadAction<boolean>) {
      state.saveToGallery = action.payload;
    },
  },
});

export const { saveToGallerySet } = mediaVisibilitySlice.actions;
export default mediaVisibilitySlice.reducer;
