import {
  DiscountClass,
  OrderDiscountSelectionStrategy,
  ProductDiscountSelectionStrategy,
} from '../generated/api';


/**
  * @typedef {import("../generated/api").CartInput} RunInput
  * @typedef {import("../generated/api").CartLinesDiscountsGenerateRunResult} CartLinesDiscountsGenerateRunResult
  */

/**
  * @param {RunInput} input
  * @returns {CartLinesDiscountsGenerateRunResult}
  */

export function cartLinesDiscountsGenerateRun(input) {
  const empty = { operations: [] };
  const config = input.discount?.metafield?.jsonValue;

  if (
    !config?.enabled ||
    !input.discount?.discountClasses?.includes("PRODUCT")
  ) {
    return empty;
  }

  const threshold = Math.round(
    Number(config.giftMinimum) * 100,
  );

  if (
    !Number.isSafeInteger(threshold) ||
    threshold <= 0 ||
    !config.giftVariantGid
  ) {
    return empty;
  }

  const lines = input.cart?.lines || [];

  // Exclude gift variants so they cannot unlock their own reward.
  // Count purchased products, including the selected gift variant.
  // Exclude only lines marked as promotional gifts.
  const qualifying = lines.filter(
    (line) =>
      line.gift?.value !== "1" &&
      line.merchandise?.__typename === "ProductVariant",
  );
  const qualifyingLines = lines.filter(
  (line) =>
    line.merchandise?.__typename === "ProductVariant" &&
    line.gift?.value !== "1",
);

  if (
    qualifyingLines.some(
      (line) =>
        line.cost.subtotalAmount.currencyCode !==
        config.currency,
    )
  ) {
    return empty;
  }

  const subtotal = qualifyingLines.reduce(
    (sum, line) =>
      sum +
      Math.round(
        Number(line.cost.subtotalAmount.amount) * 100,
      ),
    0,
  );

  if (
    !Number.isSafeInteger(subtotal) ||
    subtotal < threshold
  ) {
    return empty;
  }

  const gift = lines.find(
    (line) =>
      line.merchandise?.__typename === "ProductVariant" &&
      line.merchandise.id === config.giftVariantGid &&
      line.gift?.value === "1" &&
      line.quantity > 0 &&
      !line.sellingPlanAllocation &&
      line.cost.subtotalAmount.currencyCode ===
        config.currency,
  );

  if (!gift) return empty;

  return {
    operations: [
      {
        productDiscountsAdd: {
          candidates: [
            {
              message: "Your free gift",
              targets: [
                {
                  cartLine: {
                    id: gift.id,
                    quantity: 1,
                  },
                },
              ],
              value: {
                percentage: {
                  value: 100,
                },
              },
            },
          ],
          selectionStrategy: "FIRST",
        },
      },
    ],
  };
}