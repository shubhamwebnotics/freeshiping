(() => {
  if (customElements.get("free-shipping-widget")) return;

  const locations = [
    "cart-page",
    "cart-drawer",
    "header-top",
    "footer-bottom",
    "left-top",
    "left-bottom",
    "right-top",
    "right-bottom",
  ];

  const root = () => window.Shopify?.routes?.root || "/";
  const isGift = (item) =>
    item.properties?._free_shipping_gift === "1";

  const cents = (value) => Math.round(Number(value) * 100);
  const accentInk = (hex) => {
    const color = /^#[0-9a-f]{6}$/i.test(hex) ? hex : "#16a34a";
    const channels = color.slice(1).match(/../g).map((part) => {
      const channel = parseInt(part, 16) / 255;
      return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
    });
    const luminance = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    return luminance > 0.179 ? "#000000" : "#ffffff";
  };
  const delay = (ms) =>
    new Promise((resolve) => setTimeout(resolve, ms));

  const sectionPrefix = "shopify-section-";
  const sectionSelector = `[id^="${sectionPrefix}"]`;
  const cartSectionsSelector = [
    'form[action$="/cart"]', 'form[action$="/cart/"]', 'form[action*="/cart?"]',
    "cart-items", "cart-footer",
    '[id*="cart-items" i]', '[id*="cart-footer" i]',
    '[id*="cart-subtotal" i]', '.cart__items', '.cart__footer',
    '[data-cart-subtotal]', 'button[name="checkout"]', '#checkout',
  ].join(",");

  class FreeShippingWidget extends HTMLElement {
    connectedCallback() {
      if (this.hasAttribute("data-fs-mirror") || this.started) {
        return;
      }

      if (document.readyState === "loading") {
        if (!this.onReady) {
          this.onReady = () => {
            this.onReady = null;
            if (this.isConnected) this.start();
          };

          document.addEventListener(
            "DOMContentLoaded",
            this.onReady,
            { once: true },
          );
        }
      } else {
        this.start();
      }
    }

    start() {
      if (this.started) return;

      try {
        this.config = JSON.parse(this.dataset.config);
      } catch {
        return;
      }

      if (!this.config) return;

      this.minimum = cents(this.config.minimum);

      if (
        !Number.isSafeInteger(this.minimum) ||
        this.minimum <= 0
      ) {
        return;
      }

      this.message = this.querySelector(".fs-message");
      this.track = this.querySelector(".fs-track");
      this.fill = this.querySelector(".fs-fill");
      this.card = this.querySelector(".fs-card");

      if (
        !this.message ||
        !this.track ||
        !this.fill ||
        !this.card
      ) {
        return;
      }

      this.setupUI();
      this.applyCustomStyles();

      this.started = true;
      this.hasValidCart = false;
      this.hidden = true;

      this.giftMinimum = cents(this.config.giftMinimum);

      this.giftEnabled = Boolean(
        this.config.enabled &&
        this.config.giftEnabled &&
        /^\d+$/.test(String(this.config.giftVariantId)) &&
        this.giftMinimum > this.minimum
      );

      this.location = locations.includes(
        this.config.displayLocation,
      )
        ? this.config.displayLocation
        : "cart-page";

      this.dataset.location = this.location;

      this.dataset.layoutWidth =
        this.config.layoutWidth === "full-width"
          ? "full-width"
          : "container";
      this.removeAttribute("data-position");

      this.wrapper =
        this.closest(".shopify-app-block") || this;

      this.giftNotice = "";
      this.failedFingerprint = null;

      this.onRefresh = () => this.refresh();
      this.onCartChange = (event) => {
        const target = event.target;
        if (event.type === "change" && !target?.closest?.(cartSectionsSelector)) return;
        if (event.type === "click" && !target?.closest?.('button[name="plus"], button[name="minus"], a[href*="/cart/change"], [data-quantity-plus], [data-quantity-minus]')) return;
        clearTimeout(this.cartChangeTimer);
        // Let the theme finish its own AJAX request first; polling remains
        // a fallback for themes that don't expose cart events.
        this.cartChangeTimer = setTimeout(this.onRefresh, 500);
      };

      this.onVisible = () => {
        if (!document.hidden) this.refresh();
      };

      for (const [property, value] of Object.entries({
        "--fs-background": this.config.background,
        "--fs-text": this.config.textColor,
        "--fs-bar": this.config.barColor,
      })) {
        if (/^#[0-9a-f]{6}$/i.test(value)) {
          this.style.setProperty(property, value);
        }
      }
      this.style.setProperty("--fs-on-accent", accentInk(this.config.barColor));

      document.addEventListener(
        "free-shipping:refresh",
        this.onRefresh,
      );
      document.addEventListener("change", this.onCartChange);
      document.addEventListener("click", this.onCartChange);
      document.addEventListener("cart:updated", this.onCartChange);
      document.addEventListener("cart:change", this.onCartChange);

      document.addEventListener(
        "visibilitychange",
        this.onVisible,
      );

      window.addEventListener("pageshow", this.onRefresh);

      this.observer = new MutationObserver(() => this.place());

      this.place();
      this.refresh();

      this.timer = setInterval(() => {
        if (document.hidden || !this.config.enabled) return;
        // No background cart polling on unrelated pages when there is no
        // automatic gift to maintain and the bar is cart-page only.
        if (!this.giftEnabled && this.location === "cart-page") {
          const cartPath = new URL(`${root()}cart`, location.origin).pathname.replace(/\/+$/, "");
          if (location.pathname.replace(/\/+$/, "") !== cartPath) return;
        }
        this.refresh();
      }, 4000);
    }

    disconnectedCallback() {
      if (this.hasAttribute("data-fs-mirror")) return;

      queueMicrotask(() => {
        if (this.isConnected) return;

        if (this.onReady) {
          document.removeEventListener(
            "DOMContentLoaded",
            this.onReady,
          );
        }

        this.onReady = null;

        clearInterval(this.timer);
        clearTimeout(this.cartChangeTimer);

        this.observer?.disconnect();
        this.mirror?.remove();
        this.controller?.abort();

        document.removeEventListener(
          "free-shipping:refresh",
          this.onRefresh,
        );
        document.removeEventListener("change", this.onCartChange);
        document.removeEventListener("click", this.onCartChange);
        document.removeEventListener("cart:updated", this.onCartChange);
        document.removeEventListener("cart:change", this.onCartChange);

        document.removeEventListener(
          "visibilitychange",
          this.onVisible,
        );

        window.removeEventListener(
          "pageshow",
          this.onRefresh,
        );

        this.started = false;
      });
    }

    applyCustomStyles() {
      if (!this.config.customCssEnabled ||
          !Array.isArray(this.config.customStyleRules)) return;

      const targets = new Set([
        ".fs-card", ".fs-content", ".fs-message", ".fs-icon", ".fs-icon img",
        ".fs-track", ".fs-fill", ".fs-milestones", ".fs-milestones li",
        ".fs-dot", ".fs-gift-note",
      ]);
      // The server has validated and compiled these declarations. Apply them
      // to widget elements only, rather than injecting a global stylesheet.
      for (const rule of this.config.customStyleRules) {
        if (!targets.has(rule?.selector) || !Array.isArray(rule.declarations)) continue;
        for (const node of this.querySelectorAll(rule.selector)) {
          for (const declaration of rule.declarations) {
            if (!Array.isArray(declaration) || declaration.length !== 2) continue;
            const [property, value] = declaration;
            if (typeof property === "string" && typeof value === "string") {
              node.style.setProperty(property, value);
            }
          }
        }
      }
      // The cart drawer mirror clones the styled card in place().
    }

    ensureMilestoneIcon(dot, name) {
      const paths = {
        start: [
          "M3 3h2l2.4 12.2a2 2 0 0 0 2 1.6h8.8a2 2 0 0 0 1.9-1.4L22 7H6",
          "M10 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2M18 21a1 1 0 1 0 0-2 1 1 0 0 0 0 2",
        ],
        shipping: [
          "M3 5h12v12H3zM15 9h4l3 4v4h-7",
          "M7 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4M18 20a2 2 0 1 0 0-4 2 2 0 0 0 0 4",
        ],
        gift: [
          "M3 8h18v4H3zM5 12v9h14v-9M12 8v13",
          "M12 8H8.5A2.5 2.5 0 1 1 11 5.5L12 8Zm0 0h3.5A2.5 2.5 0 1 0 13 5.5L12 8Z",
        ],
      }[name];
      if (!dot || !paths || dot.querySelector(".fs-milestone-icon")) return;
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg");
      for (const [key, value] of Object.entries({
        class: "fs-milestone-icon",
        viewBox: "0 0 24 24",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "1.8",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
        "aria-hidden": "true",
        focusable: "false",
      })) svg.setAttribute(key, value);
      for (const pathData of paths) {
        const path = document.createElementNS(ns, "path");
        path.setAttribute("d", pathData);
        svg.append(path);
      }
      dot.replaceChildren(svg);
    }

    configureIcon(container, type, url, color) {
      if (!container) return;
      this.ensureMilestoneIcon(container, type);
      if (typeof color === "string" && /^#[0-9a-f]{6}$/i.test(color)) {
        container.style.setProperty("--fs-icon-color", color);
      } else {
        container.style.removeProperty("--fs-icon-color");
      }

      let safeUrl = "";
      if (typeof url === "string" && url.length <= 2048 && /^https:\/\//i.test(url)) {
        try {
          const parsed = new URL(url);
          if (parsed.protocol === "https:" && parsed.hostname && !parsed.username && !parsed.password) safeUrl = parsed.href;
        } catch { /* Use the built-in icon for invalid legacy values. */ }
      }
      let image = container.querySelector(".fs-custom-icon");
      if (!safeUrl) {
        image?.remove();
        container.classList.remove("fs-custom-icon-ready");
        return;
      }
      if (!image) {
        image = document.createElement("img");
        image.className = "fs-custom-icon";
        image.alt = "";
        image.decoding = "async";
        image.referrerPolicy = "no-referrer";
        image.width = 48;
        image.height = 48;
        image.hidden = true;
        container.append(image);
      }
      const setReady = (ready) => {
        image.hidden = !ready;
        container.classList.toggle("fs-custom-icon-ready", ready);
        // Cart drawer mirrors are clones, so propagate the new image state.
        if (this.started && this.observer) this.place();
      };
      image.onload = () => setReady(true);
      image.onerror = () => setReady(false);
      if (image.getAttribute("src") !== safeUrl) {
        setReady(false);
        image.src = safeUrl;
      }
      if (image.complete) setReady(image.naturalWidth > 0);
    }

    setupUI() {
      // Existing installations retain the icon style; opt into the larger
      // milestone design through the same persisted settings as other colors.
      this.dataset.barStyle = this.config?.barStyle === "bold" ? "bold" : "icons";
      const content =
        this.querySelector(".fs-content") || this.card;

      // Upgrade legacy widget markup while preserving merchant settings.
      if (!content.querySelector(".fs-heading")) {
        const heading = document.createElement("div");
        heading.className = "fs-heading";
        const icon = this.querySelector(".fs-icon");
        if (icon) heading.append(icon);
        heading.append(this.message);
        content.prepend(heading);
      }
      const icon = content.querySelector(".fs-icon");
      const config = this.config || {};
      this.configureIcon(icon, "shipping", config.iconUrl, config.iconColor);

      let list = this.querySelector(".fs-milestones");
      if (!list) {
        list = document.createElement("ol");
        list.className = "fs-milestones";
        list.setAttribute("aria-label", "Reward milestones");

        for (const [name, label] of [
          ["start", "Your cart"],
          ["shipping", "Free shipping"],
          ["gift", "Free gift"],
        ]) {
          const item = document.createElement("li");
          item.dataset.milestone = name;

          const dot = document.createElement("span");
          dot.className = "fs-dot";
          dot.setAttribute("aria-hidden", "true");
          const text = document.createElement("span");
          text.className = "fs-milestone-label";
          text.textContent = label;

          item.append(dot, text);
          item.hidden = name === "gift";
          list.append(item);
        }
        content.append(list);
      }
      list.dataset.hasGift = "false";

      const milestoneIcons = {
        start: [config.cartIconUrl, config.cartIconColor],
        shipping: [config.shippingIconUrl, config.shippingIconColor],
        gift: [config.giftIconUrl, config.giftIconColor],
      };
      for (const item of list.querySelectorAll("li")) {
        const name = item.dataset.milestone;
        const [url, color] = milestoneIcons[name] || [];
        this.configureIcon(item.querySelector(".fs-dot"), name, url, color);
        const label = item.querySelector(".fs-milestone-label") || item.querySelector("span:not(.fs-dot)");
        if (label) {
          label.classList.add("fs-milestone-label");
          if (item.dataset.milestone === "start") label.textContent = "Your cart";
        }
        if (!item.querySelector(".fs-milestone-amount")) {
          const amount = document.createElement("span");
          amount.className = "fs-milestone-amount";
          item.append(amount);
        }
      }

      if (!content.querySelector(".fs-progress")) {
        const progress = document.createElement("div");
        progress.className = "fs-progress";
        content.insertBefore(progress, this.track);
        progress.append(this.track, list);
      }

      if (!this.querySelector(".fs-gift-note")) {
        const note = document.createElement("p");

        note.className = "fs-gift-note";
        note.setAttribute("role", "status");
        note.setAttribute("aria-live", "polite");
        note.hidden = true;

        content.append(note);
      }

    }

    place() {
      if (!this.started || !this.isConnected) return;

      this.observer.disconnect();

      try {
        if (this.location === "cart-drawer") {
          // Keep the controller outside sections replaced by the theme.
          if (this.wrapper.parentElement !== document.body) {
            document.body.append(this.wrapper);
          }

          let target;

          try {
            target = document.querySelector(
              this.config.drawerSelector || "cart-drawer",
            );
          } catch {
            target = null;
          }

          this.hidden = true;

          if (!target || this.wrapper.contains(target)) {
            this.mirror?.remove();
            return;
          }

          if (!this.mirror) {
            this.mirror = document.createElement(
              "free-shipping-widget",
            );

            this.mirror.setAttribute("data-fs-mirror", "");
            this.mirror.className = "fs-drawer-mirror";
            this.mirror.dataset.location = "cart-drawer";
          }

          this.mirror.style.cssText = this.style.cssText;
          this.mirror.dataset.layoutWidth = this.dataset.layoutWidth;
          this.mirror.dataset.barStyle = this.dataset.barStyle || "icons";

          if (this.mirror.parentElement !== target) {
            target.prepend(this.mirror);
          }

          const markup = this.card.outerHTML;

          if (this.mirrorMarkup !== markup) {
            this.mirror.replaceChildren(
              this.card.cloneNode(true),
            );

            // Image event handlers aren't copied by cloneNode. Recover locally
            // if a custom asset fails to load in the mirrored drawer.
            for (const image of this.mirror.querySelectorAll(".fs-custom-icon")) {
              const fallback = () => {
                image.hidden = true;
                image.parentElement?.classList.remove("fs-custom-icon-ready");
              };
              image.addEventListener("error", fallback);
              if (image.complete && !image.naturalWidth) fallback();
            }

            this.mirrorMarkup = markup;
          }

          this.mirror.hidden = !this.hasValidCart;
          return;
        }

        let target = document.body;
        let first = this.location === "header-top";

        if (this.location === "cart-page") {
          const path = new URL(
            `${root()}cart`,
            location.origin,
          ).pathname.replace(/\/+$/, "");

          if (
            location.pathname.replace(/\/+$/, "") !== path
          ) {
            this.hidden = true;
            return;
          }

          target = document.querySelector(
            "main, [role='main']",
          );

          first = true;
        }

        if (
          !target ||
          target === this.wrapper ||
          this.wrapper.contains(target)
        ) {
          this.hidden = true;
          return;
        }

        const atEdge = first
          ? target.firstElementChild === this.wrapper
          : target.lastElementChild === this.wrapper;

        if (
          this.wrapper.parentElement !== target ||
          !atEdge
        ) {
          if (first) target.prepend(this.wrapper);
          else target.append(this.wrapper);
        }

        this.hidden = !this.hasValidCart;
      } finally {
        if (this.isConnected) {
          this.observer.observe(document.body, {
            childList: true,
            subtree: true,
          });
        }
      }
    }

    async request(path, body) {
      return this.requestJson(`${root()}${path}`, body);
    }

    async requestJson(url, body) {
      const controller = new AbortController();
      this.controller = controller;

      const timeout = setTimeout(
        () => controller.abort(),
        10000,
      );

      try {
        const response = await fetch(url, {
          method: body ? "POST" : "GET",
          credentials: "same-origin",
          cache: "no-store",
          headers: {
            Accept: "application/json",
            ...(body
              ? { "Content-Type": "application/json" }
              : {}),
          },
          ...(body
            ? { body: JSON.stringify(body) }
            : {}),
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(
            `Cart request failed (${response.status})`,
          );
        }

        return await response.json();
      } finally {
        clearTimeout(timeout);
      }
    }

    isCartPage() {
      const cartPath = new URL(`${root()}cart`, location.origin).pathname;
      const normalize = (path) => path.replace(/\/+$/, "");
      return normalize(location.pathname) === normalize(cartPath);
    }

    cartSnapshot(cart) {
      return JSON.stringify({
        currency: cart.currency,
        total: cart.total_price,
        count: cart.item_count,
        items: cart.items.map((item) => [item.key, item.quantity, item.final_line_price]),
      });
    }

    // Discover only cart-related sections; do not overwrite unrelated theme markup.
    cartRenderTargets() {
      const targets = new Map();
      const add = (node, sectionId, selector, required = false, preserveHost = false) => {
        if (!node || !sectionId || targets.has(node)) return;
        targets.set(node, { node, sectionId, selector, required, preserveHost });
      };
      const main = document.querySelector("main, [role='main']");
      if (this.isCartPage() && main) {
        for (const element of main.querySelectorAll(cartSectionsSelector)) {
          const section = element.closest(sectionSelector);
          if (section && main.contains(section)) {
            add(section, section.id.slice(sectionPrefix.length), null, true);
          }
        }
      }

      const badge = document.getElementById("cart-icon-bubble");
      if (badge) {
        // Dawn exposes a static cart-icon-bubble section. Other themes may
        // render it inside their header section; extract only the icon.
        const section = badge.closest(sectionSelector);
        add(badge, section?.id.slice(sectionPrefix.length) || "cart-icon-bubble", "#cart-icon-bubble", this.isCartPage());
      }

      // A section-backed drawer can be refreshed without replacing its host
      // element (and consequently without opening or closing it).
      let drawer;
      try {
        drawer = document.querySelector(this.config.drawerSelector || "cart-drawer");
      } catch { /* An invalid custom selector must not break cart-page sync. */ }
      if (drawer && (drawer.localName === "cart-drawer" || /cart.*drawer|drawer.*cart/i.test(drawer.id)) && drawer !== main && drawer !== document.body && drawer !== document.documentElement) {
        const section = drawer.closest(sectionSelector);
        const selector = drawer.id ? `#${CSS.escape(drawer.id)}` : drawer.localName === "cart-drawer" ? "cart-drawer" : null;
        if (selector && section) {
          add(drawer, section.id.slice(sectionPrefix.length), selector, false, true);
        } else if (selector && drawer.localName === "cart-drawer") {
          add(drawer, "cart-drawer", selector, false, true);
        }
      }
      return [...targets.values()];
    }

    async requestCartSections(ids) {
      const sections = {};
      // Shopify's Section Rendering API supports at most five IDs per request.
      for (let index = 0; index < ids.length; index += 5) {
        const url = new URL(location.href);
        url.hash = "";
        url.searchParams.delete("sections[]");
        url.searchParams.delete("section_id");
        url.searchParams.set("sections", ids.slice(index, index + 5).join(","));
        const result = await this.requestJson(url.pathname + url.search);
        Object.assign(sections, result);
      }
      return sections;
    }

    async syncCartUI(cart) {
      const onCartPage = this.isCartPage();
      const targets = this.cartRenderTargets();
      const cartSections = targets.filter((target) => target.required && !target.selector);
      if (onCartPage && !cartSections.length) return "reload";
      if (!targets.length) return "updated";

      const ids = [...new Set(targets.map((target) => target.sectionId))];
      const sections = await this.requestCartSections(ids);
      // A shopper may have changed quantities during the rendering request.
      // Never overwrite their latest cart with stale section HTML.
      const current = await this.request("cart.js");
      if (this.cartSnapshot(current) !== this.cartSnapshot(cart)) return "retry";

      const parser = new DOMParser();
      const replacements = [];
      for (const target of targets) {
        const markup = sections[target.sectionId];
        const parsed = typeof markup === "string" ? parser.parseFromString(markup, "text/html") : null;
        const replacement = target.selector
          ? parsed?.querySelector(target.selector)
          : parsed?.getElementById(target.node.id);
        if (!target.node.isConnected || !replacement) {
          if (target.required) return "reload";
          continue;
        }
        // Avoid replacing a controller or a nested section twice.
        if (replacements.some(({ target: other }) => other.node.contains(target.node))) continue;
        replacements.push({ target, replacement });
      }

      // Keep the user's current cart note through a section refresh.
      const oldNote = document.querySelector('textarea[name="note"]');
      const noteValue = oldNote?.value;
      for (const { target, replacement } of replacements) {
        if (target.node.contains(this.wrapper)) document.body.append(this.wrapper);
        if (target.preserveHost) {
          target.node.replaceChildren(...replacement.childNodes);
        } else {
          target.node.replaceWith(replacement);
        }
      }
      const newNote = document.querySelector('textarea[name="note"]');
      if (newNote && noteValue !== undefined) newNote.value = noteValue;
      this.place();
      return "updated";
    }

    qualifyingSubtotal(cart) {
  return cart.items.reduce((sum, item) => {
    // Exclude only the promotional gift line.
    if (isGift(item)) return sum;

    return sum + Number(item.original_line_price);
  }, 0);
}

    fingerprint(cart) {
      return JSON.stringify(
        cart.items
          .filter((item) => !isGift(item))
          .map((item) => [
            item.key,
            item.quantity,
            item.original_line_price,
          ]),
      );
    }

    async reconcileGift(cart) {
      const eligible =
        this.giftEnabled &&
        cart.currency === this.dataset.currency &&
        this.qualifyingSubtotal(cart) >= this.giftMinimum;

      const gifts = cart.items.filter(isGift);

      const correct = gifts.find(
        (item) =>
          String(item.variant_id) ===
            String(this.config.giftVariantId) &&
          !item.selling_plan_allocation,
      );

      const updates = {};

      for (const item of gifts) {
        if (!eligible || item !== correct) {
          updates[item.key] = 0;
        } else if (item.quantity !== 1) {
          updates[item.key] = 1;
        }
      }

      if (Object.keys(updates).length) {
        await this.request("cart/update.js", { updates });
        this.cartMutated = true;
        cart = await this.request("cart.js");
      }

      const fingerprint = this.fingerprint(cart);

      if (
        this.failedFingerprint &&
        this.failedFingerprint !== fingerprint
      ) {
        this.failedFingerprint = null;
        this.giftNotice = "";
      }

      const hasSelectedGift = cart.items.some(
        (item) =>
          isGift(item) &&
          String(item.variant_id) ===
            String(this.config.giftVariantId),
      );

      if (eligible && !hasSelectedGift) {
        if (this.failedFingerprint === fingerprint) {
          return cart;
        }

        try {
          await this.request("cart/add.js", {
            items: [
              {
                id: this.config.giftVariantId,
                quantity: 1,
                properties: {
                  _free_shipping_gift: "1",
                },
              },
            ],
          });

          this.cartMutated = true;
          cart = await this.request("cart.js");
        } catch (error) {
          // An add may succeed even if its response times out.
          // Read the cart instead of blindly adding again.
          const before = this.cartSnapshot(cart);
          cart = await this.request("cart.js");
          if (before !== this.cartSnapshot(cart)) this.cartMutated = true;

          this.failedFingerprint = fingerprint;
          this.giftNotice =
            "Your gift could not be added. It may be unavailable. Please try again later.";

          console.warn(
            "[Free shipping gift]",
            error.message,
          );
        }
      }

      let managed = cart.items.filter(isGift);

      if (
        managed.some(
          (item) => item.final_line_price !== 0,
        )
      ) {
        await delay(350);

        cart = await this.request("cart.js");
        managed = cart.items.filter(isGift);

        if (
          managed.some(
            (item) => item.final_line_price !== 0,
          )
        ) {
          await this.request("cart/update.js", {
            updates: Object.fromEntries(
              managed.map((item) => [item.key, 0]),
            ),
          });

          this.cartMutated = true;
          cart = await this.request("cart.js");

          this.failedFingerprint =
            this.fingerprint(cart);

          this.giftNotice =
            "Gift discount is not available with this cart. No paid gift has been kept.";
        }
      }

      return cart;
    }

    renderCart(cart) {
      const shippingSubtotal = Math.max(
        0,
        cart.total_price -
          cart.items
            .filter(isGift)
            .reduce(
              (sum, item) =>
                sum + item.final_line_price,
              0,
            ),
      );

      const giftSubtotal =
        this.qualifyingSubtotal(cart);

      const shipping =
        shippingSubtotal >= this.minimum;

      const freeGift =
        this.giftEnabled &&
        giftSubtotal >= this.giftMinimum &&
        cart.items.some(
          (item) =>
            isGift(item) &&
            String(item.variant_id) ===
              String(this.config.giftVariantId) &&
            item.quantity === 1 &&
            item.final_line_price === 0,
        );

      const money = (amount) =>
        new Intl.NumberFormat(
          document.documentElement.lang || "en",
          {
            style: "currency",
            currency: cart.currency,
          },
        ).format(Math.max(0, amount) / 100);

      let message;

      if (!shipping) {
        message = String(
          this.config.belowMessage ||
            "Add {amount} more to get free shipping!",
        )
          .split("{amount}")
          .join(
            money(this.minimum - shippingSubtotal),
          );
      } else if (this.giftEnabled && !freeGift) {
        const shippingMessage =
          this.config.successMessage ||
          "You got free shipping!";

        const giftMessage =
          giftSubtotal < this.giftMinimum
            ? `Add ${money(
                this.giftMinimum - giftSubtotal,
              )} more for your free gift.`
            : "Your gift is being checked.";

        message = `${shippingMessage} ${giftMessage}`;
      } else {
        message = freeGift
          ? "You unlocked free shipping and a free gift!"
          : String(
              this.config.successMessage ||
                "You got free shipping!",
            );
      }

      if (this.message.textContent !== message) {
        this.message.textContent = message;
      }

      // Two stages between three milestone points.
      const percent = this.giftEnabled
        ? !shipping
          ? Math.min(
              49,
              (shippingSubtotal / this.minimum) * 50,
            )
          : freeGift
            ? 100
            : Math.min(
                98,
                50 +
                  (Math.max(
                    0,
                    giftSubtotal - this.minimum,
                  ) /
                    (this.giftMinimum -
                      this.minimum)) *
                    50,
              )
        : Math.min(
            100,
            (shippingSubtotal / this.minimum) * 100,
          );

      this.fill.style.width = `${percent}%`;

      this.track.setAttribute(
        "aria-valuenow",
        String(Math.round(percent)),
      );

      this.track.setAttribute(
        "aria-valuetext",
        message,
      );

      this.track.setAttribute(
        "aria-label",
        this.giftEnabled
          ? "Progress toward free shipping and a free gift"
          : "Progress toward free shipping",
      );
      const milestones = this.querySelector(".fs-milestones");
      if (milestones) milestones.dataset.hasGift = String(this.giftEnabled);
      const started = cart.items.some((item) => !isGift(item));
      const nextReward = !started ? "start" : !shipping ? "shipping" : this.giftEnabled && !freeGift ? "gift" : "";

      for (const [name, complete, amount] of [
        ["start", started, shippingSubtotal],
        ["shipping", shipping, this.minimum],
        ["gift", freeGift, this.giftMinimum],
      ]) {
        const point = this.querySelector(
          `[data-milestone="${name}"]`,
        );

        if (!point) continue;

        point.hidden =
          name === "gift" && !this.giftEnabled;

        point.classList.toggle(
          "fs-complete",
          complete,
        );
        const current = name === nextReward && !complete;
        point.classList.toggle("fs-current", current);
        if (current) point.setAttribute("aria-current", "step");
        else point.removeAttribute("aria-current");

        // The milestone icon stays visible in every state; CSS adds a
        // completion check badge without replacing the cart/truck/gift.
        point.classList.toggle("fs-error", false);

        const amountNode = point.querySelector(".fs-milestone-amount");
        const formattedAmount = point.hidden ? "" : money(amount);
        if (amountNode && amountNode.textContent !== formattedAmount) {
          amountNode.textContent = formattedAmount;
        }

        const label =
          name === "start"
            ? "Your cart"
            : name === "shipping"
              ? "Free shipping"
              : "Free gift";

        point.setAttribute(
          "aria-label",
          `${label}${formattedAmount ? `, ${formattedAmount}` : ""}: ${complete ? "complete" : current ? "next milestone" : "not complete"}`,
        );
      }

      const note =
        this.querySelector(".fs-gift-note");

      if (note) {
        note.hidden = !this.giftNotice;

        if (
          note.textContent !== this.giftNotice
        ) {
          note.textContent = this.giftNotice;
        }
      }

      this.celebrate(cart, "shipping", shipping);
      this.celebrate(cart, "gift", freeGift);

      this.hasValidCart = true;
      this.place();
    }

    celebrate(cart, reward, unlocked) {
      if (
        !unlocked ||
        !this.config.celebrationEnabled ||
        window.Shopify?.designMode
      ) {
        return;
      }

      const cartId = String(
        cart.token || "cart",
      ).split("?")[0];

      const key =
        `fs-celebrated:${cartId}:${reward}:` +
        `${this.minimum}:${this.giftMinimum}:` +
        `${this.config.giftVariantId || ""}`;

      this.celebrated ||= new Set();

      if (this.celebrated.has(key)) return;

      try {
        if (sessionStorage.getItem(key)) return;
        sessionStorage.setItem(key, "1");
      } catch {
        // Fall back to in-memory tracking.
      }

      this.celebrated.add(key);

      if (
        matchMedia(
          "(prefers-reduced-motion: reduce)",
        ).matches ||
        !Element.prototype.animate
      ) {
        return;
      }

      const layer =
        document.createElement("div");

      layer.className = "fs-confetti-layer";
      layer.setAttribute("aria-hidden", "true");

      const palette = [
        "#16a34a",
        "#f59e0b",
        "#ec4899",
        "#2563eb",
        "#8b5cf6",
      ];

      for (let index = 0; index < 65; index++) {
        const piece =
          document.createElement("i");

        piece.className = "fs-confetti-piece";
        piece.style.background =
          palette[index % palette.length];

        layer.append(piece);

        const x =
          (Math.random() - 0.5) * innerWidth;

        piece.animate(
          [
            {
              transform:
                "translate(0, 0) rotate(0deg)",
              opacity: 1,
            },
            {
              transform:
                `translate(${x * 0.65}px, ` +
                `-${120 + Math.random() * 260}px) ` +
                "rotate(180deg)",
              opacity: 1,
              offset: 0.4,
            },
            {
              transform:
                `translate(${x}px, ` +
                `${innerHeight * 0.6}px) ` +
                `rotate(${
                  360 + Math.random() * 360
                }deg)`,
              opacity: 0,
            },
          ],
          {
            duration:
              1800 + Math.random() * 900,
            easing: "ease-out",
            fill: "forwards",
          },
        );
      }

      document.body.append(layer);

      setTimeout(
        () => layer.remove(),
        3000,
      );
    }

    async refresh() {
      if (this.loading) {
        this.refreshAgain = true;
        return;
      }

      this.loading = true;
      this.cartMutated = false;

      const work = async () => {
        let cart =
          await this.request("cart.js");

        const cartId = String(
          cart.token || "cart",
        ).split("?")[0];

        const failureKey =
          `fs-gift-failure:${cartId}:` +
          `${this.config.giftVariantId || ""}:` +
          `${this.giftMinimum}`;

        try {
          const failure = JSON.parse(
            sessionStorage.getItem(
              failureKey,
            ) || "null",
          );

          if (
            failure?.fingerprint ===
            this.fingerprint(cart)
          ) {
            this.failedFingerprint =
              failure.fingerprint;
            this.giftNotice =
              failure.message;
          }
        } catch {
          // Storage may be unavailable.
        }

        if (!this.isConnected) return;

        // Do not mutate real carts in the theme editor.
        if (!window.Shopify?.designMode) {
          cart =
            await this.reconcileGift(cart);
        }

        try {
          if (this.failedFingerprint) {
            sessionStorage.setItem(
              failureKey,
              JSON.stringify({
                fingerprint:
                  this.failedFingerprint,
                message: this.giftNotice,
              }),
            );
          } else {
            sessionStorage.removeItem(
              failureKey,
            );
          }
        } catch {
          // Keep using memory state.
        }

        if (!this.isConnected) return;

        // Synchronize the actual theme cart immediately, rather than waiting
        // three seconds while a removed gift still appears as a paid line.
        if (this.cartMutated || this.needsCartSync) {
          this.needsCartSync = true;
          let outcome;
          try {
            outcome = await this.syncCartUI(cart);
          } catch (error) {
            console.warn("[Free shipping cart sync]", error.message);
            outcome = this.isCartPage() ? "reload" : "updated";
          }
          if (outcome === "retry") {
            this.refreshAgain = true;
            return;
          }
          this.needsCartSync = false;
          if (outcome === "reload") {
            // Unknown themes or failed sections: a safe, immediate fallback
            // is preferable to showing outdated prices and quantities.
            location.reload();
            return;
          }
          document.dispatchEvent(new CustomEvent("free-shipping:cart-updated", { detail: { cart } }));
        }

        if (
          cart.currency !==
          this.dataset.currency
        ) {
          this.hasValidCart = false;
          this.hidden = true;

          if (this.mirror) {
            this.mirror.hidden = true;
          }

          return;
        }

        if (this.config.enabled) {
          this.renderCart(cart);
        } else {
          this.hasValidCart = false;
          this.hidden = true;

          if (this.mirror) {
            this.mirror.hidden = true;
          }
        }

      };

      try {
        if (navigator.locks) {
          await navigator.locks.request(
            "free-shipping-gift-cart",
            work,
          );
        } else {
          await work();
        }
      } catch (error) {
        if (this.cartMutated) this.needsCartSync = true;
        if (
          this.isConnected &&
          this.config.enabled
        ) {
          this.message.textContent =
            "Cart could not be verified. Please refresh and review your cart before checkout.";

          this.fill.style.width = "0%";

          this.track.setAttribute(
            "aria-valuenow",
            "0",
          );

          this.track.setAttribute(
            "aria-valuetext",
            this.message.textContent,
          );

          for (const point of this.querySelectorAll(
            "[data-milestone]",
          )) {
            point.classList.remove(
              "fs-complete",
              "fs-current",
            );
            point.classList.add("fs-error");
            point.removeAttribute("aria-current");
            const amount = point.querySelector(".fs-milestone-amount");
            if (amount) amount.textContent = "";

            point.setAttribute(
              "aria-label",
              "Cart verification unavailable",
            );
          }

          this.hasValidCart = true;
          this.place();
        }

        console.warn(
          "[Free shipping bar]",
          error.message,
        );
      } finally {
        this.loading = false;

        if (
          this.refreshAgain &&
          this.isConnected
        ) {
          this.refreshAgain = false;
          queueMicrotask(() =>
            this.refresh(),
          );
        }
      }
    }
  }

  customElements.define(
    "free-shipping-widget",
    FreeShippingWidget,
  );
})();
