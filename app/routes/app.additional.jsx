import { useLoaderData } from "react-router";
import { authenticate } from "../shopify.server";

/* global process */

export const loader = async ({ request }) => {
  const { session } = await authenticate.admin(request);
  const editor = new URL(`https://${session.shop}/admin/themes/current/editor`);
  editor.searchParams.set("context", "apps");
  editor.searchParams.set("activateAppId", `${process.env.SHOPIFY_API_KEY}/free-shipping`);
  return { editorUrl: editor.toString() };
};

export default function SetupGuide() {
  const { editorUrl } = useLoaderData();
  return (
    <s-page heading="Setup guide">
      <s-section heading="1. Configure the offer">
        <s-paragraph>Open Free shipping, enter the minimum order amount in your store currency, and save the settings.</s-paragraph>
        <s-link href="/app/shipping">Open free shipping settings</s-link>
      </s-section>
      <s-section heading="2. Set up shipping rates">
        <s-paragraph>In Shopify Settings, open Shipping and delivery and configure a matching free-shipping rate for each eligible shipping zone. The progress bar does not create shipping rates. Checkout determines the actual shipping eligibility.</s-paragraph>
      </s-section>
      <s-section heading="3. Enable the storefront bar">
        <s-paragraph>Open your theme editor, enable the Free shipping bar app embed, and save the theme. Preview the configured location on desktop and mobile.</s-paragraph>
        <s-link href={editorUrl} target="_blank">Enable app embed in theme editor</s-link>
      </s-section>
      <s-section heading="4. Optional free gift">
        <s-paragraph>Choose one active product variant published to the Online Store, set a gift minimum higher than the shipping minimum, and save. The offer applies to your store currency.</s-paragraph>
        <s-paragraph>Saving an enabled gift offer activates the checkout gift-protection rule for this app. Confirm the active status on the Free Gift tab, then test the cart and checkout above and below the gift threshold.</s-paragraph>
      </s-section>
      <s-section heading="Disable the offer">
        <s-paragraph>Disable the storefront widget or gift in the app settings and save. Keep the app embed enabled while testing removal of existing promotional gifts. To remove the widget from the theme, disable its app embed.</s-paragraph>
      </s-section>
    </s-page>
  );
}
