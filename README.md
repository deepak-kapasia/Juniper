# Juniper

[![Store checks](https://github.com/deepak-kapasia/E-commerce-App/actions/workflows/checks.yml/badge.svg)](https://github.com/deepak-kapasia/E-commerce-App/actions/workflows/checks.yml)

**[Open the live storefront](https://deepak-kapasia.github.io/E-commerce-App/)** · Browse as a guest or sign in with Clerk to sync your bag across devices. Try a Stripe test payment or place a simulated order. No money moves and no orders ship.

Juniper is a React Native shopping app with an Expo storefront, a React admin dashboard and a Node.js API. Search the catalog, compare products by price or rating, save favorites and manage a shopping bag.

<p>
  <img src="docs/catalog.jpg" width="31%" alt="Product grid with category filters and a saved watch" />
  <img src="docs/filters.jpg" width="31%" alt="Sorting by rating with a $150 limit and in-stock filter" />
  <img src="docs/bag.jpg" width="31%" alt="Bag with editable quantities and subtotal" />
</p>

## Try the store locally

Use Node.js 22 and npm. Run these commands from the repository root.

```sh
npm run setup
npm run demo
```

Open [the demo store](http://127.0.0.1:4173). Search for **bluetooth**, select **Fashion** to see the empty state, then reset and filter for products under $100. Save a product or add it to the bag. Select **Load more** to fetch the next page.

The demo runs the shared catalog screen through React Native Web and the same Express catalog handler against a temporary MongoDB replica set. It uses a local `mongod` when available and otherwise downloads a binary on first use. Product photos load from Unsplash. The guest bag stays in this browser. Favorites reset on refresh. The demo never connects to the configured store database and cannot create orders.

## Live demo

The [GitHub Pages storefront](https://deepak-kapasia.github.io/E-commerce-App/) queries the [Express API on Render](https://juniper-shop-api.onrender.com/api/products/catalog?limit=8) for search, filters, sorting and pagination. The [health check](https://juniper-shop-api.onrender.com/api/health) pings MongoDB Atlas. If a catalog request fails or takes more than 1.8 seconds, the browser uses a bundled copy of the sample catalog. The next query tries the API again.

The [Pages workflow](.github/workflows/pages.yml) sets `EXPO_PUBLIC_CATALOG_URL` to the public API base URL and tests the export at the repository subpath. Only the backend receives database credentials.

### Sign in and save a bag

Add a product as a guest and refresh. The guest bag stays in browser storage. Choose **Sign in** to use email or Google. The [web cart](mobile/hooks/useStorefrontCart.ts) merges guest items into the account and clears the guest copy after a successful save. For overlapping products it keeps the higher quantity. Signing out removes the account bag from view.

The [cart API](backend/src/routes/storefront-cart.js) accepts Clerk session tokens on `GET /api/cart` and `PUT /api/cart`. It checks the token against the configured issuer and storefront origin, then uses the verified Clerk user ID to find the bag in MongoDB. Each update includes the last revision, product IDs and quantities. The server checks stock and returns HTTP 409 on stale writes so another tab cannot silently overwrite a newer cart.

### Deploy the storefront API

Use a Node.js 22 web service with `backend` as its root, `npm ci --omit=dev --no-audit` as its build command and `npm run start:catalog` as its start command. Set `NODE_ENV=production` and set `CLIENT_URL` to the storefront origin without a path.

Create a dedicated Atlas database user with `readWrite` on `juniper_demo` only. Allow the service's outbound IP ranges in Atlas and store the connection string in Render's private `DB_URL` variable. The server selects `juniper_demo` and inserts missing sample products on startup. It preserves existing products. Without `DB_URL`, the API returns HTTP 503. The demo keeps admin and customer profile routes private.

For account bags, set `CLERK_ISSUER` in Render to your Clerk Frontend API origin and `EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY` in the Pages build to the matching publishable key. The web demo uses a Clerk development instance. The API retrieves its public signing keys from the issuer. Keep Clerk secret keys out of the Pages build. Without these settings, the storefront can run in guest mode.

To test the static version after setup, run `npm run build:pages`, then `python3 -m http.server 4175 --bind 127.0.0.1 --directory .pages`. Open [the static preview](http://127.0.0.1:4175/E-commerce-App/).

## Implementation highlights

| Area | Changes in Juniper |
| --- | --- |
| [React Native catalog](mobile/components/ProductsGrid.tsx) | A virtualized grid, memoized product cards, dynamic categories, a price and stock filter sheet, and empty and retry states. |
| [Query hook](mobile/hooks/useProducts.ts) | A 300 ms search debounce, cancellation of obsolete requests and TanStack Query caching per filter combination. |
| [Express and MongoDB](backend/src/controllers/catalog.controller.js) | Server-side filtering, bounded pages, compound indexes and a stable ID tie-breaker when products have identical prices or ratings. |
| [Checkout](backend/src/services/checkout.js) | Cart validation, a server-priced checkout snapshot, idempotency keys, unique payment IDs and transactional inventory updates. |
| [Verification](.github/workflows/checks.yml) | An isolated demo, MongoDB integration tests, browser tests at two screen sizes, native bundle checks and a Docker build. |

## Catalog API

`GET /api/products/catalog?q=bag&minPrice=20&maxPrice=100&inStock=true&sort=price-asc&page=1&limit=8`

The endpoint returns `items`, `total` and `nextPage`. The first page also includes `categories`. The production route requires a signed-in user. The demo exposes only the sample catalog.

- Combine a literal, case-insensitive name search with any category and inclusive USD price bounds.
- Choose `newest`, `price-asc`, `price-desc` or `rating`. The API allows up to 50 products per page.
- Offset pagination works well for this sample. Very deep pages and substring searches can still scan many records.

## Test checkout on the web

Sign in, add products to your bag and choose **Go to checkout**. Review the items and choose a method.

- **Stripe test** is selected when the sandbox is available. Choose **Visa ···· 4242** to succeed or **Simulate a decline** to try a failed payment. The server uses [Stripe test payment methods](https://docs.stripe.com/testing) without collecting card details. A decline keeps your bag intact for a retry.
- **Simulated** works even when Stripe is unavailable. Choose **Place demo order** to save an order without processing a payment. The receipt and **Orders** show **Simulated · No payment**. A failed Stripe request never places a demo order automatically.

The [checkout API](backend/src/routes/storefront-checkout.js) checks the cart revision and stock, then calculates the USD total from catalog prices. Shipping and tax are excluded. Both methods save the order and clear the matching bag in a MongoDB transaction. Test orders leave shared stock unchanged.

Stripe retries reuse the same PaymentIntent for a given bag revision. The API verifies Stripe responses and signed `payment_intent.succeeded` webhooks before marking a payment as confirmed. Simulations save a separate `simulatedAt` timestamp and leave `paidAt` empty. If a bag already has a linked Stripe attempt, check **Orders** before editing the bag to start another checkout.

Keep the Stripe test API key in `STRIPE_SECRET_KEY` and the endpoint signing secret in `STRIPE_WEBHOOK_SECRET` on Render. Configure the sandbox endpoint at `/api/checkout/webhook` for `payment_intent.succeeded`. The storefront refuses live keys. The server caches the sandbox availability check for one minute. If the sandbox expires, checkout defaults to **Simulated**. Clerk, the catalog API and MongoDB are still required.

## Native checkout and inventory

The mobile cart sends an `Idempotency-Key` to `POST /api/payment/create-intent`. A retry with the same cart and address reuses its payment attempt. The server reads product prices from MongoDB and stores the order details locally. [Stripe metadata](https://docs.stripe.com/metadata) carries a checkout reference.

The webhook verifies the original request bytes. On payment success, it checks the intent ID, amount and currency and writes the order and stock changes in one transaction. Unique indexes protect against concurrent deliveries. The app also accepts signed notifications for intents created before this change. Direct client order creation has been retired.

**Operational limit** — Stock is checked at checkout and deducted at fulfillment. Stock is not reserved during payment. If another buyer takes the last unit, the transaction rolls back and the webhook returns an error for retry. A paid order that cannot be fulfilled needs manual inventory or refund review. The local preview uses no payments. Automated tests simulate Stripe and exercise webhook signatures locally.

## Run the full application

Copy the example files to `backend/.env`, `admin/.env` and `mobile/.env`, then supply your own test credentials. Keep secret keys in the backend.

1. Set `DB_URL` to a MongoDB replica set or an Atlas cluster. Check existing orders for duplicate payment IDs before applying the unique indexes. Use a disposable database if running `npm run seed:products --prefix backend`, which replaces its catalog.
2. Configure Clerk for the admin and native clients. Connect Clerk user events to Inngest for user synchronization at `/api/inngest`. Set `ADMIN_EMAIL` and supply Cloudinary credentials for product uploads.
3. Configure Stripe test keys and forward `payment_intent.succeeded` to `/api/payment/webhook`. Use the corresponding signing secret. Diagnostics are optional and require a Sentry DSN.
4. Run the following commands in separate terminals. Set `EXPO_PUBLIC_API_URL` to an API address the device can reach, including the `/api` suffix.

```sh
npm run dev --prefix backend
npm run dev --prefix admin
npm start --prefix mobile
```

For a containerized API and admin build, pass the public Clerk key at build time. Supply backend secrets and an externally reachable database at runtime.

```sh
docker build --build-arg VITE_CLERK_PUBLISHABLE_KEY="$VITE_CLERK_PUBLISHABLE_KEY" -t juniper .
docker run --rm -p 3000:3000 --env-file backend/.env -e NODE_ENV=production juniper
```

## Tests

```sh
npm run check
npx playwright install chromium
npm run test:preview
```

[Backend tests](backend/test/store.test.js) exercise input validation, paging, quantity changes, duplicate webhooks and rollback. [Playwright tests](tests/catalog.spec.js) run the browser preview at phone and desktop widths. The [GitHub Actions workflow](.github/workflows/checks.yml) supports pushes, pull requests and manual runs.
