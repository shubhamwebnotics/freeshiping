import { redirect } from "react-router";

export const loader = ({ request }) => {
  const url = new URL(request.url);
  if (url.searchParams.get("shop")) {
    return redirect(`/app${url.search}`);
  }
  return null;
};

export default function Home() {
  return (
    <main style={{ maxWidth: 640, margin: "64px auto", padding: 24, fontFamily: "system-ui" }}>
      <h1>Free shipping bar</h1>
      <p>Show customers how close they are to your free-shipping minimum and offer a qualifying free gift.</p>
      <p>To install or manage the app, open Apps in your Shopify admin.</p>
      <a href="https://admin.shopify.com/">Open Shopify admin</a>
    </main>
  );
}
