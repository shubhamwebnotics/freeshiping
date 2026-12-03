import { authenticate } from "../shopify.server";
import { boundary } from "@shopify/shopify-app-react-router/server";

export async function loader({ request }) {
  await authenticate.admin(request);
  return null;
}

export default function ShippingSettings() {
  return (
    <s-page heading="Free shipping settings">
      <s-section heading="Your settings page is working">
        <s-paragraph>
          Configure your minimum order amount, messages, GIF icon,
          and progress bar here.
        </s-paragraph>
      </s-section>
    </s-page>
  );
}

export const headers = (headersArgs) => boundary.headers(headersArgs);