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
  const simulated = { ...order, paidAt: undefined, simulatedAt: order.paidAt };
  const options = (page, stripe) =>
    page.route(api + "/checkout/options", (r) =>
      r.fulfill({ headers, json: { stripe, simulation: true } }),
    );
  async function checkout(page) {
    await page.goto("./");
    await button(page, "Open bag").click();
    await button(page, "Go to checkout").click();
  }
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
    await options(page, true);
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
    await button(page, "Go to checkout").click();
    await button(page, "Back to bag").click();
    expect(payloads).toEqual([]);
    await button(page, "Go to checkout").click();
    await page.getByRole("radio", { name: "Simulate a decline" }).click();
    await button(page, "Pay $149.99 in test mode").click();
    await expect(page.getByText(/Test card declined/)).toBeVisible();
    await page.getByRole("radio", { name: /Visa/ }).click();
    await button(page, "Pay $149.99 in test mode").click();
    await expect(page.getByText("Test payment confirmed")).toBeVisible();
    await expect(page.getByText("Stripe test payment", { exact: true })).toBeVisible();
    expect(payloads).toEqual([
      { revision: 7, card: "decline" },
      { revision: 7, card: "visa" },
    ]);
  });

  for (const available of [true, false]) {
    test(
      "simulated checkout saves a labeled receipt with Stripe " +
        (available ? "available" : "offline"),
      async ({ page }) => {
        await options(page, available);
        const payloads = [];
        let payments = 0;
        await page.route(api + "/checkout", (r) => {
          payments++;
          return r.abort();
        });
        await page.route(api + "/checkout/simulate", (r) => {
          payloads.push(r.request().postDataJSON());
          return r.fulfill({ headers, json: { order: simulated } });
        });
        await page.route(api + "/checkout/" + id, (r) =>
          r.fulfill({ headers, json: { order: simulated } }),
        );
        await page.route(api + "/checkout/orders", (r) =>
          r.fulfill({
            headers,
            json: { orders: [simulated, { ...order, id: "1123456789abcdef01234568" }] },
          }),
        );
        await checkout(page);
        const choice = page.getByRole("radio", { name: "Simulated", exact: true });
        if (available) {
          await expect(page.getByRole("radio", { name: "Stripe test" })).toBeChecked();
          await expect(page.getByRole("radio", { name: /Visa/ })).toBeVisible();
          await choice.click();
        } else {
          await expect(page.getByText(/Stripe test payments are unavailable/)).toBeVisible();
          await expect(page.getByRole("radio", { name: "Stripe test" })).toBeDisabled();
        }
        await expect(choice).toBeChecked();
        await expect(page.getByRole("radio", { name: /Visa/ })).toHaveCount(0);
        expect(payloads).toEqual([]);
        await button(page, "Place demo order · $149.99").click();
        await expect(page.getByText("Demo order saved")).toBeVisible();
        await expect(page.getByText("Simulated · No payment")).toBeVisible();
        await expect(page.getByText("Test payment confirmed")).toHaveCount(0);
        expect(payloads).toEqual([{ revision: 7 }]);
        expect(payments).toBe(0);
        await button(page, "Continue shopping").click();
        await button(page, "Orders").click();
        await expect(page.getByText("Simulated · No payment")).toBeVisible();
        await expect(page.getByText("Stripe test payment", { exact: true })).toBeVisible();
      },
    );
  }

  test("Stripe expiring during checkout requires an explicit demo submission", async ({ page }) => {
    await options(page, true);
    let simulations = 0;
    await page.route(api + "/checkout", (r) =>
      r.fulfill({ status: 503, headers, json: { code: "stripe_unavailable" } }),
    );
    await page.route(api + "/checkout/simulate", (r) => {
      simulations++;
      return r.fulfill({ headers, json: { order: simulated } });
    });
    await page.route(api + "/checkout/" + id, (r) =>
      r.fulfill({ headers, json: { order: simulated } }),
    );
    await checkout(page);
    await button(page, "Pay $149.99 in test mode").click();
    await expect(page.getByText(/No payment was confirmed/)).toBeVisible();
    expect(simulations).toBe(0);
    await button(page, "Place demo order · $149.99").click();
    await expect(page.getByText("Demo order saved")).toBeVisible();
    expect(simulations).toBe(1);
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
