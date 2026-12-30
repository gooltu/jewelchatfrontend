import { useAppSelector } from '@store/hooks';

/** The Game tab's gift catalog and selected tab/chip (store/slices/giftCatalogSlice.ts). */
export function useGiftCatalog() {
  return useAppSelector((state) => state.giftCatalog);
}

/** One gift by id, from the already-fetched catalog (GiftDetailScreen). */
export function useGift(giftId: number) {
  return useAppSelector((state) => state.giftCatalog.gifts?.find((g) => g.id === giftId) ?? null);
}
