import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }) => {
  // The Shopify SDK checks the HMAC before returning any webhook data.
  const { topic, shop } = await authenticate.webhook(request);

  switch (topic) {
    case "CUSTOMERS_DATA_REQUEST":
    case "CUSTOMERS_REDACT":
      // This app stores no buyer records or orders. Its only local model
      // contains merchant Shopify authentication sessions.
      break;
    case "SHOP_REDACT":
      await db.session.deleteMany({ where: { shop } });
      break;
    default:
      return new Response(null, { status: 400 });
  }

  return new Response(null, { status: 200 });
};
