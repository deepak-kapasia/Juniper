const { test, expect } = require("@playwright/test");

const api = process.env.EXPO_PUBLIC_CATALOG_URL;
const pk = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
const button = (page, name) => page.getByRole("button", { name, exact: true });

// Browser fixtures are local to the exported test page. No real account or Stripe request.
if (process.env.TEST_PAGES === "1" && api && pk) {
  const host = Buffer.from(pk.split("_")[2], "base64").toString().slice(0, -1);
  const headers = { "Access-Control-Allow-Origin": "*" };
  const id = "0123456789abcdef01234567";
  const order = {
    id,
    amount: 14999,
    paidAt: "2026-01-10T00:00:00Z",
    items: [{ product: "1", name: "Wireless Bluetooth Headphones", quantity: 1, cents: 14999 }],
  };
  test.beforeEach(async ({ page }) => {
    await page.route("https://images.unsplash.com/**", (r) => r.abort());
    await page.route("https://" + host + "/npm/**", (r) =>
      r.fulfill({
        headers,
        contentType: "application/javascript",
        body: r.request().url().includes("clerk-js")
          ? 'window.Clerk={load:async()=>{},addListener:()=>()=>{},session:{id:"local",status:"active",getToken:async()=>"local-fixture"}}'
          : "",
      }),
    );
    await page.route(api + "/products/catalog**", (r) => r.abort());
    await page.route(api + "/cart", (r) =>
      r.fulfill({
        headers,
        json: {
          revision: 7,
          items: [{ product: require("../.pages/E-commerce-App/catalog.json")[0], quantity: 1 }],
        },
      }),
    );
  });

  test("review, cancel, decline and retry with Stripe test methods", async ({ page }) => {
    const payloads = [];
    await page.route(api + "/checkout", (r) => {
      const payload = r.request().postDataJSON();
      payloads.push(payload);
      return payload.card === "decline"
        ? r.fulfill({ status: 402, headers, json: { error: "Declined" } })
        : r.fulfill({ headers, json: { order } });
    });
    await page.route(api + "/checkout/" + id, (r) => r.fulfill({ headers, json: { order } }));
    await page.goto("./");
    await expect(button(page, "Orders")).toBeVisible();
    await button(page, "Open bag").click();
    await button(page, "Check out with Stripe").click();
    await button(page, "Back to bag").click();
    expect(payloads).toEqual([]);
    await button(page, "Check out with Stripe").click();
    await page.getByRole("radio", { name: "Simulate a decline" }).click();
    await button(page, "Pay $149.99 in test mode").click();
    await expect(page.getByText(/Test card declined/)).toBeVisible();
    await page.getByRole("radio", { name: /Visa/ }).click();
    await button(page, "Pay $149.99 in test mode").click();
    await expect(page.getByText("Test payment confirmed")).toBeVisible();
    expect(payloads).toEqual([
      { revision: 7, card: "decline" },
      { revision: 7, card: "visa" },
    ]);
  });

  test("only a verified order shows a receipt and appears in order history", async ({ page }) => {
    let paid = false;
    await page.route(api + "/checkout/" + id, (r) =>
      r.fulfill({ headers, status: paid ? 200 : 202, json: paid ? { order } : { pending: true } }),
    );
    await page.route(api + "/checkout/orders", (r) =>
      r.fulfill({ headers, json: { orders: [order] } }),
    );
    await page.goto("./?order=" + id);
    await expect(page.getByText(/Payment hasn’t been confirmed/)).toBeVisible();
    await expect(page.getByText("Test payment confirmed")).toHaveCount(0);
    paid = true;
    await button(page, "Check again").click();
    await expect(page.getByText("Test payment confirmed")).toBeVisible();
    await button(page, "Continue shopping").click();
    await expect(page).not.toHaveURL(/order=/);
    await button(page, "Orders").click();
    await expect(page.getByText("#01234567")).toBeVisible();
  });
}
