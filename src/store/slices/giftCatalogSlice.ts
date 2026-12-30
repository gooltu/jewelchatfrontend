import { createSlice, type PayloadAction } from '@reduxjs/toolkit';
import type { AiModality, Gift, GiftTab } from '@app-types/gifts';

/**
 * The Game tab's gift catalog (`GET /gifts/catalog`, ~30 rows, no paging) and
 * which tab/chip is selected. Not persisted: stock, wins and the AI models'
 * availability change on the server, so it's re-fetched on every Game tab
 * focus (gameService.refreshGiftCatalog).
 */
interface GiftCatalogSliceState {
  gifts: Gift[] | null;
  status: 'idle' | 'loading' | 'ready' | 'failed';
  selectedTab: GiftTab;
  selectedModality: AiModality;
}

const initialState: GiftCatalogSliceState = {
  gifts: null,
  status: 'idle',
  selectedTab: 'ai',
  selectedModality: 'text',
};

const giftCatalogSlice = createSlice({
  name: 'giftCatalog',
  initialState,
  reducers: {
    giftCatalogLoading(state) {
      state.status = 'loading';
    },
    /** Keeps the last good list on a failure, so a flaky refresh doesn't blank the tab. */
    giftCatalogFailed(state) {
      state.status = 'failed';
    },
    giftCatalogReceived(state, action: PayloadAction<Gift[]>) {
      state.gifts = action.payload;
      state.status = 'ready';
    },
    giftTabSelected(state, action: PayloadAction<GiftTab>) {
      state.selectedTab = action.payload;
    },
    giftModalitySelected(state, action: PayloadAction<AiModality>) {
      state.selectedModality = action.payload;
    },
    /** After a win, before the catalog refresh lands: counts the win and a story card's new copy. */
    giftWon(
      state,
      action: PayloadAction<{ giftId: number; owned?: number; setOwnedCount?: number }>,
    ) {
      const { giftId, owned, setOwnedCount } = action.payload;
      const gift = state.gifts?.find((g) => g.id === giftId);
      if (!gift) return;
      gift.wins += 1;
      gift.winsThisWeek += 1;
      if (gift.kind === 'story_card') {
        if (owned !== undefined) gift.owned = owned;
        if (setOwnedCount !== undefined) {
          // Every card of the set shows the set's progress.
          for (const g of state.gifts ?? []) {
            if (g.kind === 'story_card' && g.reward.setId === gift.reward.setId)
              g.setOwnedCount = setOwnedCount;
          }
        }
      }
    },
  },
});

export const {
  giftCatalogLoading,
  giftCatalogFailed,
  giftCatalogReceived,
  giftTabSelected,
  giftModalitySelected,
  giftWon,
} = giftCatalogSlice.actions;
export default giftCatalogSlice.reducer;
