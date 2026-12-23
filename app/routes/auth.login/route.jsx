import { redirect } from "react-router";

// Public installations start on Shopify-owned surfaces, not a manual shop form.
export const loader = () => redirect("/");
export const action = () => redirect("/");
