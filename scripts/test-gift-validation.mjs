import assert from "node:assert/strict";
import test from "node:test";
import { ensureGiftValidation, findGiftValidation } from "../app/gift-validation.server.js";

const appKey = "test-app-key";
const functionHandle = "free-gift-checkout-validation";
const rule = (id, enabled, key = appKey) => ({ id, enabled,
  shopifyFunction: { appKey: key, handle: functionHandle } });
const page = (nodes, endCursor = null) => ({ data: { validations: { nodes,
  pageInfo: { hasNextPage: Boolean(endCursor), endCursor } } } });
const response = (mutation, validation, userErrors = []) => ({ data: { [mutation]: { validation, userErrors } } });
function mockedAdmin(...responses) {
  const calls = [];
  return { calls, async graphql(query, { variables }) {
    calls.push({ query, variables });
    assert.ok(responses.length, `Unexpected GraphQL request: ${query}`);
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return { json: async () => next };
  } };
}

test("reuses an already active rule without modifying it", async () => {
  const active = rule("active", true);
  const admin = mockedAdmin(page([active]));
  assert.equal(await ensureGiftValidation(admin, appKey), active);
  assert.equal(admin.calls.length, 1);
});

test("enables an existing disabled rule instead of creating a duplicate", async () => {
  const admin = mockedAdmin(page([rule("inactive", false)]), response("validationUpdate", { id: "inactive", enabled: true }));
  assert.equal((await ensureGiftValidation(admin, appKey)).enabled, true);
  assert.match(admin.calls[1].query, /validationUpdate/);
  assert.equal(admin.calls[1].variables.id, "inactive");
  assert.equal(admin.calls[1].variables.validation.enable, true);
  assert.equal(admin.calls[1].variables.validation.blockOnFailure, false);
});

test("creates an enabled rule when absent without touching another app's rule", async () => {
  const admin = mockedAdmin(page([rule("different-app", true, "other-key")]), response("validationCreate", { id: "created", enabled: true }));
  assert.equal((await ensureGiftValidation(admin, appKey)).id, "created");
  assert.match(admin.calls[1].query, /validationCreate/);
  assert.equal(admin.calls[1].variables.validation.functionHandle, functionHandle);
  assert.equal(admin.calls[1].variables.validation.enable, true);
});

test("finds an enabled rule on a later page, preferring it over a disabled duplicate", async () => {
  const active = rule("later-active", true);
  const admin = mockedAdmin(page([rule("disabled", false)], "next-page"), page([active]));
  assert.equal(await findGiftValidation(admin, appKey), active);
  assert.equal(admin.calls[1].variables.after, "next-page");
  assert.equal(admin.calls.length, 2);
});

test("does not create a rule when lookup fails or permissions are missing", async () => {
  const admin = mockedAdmin({ errors: [{ message: "Access denied" }] });
  await assert.rejects(ensureGiftValidation(admin, appKey), /Access denied/);
  assert.equal(admin.calls.length, 1);
});

test("does not claim checkout protection is active when a mutation fails", async () => {
  const admin = mockedAdmin(page([]), response("validationCreate", null, [{ message: "Extension not found" }]));
  await assert.rejects(ensureGiftValidation(admin, appKey), /Extension not found/);
});

test("rejects a mutation result that does not enable the rule", async () => {
  const admin = mockedAdmin(page([]), response("validationCreate", { id: "created", enabled: false }));
  await assert.rejects(ensureGiftValidation(admin, appKey), /not enabled/);
});

test("read-only status lookup returns null when no app rule exists", async () => {
  const admin = mockedAdmin(page([]));
  assert.equal(await findGiftValidation(admin, appKey), null);
  assert.equal(admin.calls.length, 1);
});

test("does not create another rule when pagination is incomplete", async () => {
  const admin = mockedAdmin({ data: { validations: { nodes: [], pageInfo: { hasNextPage: true, endCursor: null } } } });
  await assert.rejects(ensureGiftValidation(admin, appKey), /incomplete checkout validation pagination/);
  assert.equal(admin.calls.length, 1);
});
