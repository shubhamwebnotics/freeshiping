/* Local functional test: never connects to a real shop or database. */
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { createRequestHandler } from "react-router";

const directory = path.resolve(".cache");
fs.mkdirSync(directory, { recursive: true });
const database = path.join(directory, `webhook-smoke-${randomUUID()}.sqlite`);
Object.assign(process.env, {
  DATABASE_URL: `file:${database.replaceAll("\\", "/")}`,
  SHOPIFY_API_KEY: "test-api-key",
  SHOPIFY_API_SECRET: "local-test-secret",
  SHOPIFY_APP_URL: "https://test-app.example.com",
  SCOPES: "read_products,write_discounts,write_validations",
  NODE_ENV: "production",
});
const migration = spawnSync(process.execPath, ["node_modules/prisma/build/index.js", "migrate", "deploy"], { stdio: "inherit" });
assert.equal(migration.status, 0, "Test database migration failed");
const { PrismaClient } = await import("@prisma/client");
const db = new PrismaClient();
const shop = "test-shop.myshopify.com";
const otherShop = "another-test-shop.myshopify.com";
try {
  await db.session.createMany({ data: [
    { id: "dummy-session-a", shop, state: "test", accessToken: "dummy" },
    { id: "dummy-session-b", shop: otherShop, state: "test", accessToken: "dummy" },
  ] });
  const build = await import("../build/server/index.js");
  const handler = createRequestHandler(build, "production");
  const appUrl = process.env.SHOPIFY_APP_URL;
  const body = JSON.stringify({ shop_domain: shop, shop_id: 123456789 });
  for (const topic of ["customers/data_request", "customers/redact", "shop/redact", "app/uninstalled"]) {
    const uri = topic === "app/uninstalled" ? "/webhooks/app/uninstalled" : "/webhooks/compliance";
    for (const valid of [false, true]) {
      const hmac = createHmac("sha256", valid ? process.env.SHOPIFY_API_SECRET : "wrong-secret").update(body).digest("base64");
      const response = await handler(new Request(appUrl + uri, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-Shopify-Hmac-Sha256": hmac,
          "X-Shopify-Topic": topic,
          "X-Shopify-Shop-Domain": shop,
          "X-Shopify-API-Version": "2026-10",
          "X-Shopify-Webhook-Id": randomUUID(),
        },
        body,
      }));
      assert.equal(response.status, valid ? 200 : 401);
      console.log(`${topic} ${valid ? "valid" : "invalid"} HMAC: ${response.status}`);
      if (topic === "shop/redact") {
        assert.equal(await db.session.count({ where: { shop } }), valid ? 0 : 1);
        assert.equal(await db.session.count({ where: { shop: otherShop } }), 1);
      }
    }
  }
  assert.equal(await db.session.count({ where: { shop } }), 0);
  assert.equal(await db.session.count({ where: { shop: otherShop } }), 1);
  const landing = await handler(new Request(appUrl + "/"));
  assert.equal(landing.status, 200);
  const html = await landing.text();
  assert.ok(html.includes("Free shipping bar") && !html.includes("Shop domain"));
  console.log("Landing page and tenant-scoped deletion passed.");
} finally {
  await db.$disconnect();
  // The generated DB is ignored by Git. It contains only fake test records.
}
