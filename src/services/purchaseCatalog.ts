/**
 * Google Play one-time products (all consumables). The ids must match the
 * products created in Play Console and ServerProjextX's `utils/iapCatalog.js`,
 * which is what actually decides how much each one credits. Prices are not
 * here: they come from Play (`purchaseService.prepareStore`).
 */
export const PURCHASE_PRODUCTS = [
  { productId: 'diamond_1', kind: 'diamond', amount: 1 },
  { productId: 'diamonds_5', kind: 'diamond', amount: 5 },
  { productId: 'diamonds_10', kind: 'diamond', amount: 10 },
  { productId: 'coins_50', kind: 'coin', amount: 50 },
  { productId: 'coins_100', kind: 'coin', amount: 100 },
  { productId: 'coins_500', kind: 'coin', amount: 500 },
] as const;

export type PurchaseProduct = (typeof PURCHASE_PRODUCTS)[number];
export type PurchaseProductId = PurchaseProduct['productId'];

export const PURCHASE_PRODUCT_IDS: PurchaseProductId[] = PURCHASE_PRODUCTS.map((p) => p.productId);

export function getPurchaseProduct(productId: string): PurchaseProduct | null {
  return PURCHASE_PRODUCTS.find((p) => p.productId === productId) ?? null;
}

/** "5 diamonds", "1 diamond", "50 coins". */
export function describePurchaseProduct(product: PurchaseProduct): string {
  return `${product.amount} ${product.kind}${product.amount === 1 ? '' : 's'}`;
}
