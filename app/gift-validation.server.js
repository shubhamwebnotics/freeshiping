const handle = "free-gift-checkout-validation";

export async function callAdmin(admin, query, variables = {}) {
  const response = await admin.graphql(query, { variables });
  const result = await response.json();
  if (result.errors?.length) {
    throw new Error(result.errors.map((item) => item.message).join("; "));
  }
  return result.data;
}

export function checkMutation(payload) {
  if (!payload) throw new Error("Shopify returned an empty response.");
  if (payload.userErrors?.length) {
    throw new Error(payload.userErrors.map((item) => item.message).join("; "));
  }
  return payload;
}

// Only reuse a rule belonging to this app's function. A rule belonging to
// another app must never be modified, even if its title or handle matches.
export async function findGiftValidation(admin, appKey) {
  if (!appKey) throw new Error("Shopify app identity is unavailable.");
  let after = null;
  let disabled = null;
  const visited = new Set();
  do {
    const data = await callAdmin(admin, `query GiftValidations($after: String) {
      validations(first: 50, after: $after) {
        nodes { id enabled shopifyFunction { appKey handle } }
        pageInfo { hasNextPage endCursor }
      }
    }`, { after });
    const connection = data?.validations;
    if (!connection?.nodes || !connection.pageInfo) {
      throw new Error("Shopify did not return checkout validation rules.");
    }
    for (const node of connection.nodes) {
      if (node.shopifyFunction?.appKey !== appKey || node.shopifyFunction?.handle !== handle) continue;
      if (node.enabled) return node;
      disabled ||= node;
    }
    after = connection.pageInfo.hasNextPage ? connection.pageInfo.endCursor : null;
    if (connection.pageInfo.hasNextPage && (!after || visited.has(after))) {
      throw new Error("Shopify returned incomplete checkout validation pagination.");
    }
    if (after) visited.add(after);
  } while (after);
  return disabled;
}

export async function ensureGiftValidation(admin, appKey) {
  const existing = await findGiftValidation(admin, appKey);
  if (existing?.enabled) return existing;

  const validation = {
    title: "Free shipping bar - gift protection",
    enable: true,
    // Function runtime errors must not prevent otherwise ordinary checkouts.
    blockOnFailure: false,
  };
  const data = existing
    ? await callAdmin(admin, `mutation EnableGiftValidation($id: ID!, $validation: ValidationUpdateInput!) {
        validationUpdate(id: $id, validation: $validation) {
          validation { id enabled }
          userErrors { field message }
        }
      }`, { id: existing.id, validation })
    : await callAdmin(admin, `mutation CreateGiftValidation($validation: ValidationCreateInput!) {
        validationCreate(validation: $validation) {
          validation { id enabled }
          userErrors { field message }
        }
      }`, { validation: { ...validation, functionHandle: handle } });
  const result = checkMutation(data?.[existing ? "validationUpdate" : "validationCreate"]).validation;
  if (!result?.id || !result.enabled) {
    throw new Error("Checkout gift protection was not enabled.");
  }
  return result;
}
