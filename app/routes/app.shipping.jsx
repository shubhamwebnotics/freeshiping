import {
  Form,
  useActionData,
  useLoaderData,
  useNavigation,
  useRouteError,
} from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { authenticate } from "../shopify.server";
import { callAdmin, checkMutation, ensureGiftValidation, findGiftValidation } from "../gift-validation.server";
import { useEffect, useRef, useState } from "react";
import {
  CUSTOM_CSS_LIMIT, parseCustomCss, sameSettings,
  createHistory, updateHistory, undoHistory, redoHistory,
} from "../shipping-design";

/* global process */

const displayLocations = [
  ["cart-page", "Cart page"],
  ["cart-drawer", "Cart drawer"],
  ["header-top", "Header top"],
  ["footer-bottom", "Footer bottom"],
  ["left-top", "Fixed: left-top"],
  ["left-bottom", "Fixed: left-bottom"],
  ["right-top", "Fixed: right-top"],
  ["right-bottom", "Fixed: right-bottom"],
];

const tabs = [
  ["general", "General"],
  ["design", "Content & Design"],
  ["gift", "Free Gift"],
  ["display", "Display"],
];

const defaults = {
  enabled: true,
  minimum: "100",
  belowMessage: "Add {amount} more to get free shipping!",
  successMessage: "You got free shipping!",
  iconUrl: "",
  background: "#ffffff",
  textColor: "#172554",
  barColor: "#16a34a",
  customCssEnabled: true,
  customCss: "",
  displayLocation: "cart-page",
  drawerSelector: "cart-drawer",
  layoutWidth: "container",
  giftEnabled: false,
  giftMinimum: "500",
  giftVariantGid: "",
  giftVariantId: "",
  giftProductTitle: "",
  celebrationEnabled: true,
};

const fieldTabs = {
  minimum: "general",
  belowMessage: "design",
  successMessage: "design",
  iconUrl: "design",
  background: "design",
  textColor: "design",
  barColor: "design",
  customCss: "design",
  displayLocation: "display",
  drawerSelector: "display",
  layoutWidth: "display",
  giftMinimum: "gift",
  giftVariantGid: "gift",
};

function invalid(field, error) {
  return { field, error, tab: fieldTabs[field] };
}

function validate(settings) {
  if (!["container", "full-width"].includes(settings.layoutWidth)) {
    return invalid("layoutWidth", "Choose a valid layout width.");
  }
  const validAmount = (value) =>
    /^\d{1,7}(\.\d{1,2})?$/.test(String(value)) &&
    Number(value) > 0;

  if (!validAmount(settings.minimum)) {
    return invalid(
      "minimum",
      "Enter a positive minimum with up to two decimal places.",
    );
  }

  if (
    !settings.belowMessage.trim().includes("{amount}") ||
    settings.belowMessage.length > 250
  ) {
    return invalid(
      "belowMessage",
      "Include {amount}; keep the message within 250 characters.",
    );
  }

  if (
    !settings.successMessage.trim() ||
    settings.successMessage.length > 250
  ) {
    return invalid(
      "successMessage",
      "Enter a success message within 250 characters.",
    );
  }

  if (settings.iconUrl.trim()) {
    try {
      if (new URL(settings.iconUrl.trim()).protocol !== "https:") {
        throw new Error();
      }
    } catch {
      return invalid("iconUrl", "Use a valid HTTPS image or GIF URL.");
    }
  }

  for (const key of ["background", "textColor", "barColor"]) {
    if (!/^#[0-9a-f]{6}$/i.test(settings[key])) {
      return invalid(key, "Choose a valid color.");
    }
  }

  try {
    parseCustomCss(settings.customCss);
  } catch (error) {
    return invalid("customCss", error.message);
  }

  if (
    !displayLocations.some(
      ([value]) => value === settings.displayLocation,
    )
  ) {
    return invalid("displayLocation", "Choose a valid display location.");
  }

  if (
    settings.drawerSelector.length > 200 ||
    (settings.displayLocation === "cart-drawer" &&
      !settings.drawerSelector.trim())
  ) {
    return invalid(
      "drawerSelector",
      "Enter a drawer selector within 200 characters.",
    );
  }

  if (settings.displayLocation === "cart-drawer" && typeof document !== "undefined") {
    try {
      document.querySelector(settings.drawerSelector);
    } catch {
      return invalid("drawerSelector", "Enter a valid CSS selector.");
    }
  }

  if (settings.enabled && settings.giftEnabled) {
    if (
      !validAmount(settings.giftMinimum) ||
      Number(settings.giftMinimum) <= Number(settings.minimum)
    ) {
      return invalid(
        "giftMinimum",
        "Gift minimum must be greater than the shipping minimum.",
      );
    }

    if (
      !/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(
        settings.giftVariantGid,
      )
    ) {
      return invalid("giftVariantGid", "Choose a gift product variant.");
    }
  }

  return null;
}

async function getSettings(admin) {
  const data = await callAdmin(
    admin,
    `query ShippingSettings {
      shop {
        id
        currencyCode
      }
      currentAppInstallation {
        id
        metafield(namespace: "free_shipping", key: "settings") {
          value
        }
        giftDiscount: metafield(
          namespace: "free_shipping"
          key: "gift_discount_id"
        ) {
          value
        }
      }
    }`,
  );

  const installation = data.currentAppInstallation;

  if (!installation) {
    throw new Error("Could not load app installation.");
  }

  const saved = JSON.parse(
    installation.metafield?.value || "{}",
  );
  // Compiled rules are storefront data, not editable form state.
  delete saved.customStyleRules;

  return {
    installationId: installation.id,
    shopId: data.shop.id,
    currency: data.shop.currencyCode,
    giftDiscountId: installation.giftDiscount?.value || "",
    settings: { ...defaults, ...saved },
  };
}

async function resolveGiftDiscountId(admin, id) {
  if (!id) return "";

  // Only an explicit null result means the saved discount was deleted.
  // Authentication, permission, and network errors must propagate.
  const data = await callAdmin(
    admin,
    `query ExistingGiftDiscount($id: ID!) {
      automaticDiscountNode(id: $id) {
        id
        automaticDiscount {
          __typename
          ... on DiscountAutomaticApp {
            appDiscountType { appKey }
          }
        }
      }
    }`,
    { id },
  );

  if (!data || !("automaticDiscountNode" in data)) {
    throw new Error("Shopify did not return the gift discount lookup result.");
  }

  const node = data.automaticDiscountNode;
  if (node === null) return "";

  if (
    node?.id !== id ||
    node.automaticDiscount?.__typename !== "DiscountAutomaticApp" ||
    node.automaticDiscount?.appDiscountType?.appKey !== process.env.SHOPIFY_API_KEY
  ) {
    throw new Error("The saved gift discount does not refer to an app discount.");
  }

  return node.id;
}

async function configureGiftDiscount(
  admin,
  id,
  settings,
  currency,
) {
  const enabled = Boolean(
    settings.enabled && settings.giftEnabled,
  );

  if (!id && !enabled) return "";

  const configuration = {
    enabled,
    giftVariantGid: settings.giftVariantGid,
    giftMinimum: settings.giftMinimum,
    currency,
  };

  const metafield = {
    namespace: "$app:free-shipping-gift",
    key: "configuration",
    type: "json",
    value: JSON.stringify(configuration),
  };

  const combinesWith = {
    productDiscounts: false,
    orderDiscounts: false,
    shippingDiscounts: true,
  };

  if (id) {
    // Write configuration through the discount mutation, rather than
    // using the discount ID as a standalone metafieldsSet owner.
    const updated = await callAdmin(
      admin,
      `mutation UpdateGift(
        $id: ID!
        $input: DiscountAutomaticAppInput!
      ) {
        discountAutomaticAppUpdate(
          id: $id
          automaticAppDiscount: $input
        ) {
          userErrors {
            field
            message
          }
        }
      }`,
      {
        id,
        input: {
          title: "Free shipping bar — free gift",
          endsAt: enabled ? null : new Date().toISOString(),
          combinesWith,
          metafields: [metafield],
        },
      },
    );

    checkMutation(updated.discountAutomaticAppUpdate);
    return id;
  }

  const created = await callAdmin(
    admin,
    `mutation CreateGift($input: DiscountAutomaticAppInput!) {
      discountAutomaticAppCreate(
        automaticAppDiscount: $input
      ) {
        automaticAppDiscount {
          discountId
        }
        userErrors {
          message
        }
      }
    }`,
    {
      input: {
        title: "Free shipping bar — free gift",
        functionHandle: "free-shipping-gift-discount",
        discountClasses: ["PRODUCT"],
        startsAt: new Date().toISOString(),
        combinesWith,
        metafields: [metafield],
      },
    },
  );

  const payload = checkMutation(
    created.discountAutomaticAppCreate,
  );

  if (!payload.automaticAppDiscount?.discountId) {
    throw new Error(
      "Shopify did not return the gift discount ID.",
    );
  }

  return payload.automaticAppDiscount.discountId;
}

export async function loader({ request }) {
  const { admin } = await authenticate.admin(request);
  const data = await getSettings(admin);
  let giftProtection = "not-required";
  if (data.settings.enabled && data.settings.giftEnabled) {
    try {
      const validation = await findGiftValidation(admin, process.env.SHOPIFY_API_KEY);
      giftProtection = validation?.enabled ? "active" : "inactive";
    } catch {
      // Keep the settings accessible when permissions or the API are unavailable.
      giftProtection = "unverified";
    }
  }
  return { ...data, giftProtection };
}

export async function action({ request }) {
  const { admin } = await authenticate.admin(request);
  try {
    return await saveSettings(admin, request);
  } catch (error) {
    console.error("Shipping settings save failed", error.message);
    return { error: "Unable to save settings. Please try again in Shopify Admin.", tab: "general" };
  }
}

async function saveSettings(admin, request) {

  const {
    installationId,
    shopId,
    currency,
    giftDiscountId,
    settings: previous,
  } = await getSettings(admin);

  const form = await request.formData();
  const settings = { ...previous };

  for (const key of [
    "minimum",
    "belowMessage",
    "successMessage",
    "iconUrl",
    "background",
    "textColor",
    "barColor",
    "customCss",
    "displayLocation",
    "layoutWidth",
    "drawerSelector",
    "giftMinimum",
    "giftVariantGid",
  ]) {
    settings[key] = String(form.get(key) || "").trim();
  }

  for (const key of [
    "enabled",
    "giftEnabled",
    "celebrationEnabled",
    "customCssEnabled",
  ]) {
    settings[key] = form.get(key) === "on";
  }

  const error = validate(settings);
  if (error) return error;

  if (settings.enabled && settings.giftEnabled) {
    const result = await callAdmin(
      admin,
      `query SelectedGiftVariant($id: ID!) {
        productVariant(id: $id) {
          id
          title
          product {
            title
            status
            requiresSellingPlan
          }
        }
      }`,
      {
        id: settings.giftVariantGid,
      },
    );

    const variant = result.productVariant;

    if (
      !variant ||
      variant.product.status !== "ACTIVE" ||
      variant.product.requiresSellingPlan
    ) {
      return invalid(
        "giftVariantGid",
        "Choose an active product supporting a one-time purchase.",
      );
    }

    settings.giftVariantId = variant.id.split("/").pop();

    settings.giftProductTitle =
      variant.product.title +
      (variant.title === "Default Title"
        ? ""
        : ` — ${variant.title}`);
  } else if (
    settings.giftVariantGid !== previous.giftVariantGid
  ) {
    settings.giftVariantGid = "";
    settings.giftVariantId = "";
    settings.giftProductTitle = "";
  }

  let existingGiftDiscountId;

  try {
    existingGiftDiscountId = await resolveGiftDiscountId(admin, giftDiscountId);
  } catch (error) {
    return {
      error:
        "Could not verify the saved gift discount. No replacement was created. " +
        error.message,
      tab: "gift",
    };
  }

  let discountId = existingGiftDiscountId;

  if (settings.enabled && settings.giftEnabled) {
    try {
      await ensureGiftValidation(admin, process.env.SHOPIFY_API_KEY);
    } catch (error) {
      return { error: `Checkout gift protection could not be enabled. ${error.message}`, tab: "gift" };
    }
  }

  try {
    discountId = await configureGiftDiscount(
      admin,
      existingGiftDiscountId,
      settings,
      currency,
    );
  } catch (error) {
    let rollback = "";

    if (existingGiftDiscountId) {
      try {
        await configureGiftDiscount(
          admin,
          existingGiftDiscountId,
          previous,
          currency,
        );
      } catch {
        rollback =
          " Review the gift discount in Shopify Discounts; its previous configuration could not be restored.";
      }
    }

    return {
      error:
        "Gift discount setup failed. Check write_discounts access " +
        "and the free-shipping-gift-discount Function. " +
        error.message +
        rollback,
      tab: "gift",
    };
  }

  const metafields = [
    {
      ownerId: shopId,
      namespace: "$app:free-shipping-gift",
      key: "configuration",
      type: "json",
      value: JSON.stringify({
        enabled: Boolean(settings.enabled && settings.giftEnabled),
        giftVariantGid: settings.giftVariantGid,
        giftMinimum: settings.giftMinimum,
        currency,
      }),
    },
    {
      ownerId: installationId,
      namespace: "free_shipping",
      key: "settings",
      type: "json",
      value: JSON.stringify({
        ...settings,
        customStyleRules: parseCustomCss(settings.customCss),
      }),
    },
  ];

  if (discountId) {
    metafields.push({
      ownerId: installationId,
      namespace: "free_shipping",
      key: "gift_discount_id",
      type: "single_line_text_field",
      value: discountId,
    });
  }

  try {
    const saved = await callAdmin(
      admin,
      `mutation SaveShippingSettings(
        $metafields: [MetafieldsSetInput!]!
      ) {
        metafieldsSet(metafields: $metafields) {
          userErrors {
            message
          }
        }
      }`,
      { metafields },
    );

    checkMutation(saved.metafieldsSet);
  } catch (error) {
    let rollback = "";

    if (discountId) {
      try {
        await configureGiftDiscount(
          admin,
          discountId,
          existingGiftDiscountId
            ? previous
            : { ...settings, enabled: false },
          currency,
        );
      } catch {
        rollback =
          " Review Shopify Discounts: the gift discount could not be rolled back.";
      }
    }

    return {
      error:
        `Settings were not saved. ${error.message}${rollback}`,
      tab: "gift",
    };
  }

  return { success: true, settings };
}

const fieldStyle = {
  display: "grid",
  gap: 8,
  marginBottom: 20,
};

const inputStyle = {
  padding: 10,
  border: "1px solid #bbb",
  borderRadius: 8,
  font: "inherit",
  width: "100%",
  boxSizing: "border-box",
};

const buttonStyle = {
  padding: "10px 16px",
  background: "#172554",
  color: "white",
  border: 0,
  borderRadius: 8,
  cursor: "pointer",
  font: "inherit",
};

/* eslint-disable react/prop-types -- internal settings form components */
function Panel({ id, active, children }) {
  const isActive = active === id;

  return (
    <div
      id={`shipping-panel-${id}`}
      role="tabpanel"
      aria-labelledby={`shipping-tab-${id}`}
      aria-hidden={!isActive}
      data-fs-settings-panel={id}
      tabIndex={isActive ? 0 : -1}
      style={{
        display: isActive ? "block" : "none",
        width: "100%",
        minWidth: 0,
      }}
    >
      {children}
    </div>
  );
}

function SettingField({
  label,
  name,
  draft,
  change,
  hint,
  ...props
}) {
  return (
    <label style={fieldStyle}>
      {label}

      <input
        {...props}
        name={name}
        style={inputStyle}
        value={draft[name]}
        onChange={change}
      />

      {hint && <small>{hint}</small>}
    </label>
  );
}

/* eslint-enable react/prop-types */
export default function ShippingSettings() {
  const { settings, currency, giftProtection } = useLoaderData();
  const result = useActionData();
  const navigation = useNavigation();

  const [history, setHistory] = useState(() => createHistory(settings));
  const [savedSettings, setSavedSettings] = useState(settings);
  const draft = history.present;
  const dirty = !sameSettings(draft, savedSettings);
  const [activeTab, setActiveTab] = useState("general");
  const [clientError, setClientError] = useState(null);
  const [picking, setPicking] = useState(false);

  const formRef = useRef(null);
  const pickerRef = useRef(null);

  const saving = navigation.state !== "idle";

  const error = clientError;

  useEffect(() => {
    if (result?.success) {
      setSavedSettings(result.settings);
      setHistory((old) => ({ ...old, present: result.settings }));
      setClientError(null);
    } else if (result?.error) {
      setClientError(result);
    }
  }, [result]);

  useEffect(() => {
    if (clientError?.tab) {
      setActiveTab(clientError.tab);
    }
  }, [clientError]);

  useEffect(() => {
    if (saving || !clientError?.tab || activeTab !== clientError.tab) {
      return;
    }

    const frame = requestAnimationFrame(() => {
      if (clientError.field === "giftVariantGid") {
        pickerRef.current?.focus();
      } else {
        formRef.current?.elements
          .namedItem(clientError.field)
          ?.focus();
      }
    });

    return () => cancelAnimationFrame(frame);
  }, [clientError, activeTab, saving]);

  function change(event) {
    const { name, type, checked, value } = event.target;

    changeDraft({ [name]: type === "checkbox" ? checked : value });
  }

  function changeDraft(patch) {
    setHistory((old) => updateHistory(old, patch));
    setClientError(null);
  }

  function moveHistory(move) {
    setHistory(move);
    setClientError(null);
  }

  async function chooseGift() {
    setPicking(true);
    setClientError(null);

    try {
      if (!window.shopify?.resourcePicker) {
        throw new Error(
          "Open this app inside Shopify Admin to choose a product.",
        );
      }

      const selected = await window.shopify.resourcePicker({
        type: "variant",
        action: "select",
        multiple: false,
        filter: {
          draft: false,
          archived: false,
        },
      });

      // Cancelling preserves the previous selection.
      if (!selected?.length) return;

      const variant = selected[0];

      if (!variant?.id) {
        throw new Error("Choose a product variant.");
      }

      changeDraft({
        giftVariantGid: variant.id,
        giftVariantId: variant.id.split("/").pop(),
        giftProductTitle:
          [variant.product?.title, variant.title === "Default Title" ? "" : variant.title]
            .filter(Boolean).join(" - ") || "Selected variant",
      });
    } catch (error) {
      setClientError(
        invalid("giftVariantGid", error.message),
      );
    } finally {
      setPicking(false);
    }
  }

  function submit(event) {
    const problem = validate(draft);

    if (problem) {
      event.preventDefault();
      setClientError(problem);
    } else {
      setClientError(null);
    }
  }

  function tabKeys(event, index) {
    let next;

    if (event.key === "ArrowRight") {
      next = (index + 1) % tabs.length;
    } else if (event.key === "ArrowLeft") {
      next = (index + tabs.length - 1) % tabs.length;
    } else if (event.key === "Home") {
      next = 0;
    } else if (event.key === "End") {
      next = tabs.length - 1;
    } else {
      return;
    }

    event.preventDefault();
    setActiveTab(tabs[next][0]);

    formRef.current
      ?.querySelector(`#shipping-tab-${tabs[next][0]}`)
      ?.focus();
  }

  const fieldProps = { draft, change };

  return (
    <main
      style={{
        maxWidth: 800,
        margin: "24px auto",
        padding: "0 20px",
        fontFamily: "system-ui",
        color: "#172554",
      }}
    >
      <h1>Free shipping settings</h1>

      <p>Manage shipping, gift selection, appearance, and display location.</p>
      <p>First time setting up? <s-link href="/app/additional">Follow the setup guide.</s-link></p>

      {settings.enabled && settings.giftEnabled && giftProtection !== "active" && (
        <p role="alert" style={{ color: "#92400e" }}>
          {giftProtection === "inactive"
            ? "Free gift checkout protection is not active. Save your existing settings to enable it before testing checkout."
            : "Checkout gift protection could not be verified. Save settings to retry, and check the app permissions if this continues."}
        </p>
      )}

      {error && (
        <p role="alert" style={{ color: "#b91c1c" }}>
          {error.error}
        </p>
      )}

      {result?.success && !dirty && !error && (
        <p role="status" style={{ color: "#15803d" }}>
          Settings saved successfully.
        </p>
      )}

      <Form
        ref={formRef}
        method="post"
        noValidate
        onSubmitCapture={submit}
        style={{
          background: "#fff",
          border: "1px solid #ddd",
          borderRadius: 12,
        }}
      >
        <div
          role="tablist"
          aria-label="Shipping settings"
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            padding: 16,
            borderBottom: "1px solid #ddd",
          }}
        >
          {tabs.map(([id, label], index) => (
            <button
              key={id}
              id={`shipping-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={activeTab === id}
              aria-controls={`shipping-panel-${id}`}
              tabIndex={activeTab === id ? 0 : -1}
              onClick={() => setActiveTab(id)}
              onKeyDown={(event) => tabKeys(event, index)}
              style={{
                ...buttonStyle,
                background:
                  activeTab === id ? "#172554" : "#fff",
                color:
                  activeTab === id ? "#fff" : "#172554",
                border: "1px solid #d1d5db",
              }}
            >
              {label}
            </button>
          ))}
        </div>

        <fieldset disabled={saving || picking} style={{ border: 0, padding: 20, margin: 0, minWidth: 0 }}>
          <Panel id="general" active={activeTab}>
            <h2>General</h2>

            <label style={fieldStyle}>
              <span>
                <input
                  name="enabled"
                  type="checkbox"
                  checked={draft.enabled}
                  onChange={change}
                />{" "}
                Enable storefront widget
              </span>
            </label>

            <SettingField
              {...fieldProps}
              name="minimum"
              label={`Minimum order amount (${currency})`}
              type="number"
              min="0.01"
              max="9999999.99"
              step="0.01"
            />

            <p>
              Configure a matching free-shipping rate in Shopify Settings, under Shipping and delivery. Checkout determines actual shipping eligibility.
            </p>
          </Panel>

          <Panel id="design" active={activeTab}>
            <h2>Content & Design</h2>

            <SettingField
              {...fieldProps}
              name="belowMessage"
              label="Below-minimum message"
              maxLength={250}
              hint="Use {amount} for the amount still needed."
            />

            <SettingField
              {...fieldProps}
              name="successMessage"
              label="Success message"
              maxLength={250}
            />

            <SettingField
              {...fieldProps}
              name="iconUrl"
              label="GIF or image URL"
              type="url"
              placeholder="https://cdn.shopify.com/..."
              hint="Leave empty for the default truck icon."
            />

            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 24,
              }}
            >
              {[
                ["background", "Background"],
                ["textColor", "Text color"],
                ["barColor", "Progress bar"],
              ].map(([name, label]) => (
                <label key={name} style={fieldStyle}>
                  {label}

                  <input
                    type="color"
                    name={name}
                    value={draft[name]}
                    onChange={change}
                    style={{ width: 64, height: 40 }}
                  />
                </label>
              ))}
            </div>
            <div style={{ borderTop: "1px solid #ddd", paddingTop: 20 }}>
              <h3>Custom style (CSS)</h3>
              <label style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 14 }}>
                <input type="checkbox" name="customCssEnabled" checked={draft.customCssEnabled} onChange={change} />
                Enable custom CSS
              </label>
              <label style={fieldStyle}>
                Custom CSS
                <textarea
                  name="customCss"
                  value={draft.customCss}
                  onChange={change}
                  maxLength={CUSTOM_CSS_LIMIT}
                  rows={7}
                  spellCheck={false}
                  placeholder={".fs-card { border-radius: 8px; padding: 12px; }\n.fs-message { font-size: 16px; }\n.fs-track { height: 12px; }"}
                  style={{ ...inputStyle, fontFamily: "monospace", resize: "vertical", minHeight: 120 }}
                />
                <small>Styles apply only to the shipping widget after saving. Disable custom CSS to restore default styling without deleting your code.</small>
                <small>{draft.customCss.length} / {CUSTOM_CSS_LIMIT} characters</small>
              </label>
              <details style={{ marginBottom: 12 }}>
                <summary>Supported CSS selectors and examples</summary>
                <p>Use appearance properties such as colors, borders, spacing, typography and shadows. Global selectors, media queries, external URLs and !important are not supported.</p>
                <pre style={{ whiteSpace: "pre-wrap", overflowWrap: "anywhere", padding: 12, background: "#f3f4f6", borderRadius: 8 }}>
                  {".fs-card { border-radius: 8px; padding: 12px; }\n.fs-message { font-size: 16px; }\n.fs-track { height: 12px; }\n.fs-fill { background: #f59e0b; }"}
                </pre>
                <small>Selectors: .fs-card, .fs-content, .fs-message, .fs-icon, .fs-icon img, .fs-track, .fs-fill, .fs-milestones, .fs-milestones li, .fs-dot, .fs-gift-note.</small>
              </details>
            </div>
          </Panel>

          <Panel id="gift" active={activeTab}>
            <h2>Free Gift</h2>

            {settings.enabled && settings.giftEnabled && giftProtection === "active" && (
              <p role="status" style={{ color: "#15803d" }}>Checkout gift protection is active.</p>
            )}

            <label style={fieldStyle}>
              <span>
                <input
                  name="giftEnabled"
                  type="checkbox"
                  checked={draft.giftEnabled}
                  onChange={change}
                />{" "}
                Enable automatic free gift
              </span>
            </label>

            <div hidden={!draft.giftEnabled}>
              <SettingField
                {...fieldProps}
                name="giftMinimum"
                label={`Gift minimum amount (${currency})`}
                type="number"
                min="0.01"
                max="9999999.99"
                step="0.01"
                hint="Must be greater than the shipping minimum."
              />

              <input
                type="hidden"
                name="giftVariantGid"
                value={draft.giftVariantGid}
              />

              <div
                style={{
                  padding: 16,
                  border: "1px solid #ddd",
                  borderRadius: 8,
                  marginBottom: 20,
                }}
              >
                <p>
                  <strong>Selected gift:</strong>{" "}
                  {draft.giftProductTitle || "No product selected"}
                </p>

                <button
                  ref={pickerRef}
                  type="button"
                  disabled={picking || saving}
                  onClick={chooseGift}
                  style={buttonStyle}
                >
                  {picking
                    ? "Opening picker…"
                    : draft.giftVariantGid
                      ? "Change gift product"
                      : "Choose gift product"}
                </button>

                {draft.giftVariantGid && (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => {
                      changeDraft({
                        giftVariantGid: "",
                        giftVariantId: "",
                        giftProductTitle: "",
                      });
                    }}
                    style={{
                      marginLeft: 12,
                      padding: 10,
                    }}
                  >
                    Clear selection
                  </button>
                )}
              </div>

              <p style={{ color: "#64748b", fontSize: 14 }}>
                Choose an active, stocked product variant published to the Online Store. Saving enables the gift discount and checkout protection. Enable the theme app embed to add gifts automatically.
              </p>
            </div>

            <label style={fieldStyle}>
              <span>
                <input
                  type="checkbox"
                  name="celebrationEnabled"
                  checked={draft.celebrationEnabled}
                  onChange={change}
                />{" "}
                Enable confetti when rewards unlock
              </span>
            </label>
          </Panel>

          <Panel id="display" active={activeTab}>
            <h2>Display</h2>

            <label style={fieldStyle}>
              Layout width

              <select
                name="layoutWidth"
                value={draft.layoutWidth || "container"}
                onChange={change}
                style={inputStyle}
              >
                <option value="container">Container</option>
                <option value="full-width">Full width</option>
              </select>

              <small>
                Container centers the content. Full width fills the
                available page, screen, or drawer width.
              </small>
            </label>

            <label style={fieldStyle}>
              Display location

              <select
                name="displayLocation"
                value={draft.displayLocation}
                onChange={change}
                style={inputStyle}
              >
                {displayLocations.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <div hidden={draft.displayLocation !== "cart-drawer"}>
              <SettingField
                {...fieldProps}
                name="drawerSelector"
                label="Cart drawer CSS selector"
                maxLength={200}
                hint="Enter your theme's visible drawer content selector."
              />
            </div>

            <p>
              Header and footer scroll with the page. Fixed layouts stay
              in the selected corner.
            </p>
          </Panel>
        </fieldset>

        <div
          style={{
            position: "sticky",
            bottom: 0,
            padding: "14px 20px",
            background: "#fff",
            borderTop: "1px solid #ddd",
            borderRadius: "0 0 12px 12px",
            zIndex: 2,
            display: "flex",
            flexWrap: "wrap",
            alignItems: "center",
            gap: 8,
          }}
        >
          <button
            type="submit"
            disabled={saving || picking}
            style={buttonStyle}
          >
            {saving ? "Saving…" : "Save all settings"}
          </button>
          {[
            ["Undo", undoHistory, !history.past.length],
            ["Redo", redoHistory, !history.future.length],
          ].map(([label, move, unavailable]) => (
            <button
              key={label}
              type="button"
              disabled={saving || picking || unavailable}
              onClick={() => moveHistory(move)}
              style={{
                ...buttonStyle,
                background: "#fff",
                color: "#172554",
                border: "1px solid #d1d5db",
                opacity: saving || picking || unavailable ? 0.45 : 1,
                cursor: saving || picking || unavailable ? "not-allowed" : "pointer",
              }}
            >
              {label}
            </button>
          ))}
          <small role="status" style={{ color: dirty ? "#92400e" : "#64748b" }}>
            {dirty ? "Unsaved changes" : "No unsaved changes"}
          </small>
        </div>
      </Form>
    </main>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (args) => boundary.headers(args);
