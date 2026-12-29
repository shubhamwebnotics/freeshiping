import { useEffect, useRef, useState } from "react";
import widgetCss from "../../extensions/free-shipping-widget/assets/free-shipping.css?raw";
import { previewCart, previewAccentInk, previewStyles } from "../shipping-preview";

const fieldButton = {
  font: "inherit", borderRadius: 7, border: "1px solid #cbd5e1",
  background: "white", color: "#172554", padding: "7px 12px", cursor: "pointer",
};

/* eslint-disable react/prop-types -- internal preview of the settings draft */
export default function ShippingBarPreview({ draft, currency }) {
  const hostRef = useRef(null);
  const widgetRef = useRef(null);
  const oldRulesRef = useRef([]);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [device, setDevice] = useState("desktop");
  const [stage, setStage] = useState("shopping");
  // Show the gift icon in the demo even when the real gift offer is disabled.
  const [showGift, setShowGift] = useState(true);
  const sample = previewCart(draft, stage, showGift, currency);
  const styles = previewStyles(draft);

  useEffect(() => {
    let cancelled = false;
    // Reuse the storefront's real renderer, not a separate visual mock-up.
    // The mirror flag prevents startup, polling, cart mutations and listeners.
    import("../../extensions/free-shipping-widget/assets/free-shipping.js").then(() => {
      if (cancelled || !hostRef.current) return;
      const widget = document.createElement("free-shipping-widget");
      widget.setAttribute("data-fs-mirror", "");
      widget.innerHTML = `<div class="fs-card"><div class="fs-content"><div class="fs-heading"><span class="fs-icon" aria-hidden="true"></span><p class="fs-message"></p></div><div class="fs-track" role="progressbar" aria-valuemin="0" aria-valuemax="100"><span class="fs-fill"></span></div></div></div>`;
      Object.assign(widget, {
        card: widget.querySelector(".fs-card"), message: widget.querySelector(".fs-message"),
        track: widget.querySelector(".fs-track"), fill: widget.querySelector(".fs-fill"),
        // Preview must not relocate itself or access session storage/confetti.
        place() {}, celebrate() {}, giftNotice: "",
      });
      hostRef.current.replaceChildren(widget);
      widgetRef.current = widget;
      oldRulesRef.current = [];
      setReady(true);
    }).catch(() => { if (!cancelled) setLoadError(true); });
    return () => {
      cancelled = true;
      widgetRef.current?.remove();
      widgetRef.current = null;
    };
  }, []);

  useEffect(() => {
    const widget = widgetRef.current;
    if (!ready || !widget) return;
    const sample = previewCart(draft, stage, showGift, currency);
    const { rules } = previewStyles(draft);
    // Remove previous CSS declarations so reset, undo and invalid/disabled CSS
    // cannot leave stale rules in the preview.
    for (const { selector, declarations } of oldRulesRef.current) {
      for (const node of widget.querySelectorAll(selector)) {
        for (const [property] of declarations) node.style.removeProperty(property);
      }
    }
    Object.assign(widget, {
      config: { ...draft, enabled: true, giftVariantId: "1", customStyleRules: rules },
      minimum: sample.minimum, giftMinimum: sample.giftMinimum, giftEnabled: showGift,
    });
    widget.dataset.layoutWidth = draft.layoutWidth === "full-width" ? "full-width" : "container";
    for (const [property, value] of Object.entries({
      "--fs-background": draft.background, "--fs-text": draft.textColor, "--fs-bar": draft.barColor,
    })) {
      if (/^#[0-9a-f]{6}$/i.test(value)) widget.style.setProperty(property, value);
      else widget.style.removeProperty(property);
    }
    widget.style.setProperty("--fs-on-accent", previewAccentInk(draft.barColor));
    widget.setupUI();
    widget.applyCustomStyles();
    widget.renderCart(sample.cart);
    oldRulesRef.current = rules;
  }, [ready, draft, stage, showGift, currency]);

  const subtotal = new Intl.NumberFormat("en", { style: "currency", currency }).format(sample.subtotal / 100);
  return (
    <section id="shipping-live-preview" aria-label="Live storefront preview" style={{ border: "1px solid #d8dce3", borderRadius: 12, padding: 16, background: "#f8fafc", marginBottom: 24, scrollMarginTop: 16 }}>
      <style dangerouslySetInnerHTML={{ __html: widgetCss }} />
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
        <h3 style={{ margin: 0 }}>Live storefront preview</h3>
        <div role="group" aria-label="Preview screen size" style={{ display: "flex", gap: 5 }}>
          {[["desktop", "Desktop"], ["mobile", "Mobile"]].map(([value, label]) => (
            <button key={value} type="button" aria-pressed={device === value} onClick={() => setDevice(value)} style={{ ...fieldButton, ...(device === value ? { background: "#172554", color: "white", borderColor: "#172554" } : {}) }}>{label}</button>
          ))}
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
        <label style={{ display: "flex", alignItems: "center", flexWrap: "wrap", gap: 8 }}>
          Demo cart
          <select value={stage} onChange={(event) => setStage(event.target.value)} style={{ ...fieldButton, maxWidth: "100%" }}>
            <option value="empty">Empty cart</option>
            <option value="shopping">Shopping</option>
            <option value="shipping">Free shipping unlocked</option>
            {showGift && <option value="gift">All rewards unlocked</option>}
          </select>
        </label>
        <strong style={{ fontVariantNumeric: "tabular-nums" }}>{subtotal}</strong>
        <label style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <input type="checkbox" checked={showGift} onChange={(event) => {
            setShowGift(event.target.checked);
            if (!event.target.checked && stage === "gift") setStage("shipping");
          }} /> Show gift milestone
        </label>
      </div>
      <div style={{ background: "#fff", border: "1px solid #e2e8f0", padding: 12, borderRadius: 10, overflow: "hidden" }}>
        {loadError && <p role="alert">Could not load the widget preview. Reload the page to retry.</p>}
        {!ready && !loadError && <p role="status">Loading storefront preview…</p>}
        <div ref={hostRef} style={{ width: "100%", maxWidth: device === "mobile" ? 375 : "100%", margin: "0 auto" }} />
      </div>
      {styles.error && <small role="status" style={{ display: "block", color: "#b42318", marginTop: 10 }}>Custom CSS preview paused: {styles.error}</small>}
      <small style={{ display: "block", color: "#475569", marginTop: 10 }}>Preview only. Uses unsaved settings and a simulated cart; the gift toggle here does not enable a real free gift.</small>
    </section>
  );
}
/* eslint-enable react/prop-types */
