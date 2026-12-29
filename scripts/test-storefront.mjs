import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import test from "node:test";
import {
  parseCustomCss, createHistory, updateHistory, undoHistory, redoHistory, sameSettings,
} from "../app/shipping-design.js";

const source = fs.readFileSync("extensions/free-shipping-widget/assets/free-shipping.js", "utf8");
function createWidget(overrides = {}) {
  let Widget;
  vm.runInNewContext(source, {
    HTMLElement: class {},
    customElements: { get: () => undefined, define: (name, target) => { Widget = target; } },
    setTimeout, clearTimeout, URL, queueMicrotask,
    console: { warn() {} },
    ...overrides,
  });
  return new Widget();
}

test("custom CSS compiles supported widget selectors and appearance properties", () => {
  assert.deepEqual(parseCustomCss("/* example */ .fs-card,.fs-message { color: #123456; } .fs-track { height: 12px; }"), [
    { selector: ".fs-card", declarations: [["color", "#123456"]] },
    { selector: ".fs-message", declarations: [["color", "#123456"]] },
    { selector: ".fs-track", declarations: [["height", "12px"]] },
  ]);
  assert.deepEqual(parseCustomCss(""), []);
  assert.equal(parseCustomCss(".fs-fill { background: linear-gradient(90deg, #fff, #000); }").length, 1);
});

test("custom CSS rejects global rules, remote resources and progress width overrides", () => {
  for (const css of [
    "body { color: red; }", ".fs-card, body { color: red; }",
    "@import 'external.css';", ".fs-card { background: url(example); }",
    ".fs-card { background: image-set('example' 1x); }",
    ".fs-card { position: fixed; }", ".fs-card { color: red !important; }",
    ".fs-fill { width: 100%; }", ".fs-card { padding: 12px", " ".repeat(4001),
  ]) assert.throws(() => parseCustomCss(css), undefined, css.slice(0, 80));
});

test("custom styles stay within the widget and can be disabled", () => {
  const widget = createWidget();
  const styles = [];
  const selectors = [];
  widget.querySelectorAll = (selector) => {
    selectors.push(selector);
    return [{ style: { setProperty: (...args) => styles.push(args) } }];
  };
  const rules = parseCustomCss(".fs-card { border-radius: 8px; } .fs-track { height: 12px; }");
  widget.config = { customCssEnabled: false, customStyleRules: rules };
  widget.applyCustomStyles();
  assert.equal(styles.length, 0);
  widget.config.customCssEnabled = true;
  widget.config.customStyleRules.push({ selector: "body", declarations: [["color", "red"]] });
  widget.applyCustomStyles();
  assert.deepEqual(selectors, [".fs-card", ".fs-track"]);
  assert.deepEqual(styles, [["border-radius", "8px"], ["height", "12px"]]);
});

test("the cart drawer mirror receives the styled widget card", () => {
  const body = {};
  const drawer = { prepend: (node) => { node.parentElement = drawer; } };
  const mirror = { setAttribute() {}, dataset: {}, style: {},
    replaceChildren(card) { this.card = card; } };
  const widget = createWidget({ document: {
    body, querySelector: () => drawer, createElement: () => mirror,
  } });
  const applied = {};
  const card = {
    style: { setProperty: (name, value) => { applied[name] = value; } },
    get outerHTML() { return JSON.stringify(applied); },
    cloneNode: () => ({ style: { ...applied } }),
  };
  Object.assign(widget, {
    started: true, isConnected: true, hasValidCart: true,
    location: "cart-drawer", dataset: { layoutWidth: "container" }, style: {},
    wrapper: { parentElement: body, contains: () => false },
    observer: { disconnect() {}, observe() {} }, card,
    querySelectorAll: () => [card],
    config: { customCssEnabled: true, customStyleRules: parseCustomCss(".fs-card { padding: 12px; }") },
  });
  widget.applyCustomStyles();
  widget.place();
  assert.equal(mirror.card.style.padding, "12px");
  assert.equal(mirror.hidden, false);
});

test("settings undo and redo restore complete changes across tabs", () => {
  const original = { customCss: "", enabled: true, giftVariantGid: "", giftProductTitle: "" };
  let history = createHistory(original);
  history = updateHistory(history, { customCss: ".fs-card { color: red; }" });
  history = updateHistory(history, { giftVariantGid: "gid:1", giftProductTitle: "Gift" });
  const saved = history.present;
  history = undoHistory(history);
  assert.equal(history.present.giftVariantGid, "");
  assert.equal(history.present.giftProductTitle, "");
  assert.notEqual(history.present.customCss, "");
  history = undoHistory(history);
  assert.ok(sameSettings(history.present, original));
  assert.equal(undoHistory(history), history);
  history = redoHistory(redoHistory(history));
  assert.ok(sameSettings(history.present, saved));
  history = undoHistory(history);
  history = updateHistory(history, { enabled: false });
  assert.equal(history.future.length, 0);
  assert.equal(redoHistory(history), history);
  assert.equal(updateHistory(history, { enabled: false }), history);
});
const ordinary = { key: "paid", variant_id: 456, quantity: 1, original_line_price: 50000, final_line_price: 50000 };
const promotional = { key: "gift", variant_id: 123, quantity: 1, properties: { _free_shipping_gift: "1" }, original_line_price: 5000, final_line_price: 0 };
function scenario(items, { enabled = true, currency = "USD", paidGift = false } = {}) {
  const widget = createWidget();
  widget.giftEnabled = enabled;
  widget.giftMinimum = 50000;
  widget.config = { giftVariantId: "123" };
  widget.dataset = { currency: "USD" };
  const cart = { items: structuredClone(items), currency };
  const requests = [];
  widget.request = async (url, body) => {
    requests.push(url);
    if (url === "cart/add.js") cart.items.push({ ...promotional, final_line_price: paidGift ? 5000 : 0 });
    if (url === "cart/update.js") {
      cart.items = cart.items.flatMap(item => {
        const quantity = body.updates[item.key];
        return quantity === 0 ? [] : [{ ...item, quantity: quantity ?? item.quantity }];
      });
    }
    return cart;
  };
  return { widget, cart, requests };
}

test("adds one eligible gift and never adds it again", async () => {
  const { widget, cart, requests } = scenario([ordinary]);
  await widget.reconcileGift(cart);
  await widget.reconcileGift(cart);
  assert.equal(cart.items.filter(item => item.properties?._free_shipping_gift === "1").length, 1);
  assert.equal(requests.filter(url => url === "cart/add.js").length, 1);
});
test("removes gift when subtotal falls below threshold", async () => {
  const { widget, cart } = scenario([{ ...ordinary, original_line_price: 49999 }, promotional]);
  await widget.reconcileGift(cart);
  assert.deepEqual(cart.items.map(item => item.key), ["paid"]);
});
test("removes stale gift when offer is disabled", async () => {
  const { widget, cart } = scenario([ordinary, promotional], { enabled: false });
  await widget.reconcileGift(cart);
  assert.equal(cart.items.length, 1);
});
test("does not retain paid promotional items if discount fails", async () => {
  const { widget, cart } = scenario([ordinary], { paidGift: true });
  await widget.reconcileGift(cart);
  assert.equal(cart.items.length, 1);
  assert.ok(widget.giftNotice.includes("No paid gift"));
});
test("does not add gift in a different presentment currency", async () => {
  const { widget, cart, requests } = scenario([ordinary], { currency: "EUR" });
  await widget.reconcileGift(cart);
  assert.equal(requests.length, 0);
});
test("ordinary purchase of gift variant qualifies but marked gift does not", () => {
  const { widget, cart } = scenario([{ ...ordinary, variant_id: 123 }, promotional]);
  assert.equal(widget.qualifyingSubtotal(cart), 50000);
});

const syncedCart = { currency: "USD", total_price: 50000, item_count: 2, items: [ordinary, promotional] };

function syncScenario({ stale = false, missing = false, noSection = false } = {}) {
  const replaced = [];
  const note = { value: "preserve shopper note" };
  const replacementNote = { value: "" };
  const section = { id: "shopify-section-main-cart", isConnected: true, contains: () => false,
    replaceWith: (node) => replaced.push(["cart", node]) };
  const icon = { id: "cart-icon-bubble", isConnected: true, contains: () => false,
    replaceWith: (node) => replaced.push(["badge", node]) };
  const cartHtml = { id: section.id }, badgeHtml = { id: icon.id };
  let queryCount = 0;
  const widget = createWidget({
    document: { querySelector: () => queryCount++ ? replacementNote : note },
    DOMParser: class {
      parseFromString(markup) {
        return { getElementById: () => markup === "cart" ? cartHtml : null,
          querySelector: () => markup === "badge" ? badgeHtml : null };
      }
    },
  });
  widget.isCartPage = () => true;
  widget.cartRenderTargets = () => noSection ? [] : [
    { node: section, sectionId: "main-cart", selector: null, required: true },
    { node: icon, sectionId: "header", selector: "#cart-icon-bubble", required: true },
  ];
  widget.requestCartSections = async (ids) => {
    assert.equal([...ids].join(","), "main-cart,header");
    return { "main-cart": "cart", header: missing ? null : "badge" };
  };
  widget.request = async () => stale ? { ...syncedCart, item_count: 3 } : syncedCart;
  widget.place = () => {};
  return { widget, replaced, replacementNote };
}

test("refreshes cart section and badge together without a page reload", async () => {
  const { widget, replaced, replacementNote } = syncScenario();
  assert.equal(await widget.syncCartUI(syncedCart), "updated");
  assert.deepEqual(replaced.map(([name]) => name), ["cart", "badge"]);
  assert.equal(replacementNote.value, "preserve shopper note");
});

test("does not replace stale markup when the cart changes during rendering", async () => {
  const { widget, replaced } = syncScenario({ stale: true });
  assert.equal(await widget.syncCartUI(syncedCart), "retry");
  assert.equal(replaced.length, 0);
});

test("missing required section falls back without applying incomplete markup", async () => {
  const { widget, replaced } = syncScenario({ missing: true });
  assert.equal(await widget.syncCartUI(syncedCart), "reload");
  assert.equal(replaced.length, 0);
});

test("unknown cart theme uses the automatic reload fallback", async () => {
  const { widget } = syncScenario({ noSection: true });
  assert.equal(await widget.syncCartUI(syncedCart), "reload");
});

test("requests at most five sections per call while preserving the locale and preview query", async () => {
  const widget = createWidget({ location: { href: "https://test.example/fr/cart?preview_theme_id=123#top" } });
  const urls = [];
  widget.requestJson = async (url) => {
    urls.push(new URL(url, "https://test.example"));
    return {};
  };
  await widget.requestCartSections(["a", "b", "c", "d", "e", "f"]);
  assert.equal(urls.length, 2);
  assert.equal(urls[0].searchParams.get("sections"), "a,b,c,d,e");
  assert.equal(urls[1].searchParams.get("sections"), "f");
  assert.equal(urls[0].pathname, "/fr/cart");
  assert.equal(urls[0].searchParams.get("preview_theme_id"), "123");
  assert.equal(urls[0].hash, "");
});

test("discovers cart item and footer sections and a header badge without modifying unrelated sections", () => {
  const items = { id: "shopify-section-template__items" };
  const footer = { id: "shopify-section-template__footer" };
  const header = { id: "shopify-section-header" };
  const badge = { id: "cart-icon-bubble", closest: () => header };
  const main = {
    querySelectorAll: () => [{ closest: () => items }, { closest: () => items }, { closest: () => footer }],
    contains: (node) => node === items || node === footer,
  };
  const widget = createWidget({ document: {
    querySelector: (selector) => selector === "main, [role='main']" ? main : null,
    getElementById: (id) => id === badge.id ? badge : null,
  } });
  widget.config = {};
  widget.isCartPage = () => true;
  const targets = widget.cartRenderTargets();
  assert.equal(targets.length, 3);
  assert.equal([...targets].map((target) => target.sectionId).join(","), "template__items,template__footer,header");
  assert.equal(targets[2].selector, "#cart-icon-bubble");
  assert.ok(targets.every((target) => target.required));
});

test("synchronizes the theme after gift removal and publishes only the settled cart", async () => {
  const events = [];
  const order = [];
  const widget = createWidget({
    window: { Shopify: {} },
    navigator: {},
    sessionStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    document: { dispatchEvent: (event) => events.push(event) },
    CustomEvent: class { constructor(type, options) { this.type = type; this.detail = options.detail; } },
  });
  const before = { ...syncedCart, items: [ordinary, promotional] };
  const after = { ...syncedCart, items: [ordinary], item_count: 1 };
  Object.assign(widget, { isConnected: true, config: { enabled: true }, dataset: { currency: "USD" } });
  widget.request = async () => before;
  widget.reconcileGift = async () => { widget.cartMutated = true; return after; };
  widget.syncCartUI = async (cart) => { assert.equal(cart, after); order.push("sections"); return "updated"; };
  widget.renderCart = (cart) => { assert.equal(cart, after); order.push("progress"); };
  await widget.refresh();
  assert.deepEqual(order, ["sections", "progress"]);
  assert.equal(events[0].type, "free-shipping:cart-updated");
  assert.equal(events[0].detail.cart, after);
});
