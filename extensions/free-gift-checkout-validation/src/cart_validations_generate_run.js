export function cartValidationsGenerateRun(input) {
  const empty = { operations: [] };

  // Let customers and the storefront script edit/remove cart items.
  if (input.buyerJourney?.step === "CART_INTERACTION") {
    return empty;
  }

  const lines = input.cart?.lines || [];

  const gifts = lines.filter(
    (line) => line.gift?.value === "1",
  );

  // Ordinary carts are unaffected.
  if (!gifts.length) return empty;

  const reject = (message) => ({
    operations: [
      {
        validationAdd: {
          errors: [
            {
              message,
              target: "$.cart",
            },
          ],
        },
      },
    ],
  });

  const config = input.shop?.giftConfig?.jsonValue;

  if (
    !config?.enabled ||
    !config.giftVariantGid ||
    !config.currency
  ) {
    return reject(
      "The gift offer is unavailable. Return to your cart and remove the gift to continue.",
    );
  }

  if (gifts.length !== 1 || gifts[0].quantity !== 1) {
    return reject(
      "Only one free gift is allowed. Return to your cart and update the gift quantity.",
    );
  }

  const gift = gifts[0];

  if (
    gift.merchandise?.__typename !== "ProductVariant" ||
    gift.merchandise.id !== config.giftVariantGid ||
    gift.sellingPlanAllocation
  ) {
    return reject(
      "This gift is no longer eligible. Return to your cart and remove it.",
    );
  }

  const amount = gift.cost?.totalAmount;

  if (
    !amount ||
    amount.currencyCode !== config.currency ||
    Number(amount.amount) !== 0
  ) {
    return reject(
      "Your gift is not free in this checkout. Return to your cart and remove it before continuing.",
    );
  }

  const threshold = Math.round(
    Number(config.giftMinimum) * 100,
  );

  const qualifying = lines.filter(
    (line) =>
      line.gift?.value !== "1" &&
      line.merchandise?.__typename === "ProductVariant" &&
      line.merchandise.id !== config.giftVariantGid,
  );

  let subtotal = 0;

  for (const line of qualifying) {
    const cost = line.cost?.subtotalAmount;

    const value = Math.round(
      Number(cost?.amount) * 100,
    );

    if (
      !cost ||
      cost.currencyCode !== config.currency ||
      !Number.isSafeInteger(value) ||
      value < 0
    ) {
      return reject(
        "Gift eligibility could not be verified. Return to your cart and remove the gift.",
      );
    }

    subtotal += value;
  }

  if (
    !Number.isSafeInteger(threshold) ||
    threshold <= 0 ||
    !Number.isSafeInteger(subtotal) ||
    subtotal < threshold
  ) {
    return reject(
      "Your order is below the free-gift minimum. Return to your cart and remove the gift or add more products.",
    );
  }

  return empty;
}