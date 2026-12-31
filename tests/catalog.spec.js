const { test, expect } = require("@playwright/test");

const button = (page, name) => page.getByRole("button", { name, exact: true });
const headphones = "Wireless Bluetooth Headphones";
const pages = process.env.TEST_PAGES === "1";
const remote = pages && process.env.EXPO_PUBLIC_CATALOG_URL;
const catalogRoute = remote && remote + "/products/catalog**";

test.beforeEach(async ({ page }) => {
  // No remote images are needed to exercise the catalog interactions.
  await page.route("https://images.unsplash.com/**", (route) => route.abort());
  // Verify the bundled fallback without depending on Render in CI.
  if (remote) await page.route(catalogRoute, (route) => route.abort());
  const resources = [];
  page.on("response", (res) => {
    if (res.ok()) resources.push(new URL(res.url()).pathname);
  });
  await page.goto("./");
  await expect(button(page, headphones)).toBeVisible();
  if (pages) {
    expect(resources).toContain("/E-commerce-App/catalog.json");
    await expect
      .poll(() =>
        resources.some((path) => path.startsWith("/E-commerce-App/assets/") && path.endsWith(".ttf")),
      )
      .toBe(true);
  }
});

test("search debounces, composes with categories and recovers from empty results", async ({ page }) => {
  const queries = [];
  page.on("request", (req) => {
    const term = new URL(req.url()).searchParams.get("q");
    if (term) queries.push(term);
  });
  const search = page.getByLabel("Search products");
  await search.pressSequentially("bluetooth", { delay: 15 });
  await expect(page.getByText("2 items")).toBeVisible();
  expect(queries).toEqual(pages && !remote ? [] : ["bluetooth"]);
  await button(page, "Fashion").click();
  await expect(page.getByText("No matching products")).toBeVisible();
  await button(page, "Reset search and filters").click();
  await expect(search).toHaveValue("");
  await expect(button(page, headphones)).toBeVisible();
});

test("rejects reversed prices and applies sorting, price and availability together", async ({
  page,
}) => {
  await button(page, "Sort and filter").click();
  await page.getByText("Price, low to high").click();
  await page.getByLabel("Minimum price").fill("110");
  await page.getByLabel("Maximum price").fill("100");
  await expect(button(page, "Apply filters")).toBeDisabled();
  await page.getByLabel("Minimum price").fill("30");
  await page.getByLabel("In stock only").click();
  await button(page, "Apply filters").click();
  await expect(page.getByText("4 items")).toBeVisible();
  await expect(page.getByText("Sold out")).toHaveCount(0);
  await expect(page.getByText(/^\$\d+\.\d\d$/)).toHaveText(["$39.99", "$49.99", "$79.99", "$89.99"]);
  await button(page, "Clear all").click();
  await expect(page.getByText("10 items")).toBeVisible();
});

test("loads more, opens details, saves a product and updates the sample bag", async ({ page }) => {
  await button(page, "Load more").click();
  await expect(button(page, "Mechanical Keyboard RGB")).toBeVisible();
  await expect(button(page, "Load more")).toHaveCount(0);
  await button(page, "Save " + headphones).click();
  await button(page, "Saved items").click();
  await expect(button(page, "Add saved item to bag " + headphones)).toBeVisible();
  await button(page, "Close").click();
  await button(page, headphones).click();
  await button(page, "Add to bag").click();
  await button(page, "Add one " + headphones).click();
  await expect(page.getByText("$299.98").last()).toBeVisible();
  await button(page, "Remove one " + headphones).click();
  await button(page, "Remove one " + headphones).click();
  await expect(page.getByText("Your bag is empty.")).toBeVisible();
});

if (remote) {
  test("Pages uses the API when it recovers after a cold start", async ({ page }) => {
    const [product] = require("../.pages/E-commerce-App/catalog.json");
    await page.route(catalogRoute, (route) =>
      route.fulfill({
        headers: { "Access-Control-Allow-Origin": "*" },
        json: {
          items: [{ ...product, name: "Live headphones" }],
          categories: [product.category],
          total: 1,
          nextPage: null,
        },
      }),
    );
    await page.getByLabel("Search products").fill("Live headphones");
    await expect(button(page, "Live headphones")).toBeVisible();
    await expect(button(page, headphones)).toHaveCount(0);
  });
}

test("a guest bag survives refresh, including quantity changes and removal", async ({ page }) => {
  await button(page, "Add " + headphones + " to bag").click();
  await button(page, "Add one " + headphones).click();
  await page.reload();
  await button(page, "Open bag").click();
  await expect(page.getByText("$299.98").last()).toBeVisible();
  await button(page, "Remove one " + headphones).click();
  await button(page, "Remove one " + headphones).click();
  await page.reload();
  await button(page, "Open bag").click();
  await expect(page.getByText("Your bag is empty.")).toBeVisible();
});
