import { createSlice, type PayloadAction } from '@reduxjs/toolkit';

/**
 * Google Play store state for the Profile tab's "Buy Jewels" buttons
 * (purchaseService.ts). Not persisted: prices are re-read from Play on the
 * first Profile open of each launch, and an in-flight purchase never
 * survives a relaunch.
 *
 * - `status`: `unavailable` on iOS, without Google Play, or when Play
 *   returned none of our products.
 * - `prices`: Play's localized price per product id, e.g. "₹99.00".
 * - `buyingProductId`: the product whose Play sheet / server check is in
 *   progress; every buy button is disabled meanwhile.
 */
export type PurchaseStoreStatus = 'idle' | 'loading' | 'ready' | 'unavailable';

interface PurchasesState {
  status: PurchaseStoreStatus;
  prices: Record<string, string>;
  buyingProductId: string | null;
}

const initialState: PurchasesState = { status: 'idle', prices: {}, buyingProductId: null };

const purchasesSlice = createSlice({
  name: 'purchases',
  initialState,
  reducers: {
    purchaseStoreLoading(state) {
      state.status = 'loading';
    },
    purchaseStoreReady(state, action: PayloadAction<Record<string, string>>) {
      state.status = 'ready';
      state.prices = action.payload;
    },
    purchaseStoreUnavailable(state) {
      state.status = 'unavailable';
      state.prices = {};
    },
    purchaseStarted(state, action: PayloadAction<string>) {
      state.buyingProductId = action.payload;
    },
    purchaseFinished(state) {
      state.buyingProductId = null;
    },
  },
});

export const {
  purchaseStoreLoading,
  purchaseStoreReady,
  purchaseStoreUnavailable,
  purchaseStarted,
  purchaseFinished,
} = purchasesSlice.actions;
export default purchasesSlice.reducer;
