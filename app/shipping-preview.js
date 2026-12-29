import { parseCustomCss } from "./shipping-design.js";

// The preview cart is synthetic. No real cart, checkout, API call or gift
// configuration is needed to see any milestone state in the editor.
export function previewCart(draft, stage, showGift, currency) {
  const toCents = (value) => {
    const amount = Math.round(Number(value) * 100);
    return Number.isSafeInteger(amount) && amount > 0 && amount <= 999999999 ? amount : 0;
  };
  const minimum = toCents(draft.minimum) || 10000;
  const requestedGift = toCents(draft.giftMinimum);
  const giftMinimum = requestedGift > minimum ? requestedGift : minimum * 2;
  const subtotal = stage === "empty" ? 0 :
    stage === "gift" && showGift ? giftMinimum :
    stage === "shipping" || stage === "gift" ? minimum :
    Math.floor(minimum * 0.6);
  const items = subtotal > 0 ? [{
    key: "preview-cart-item", variant_id: 2, quantity: 1,
    original_line_price: subtotal, final_line_price: subtotal,
  }] : [];
  if (stage === "gift" && showGift) {
    items.push({ key: "preview-gift", variant_id: 1, quantity: 1,
      original_line_price: 1000, final_line_price: 0, properties: { _free_shipping_gift: "1" } });
  }
  return { minimum, giftMinimum, subtotal, cart: { currency, total_price: subtotal, items } };
}

export function previewAccentInk(hex) {
  const color = /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#16a34a";
  const channels = color.slice(1).match(/../g).map((part) => {
    const channel = parseInt(part, 16) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722 > 0.179 ? "#000000" : "#ffffff";
}

export function previewStyles(draft) {
  if (!draft.customCssEnabled) return { rules: [], error: "" };
  try {
    return { rules: parseCustomCss(draft.customCss), error: "" };
  } catch (error) {
    return { rules: [], error: error.message };
  }
}
