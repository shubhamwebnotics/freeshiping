export const CUSTOM_CSS_LIMIT = 4000;

export const BAR_STYLES = [
  { value: "icons", label: "Icon milestones", description: "Cart, truck and gift icons with compact milestone markers." },
  { value: "bold", label: "Bold milestones", description: "Thick progress rail with large check/dot markers or custom images." },
];

export function isBarStyle(value) {
  return BAR_STYLES.some((style) => style.value === value);
}

export const ICON_SETTINGS = [
  { label: "Main widget icon", type: "shipping", urlKey: "iconUrl", colorKey: "iconColor" },
  { label: "Cart icon", type: "start", urlKey: "cartIconUrl", colorKey: "cartIconColor" },
  { label: "Shipping icon", type: "shipping", urlKey: "shippingIconUrl", colorKey: "shippingIconColor" },
  { label: "Gift icon", type: "gift", urlKey: "giftIconUrl", colorKey: "giftIconColor" },
];

export const ICON_DEFAULTS = Object.fromEntries(ICON_SETTINGS.flatMap(({ urlKey, colorKey }) => [[urlKey, ""], [colorKey, ""]]));

export function isIconUrl(value) {
  if (value === "") return true;
  if (typeof value !== "string" || value.length > 2048 || !/^https:\/\//i.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isIconColor(value) {
  return value === "" || (typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value));
}

const selectors = new Set([
  ".fs-card", ".fs-content", ".fs-message", ".fs-icon", ".fs-icon img",
  ".fs-track", ".fs-fill", ".fs-milestones", ".fs-milestones li",
  ".fs-dot", ".fs-gift-note",
]);

// Only appearance properties: no positioning, generated content, or external assets.
const properties = /^(?:background(?:-color)?|color|border(?:-(?:top|right|bottom|left|width|style|color|radius|top-left-radius|top-right-radius|bottom-left-radius|bottom-right-radius))?|box-shadow|font(?:-family|-size|-weight|-style)?|line-height|letter-spacing|text-(?:align|transform|decoration|shadow)|(?:padding|margin)(?:-(?:top|right|bottom|left|inline|block))?|gap|width|height|max-width|min-width|min-height|max-height)$/;
const allowedFunctions = /^(?:rgb|rgba|hsl|hsla|linear-gradient|radial-gradient|calc|min|max|clamp)$/i;

export function parseCustomCss(css) {
  if (typeof css !== "string" || css.length > CUSTOM_CSS_LIMIT) {
    throw new Error(`Custom CSS must be within ${CUSTOM_CSS_LIMIT} characters.`);
  }
  let remaining = css.replace(/\/\*[\s\S]*?\*\//g, "").trim();
  const rules = [];
  while (remaining) {
    const match = /^([^{}]+)\{([^{}]*)\}/.exec(remaining);
    if (!match) throw new Error("Use complete CSS rules, such as .fs-card { border-radius: 8px; }.");
    const targets = match[1].split(",").map((selector) => selector.trim());
    for (const selector of targets) {
      if (!selectors.has(selector)) {
        throw new Error(`Unsupported selector: ${selector}. Use the shipping widget classes listed below.`);
      }
    }
    const declarations = match[2].split(";").filter((part) => part.trim()).map((part) => {
      const colon = part.indexOf(":");
      const property = part.slice(0, colon).trim().toLowerCase();
      const value = part.slice(colon + 1).trim();
      if (colon < 1 || !properties.test(property) || !value ||
          !/^[\w\s#.,%()+\-'"/]+$/.test(value) ||
          [...value.matchAll(/([\w-]+)\s*\(/g)].some(([, name]) => !allowedFunctions.test(name))) {
        throw new Error(`Unsupported CSS declaration: ${part.trim()}. Use appearance properties without URLs or !important.`);
      }
      if (targets.includes(".fs-fill") && /^(?:min-|max-)?width$/.test(property)) {
        throw new Error("The progress fill width is calculated automatically. Style .fs-track instead.");
      }
      if (typeof CSS !== "undefined" && !CSS.supports(property, value)) {
        throw new Error(`Invalid value for ${property}: ${value}.`);
      }
      return [property, value];
    });
    for (const selector of targets) {
      rules.push({ selector, declarations });
    }
    remaining = remaining.slice(match[0].length).trim();
  }
  return rules;
}

export function sameSettings(a, b) {
  return Object.keys(a).length === Object.keys(b).length &&
    Object.keys(a).every((key) => Object.is(a[key], b[key]));
}

export function createHistory(settings) {
  return { past: [], present: settings, future: [] };
}

export function updateHistory(history, patch) {
  const present = { ...history.present, ...patch };
  if (sameSettings(present, history.present)) return history;
  return { past: [...history.past, history.present].slice(-100), present, future: [] };
}

export function undoHistory(history) {
  if (!history.past.length) return history;
  return {
    past: history.past.slice(0, -1),
    present: history.past[history.past.length - 1],
    future: [history.present, ...history.future],
  };
}

export function redoHistory(history) {
  if (!history.future.length) return history;
  return {
    past: [...history.past, history.present],
    present: history.future[0],
    future: history.future.slice(1),
  };
}
