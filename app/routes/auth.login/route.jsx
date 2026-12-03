import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { useActionData, useLoaderData } from "react-router";
import { login } from "../../shopify.server";
import { loginErrorMessage } from "./error.server";

export const loader = async ({ request }) => {
  const errors = loginErrorMessage(await login(request));
  return { errors };
};

export const action = async ({ request }) => {
  const errors = loginErrorMessage(await login(request));
  return { errors };
};

export default function Auth() {
  const loaderData = useLoaderData();
  const actionData = useActionData();
  const errors = (actionData || loaderData)?.errors;

  return (
    <AppProvider embedded={false}>
      <main
        style={{
          maxWidth: 420,
          margin: "48px auto",
          padding: 24,
          fontFamily: "system-ui",
        }}
      >
        <h1>Log in to Free shipping bar</h1>

        <form method="post" action="/auth/login" target="_top">
          <label htmlFor="shop">Shop domain</label>

          <input
            id="shop"
            name="shop"
            type="text"
            placeholder="your-store.myshopify.com"
            autoComplete="on"
            required
            aria-describedby={errors?.shop ? "shop-error" : undefined}
            style={{
              display: "block",
              boxSizing: "border-box",
              width: "100%",
              margin: "8px 0 16px",
              padding: 12,
            }}
          />

          {errors?.shop && (
            <p id="shop-error" role="alert">
              {errors.shop}
            </p>
          )}

          <button type="submit" style={{ padding: "10px 20px" }}>
            Log in
          </button>
        </form>
      </main>
    </AppProvider>
  );
}