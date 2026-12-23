# Free shipping bar — release and App Store submission

## App behavior

- Merchants configure a progress bar, minimum order amount, messages, styles, icon, and placement. The app does **not** create shipping rates; merchants must configure an equivalent free-shipping rate in Shopify Shipping and delivery. Actual rates depend on the checkout's shipping destination and cart.
- The optional gift automation requires an available, active, published, one-time-purchase variant and a gift minimum above the shipping minimum. Eligibility uses the subtotal before discounts, excludes marked promotional gift lines, and uses the store currency. The gift discount applies to one marked line only. An ordinary purchase of the same variant counts toward eligibility.
- Enable the app embed in the Theme Editor after saving settings. Gift automation requires the embed to be active. Other presentment currencies are not supported; the widget deliberately hides the offer instead of showing misleading amounts.

## Local verification

Run from the existing project root:

```powershell
npm run lint
npm run typecheck
npm test
npm run test:webhooks
npm run test:functions:wasm
shopify app config validate --no-input
shopify app security check --no-input
```

The webhook smoke test uses an isolated fake SQLite database under `.cache`, fake keys and synthetic HMAC-signed requests. It never contacts a real shop. The two Function logic test suites validate fixture inputs and outputs against the included Shopify Function schemas and test the JavaScript implementation. Storefront logic tests use a simulated cart and section renderer rather than a real theme. The gift validation service tests mock the Admin GraphQL responses to verify rule discovery, activation, duplicate prevention, and error handling. The WASM integration test also builds and executes Functions using the Shopify Function Runner; it requires CLI/network access.

## Release verification still required

1. Use a **separate development app configuration** and development store to verify fresh install, permissions, reauthorization, and uninstall/reinstall. The existing ignored `shopify.app.local.toml` points to the same Shopify client ID as production and can update app URLs automatically. Do not run development tunneling against the production app.
2. Confirm the production service is healthy over HTTPS with reliable uptime, a persistent session database, and valid Shopify credentials. The current storage is SQLite; use a persistent disk and a single instance, or migrate to a production database before scaling. Never use ephemeral disk for production sessions. Configure a fixed outbound IP and enforce its allowlist in Shopify Developer Dashboard, as required for public app Admin API calls.
3. Set deployment environment variables `SHOPIFY_API_KEY`, `SHOPIFY_API_SECRET`, `SHOPIFY_APP_URL`, `DATABASE_URL`, and `SCOPES=read_products,write_discounts,write_validations`. Use the actual production domain configured in `shopify.app.toml`. Do not commit secrets. Run `npm run setup` / Prisma migrations before startup. The app enables expiring offline access tokens; ensure old installed sessions refresh or reauthorize successfully.
4. Run `npm audit` using a working registry connection, address reachable production advisories, and complete Shopify's security agent checks. Do not treat the deterministic scan as approval.
5. Verify all tests in a real development store before production rollout. When ready, deploy the web application to its host and run the Shopify extension/config deployment **only against the intended app** using `shopify app deploy`. Verify the released version in Developer Dashboard. The Shopify CLI deployment alone does not deploy the hosted web server.
6. Verify the three signed mandatory compliance callbacks against the **deployed** URL; invalid HMAC must return 401 and valid requests must return a 2xx. The app does not store customer or order records. Shop redaction removes local shop sessions. Keep an operational privacy process if any additional data stores, logs, or processors are introduced.
7. Review the app name for uniqueness, configure listing visibility, icon, contact/support URL and email, privacy policy URL, accurate pricing, app listing copy, screenshots, reviewer instructions, and a short end-to-end screencast. If charging merchants, configure Shopify-approved billing/pricing before advertising paid features. Do not advertise automatic Shopify shipping-rate creation or unsupported currencies.

## Reviewer / development store QA

- Install app from Shopify, verify embedded admin opens directly on Shipping settings; no manual shop login.
- Save the minimum, messages, colors and each placement. Verify invalid inputs, persistence after reload, theme embed activation link, and responsive layout on mobile and desktop.
- Configure a matching shipping rate in the test store, then test below, exactly at and above the shipping threshold. Verify Shopify's real checkout rate, not just the progress message.
- Enable an eligible gift, save, and verify a single app discount and checkout validation are enabled. Test below, at and above the gift threshold.
- For existing installations, verify the Free Gift tab reports active checkout protection after saving. If inactive or unverified, do not submit until the updated Function and configuration are released and the merchant's installed app has `write_validations` access. Check Shopify Settings → Checkout → Checkout rules for the app's enabled rule.
- On the WNS Custom Work test store, repeat the $300 gift threshold quantity-change test. Verify the cart rows, subtotal and header cart badge immediately after the gift is added or removed. The widget requests updated theme sections and falls back to an immediate automatic reload on cart pages with missing or unsupported sections. Test the cart drawer separately; custom themes may need additional integration. Never rely on a manual refresh to hide paid promotional items.
- Test paid purchases of the same variant, quantity changes, removing qualifying items, changing the gift selection, out-of-stock gifts, conflicting discount, alternate currencies, subscription plans, duplicate gift lines, disabling and re-enabling the gift, direct checkout and accelerated checkout. Confirm no unintended paid gift remains and ordinary carts can check out.
- Verify theme embed on a cart page, cart drawer, header, footer and all fixed positions. Verify theme editor preview does not modify actual carts. Disable the offer while keeping the embed active, then verify promotional gifts are removed. Test uninstall and confirm the app is no longer rendering; reinstall and verify configuration behaves as expected.
- Verify webhook redaction and uninstall are idempotent and only affect the relevant store. Check production application logs for errors without exposing tokens or personal data.

## Official reference links

- https://shopify.dev/docs/apps/launch/shopify-app-store/app-store-requirements
- https://shopify.dev/docs/apps/launch/app-store-review/pass-app-review
- https://shopify.dev/docs/apps/launch/app-store-review/submit-app-for-review
- https://shopify.dev/docs/apps/build/compliance/privacy-law-compliance
- https://shopify.dev/docs/apps/build/ai-toolkit
