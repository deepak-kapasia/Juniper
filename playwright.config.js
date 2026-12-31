const { defineConfig } = require("@playwright/test");

const pages = process.env.TEST_PAGES === "1";
const baseURL = pages ? "http://127.0.0.1:4175/E-commerce-App/" : "http://127.0.0.1:4174/";

module.exports = defineConfig({
  testDir: "./tests",
  use: {
    baseURL,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "phone", use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: "desktop", use: { viewport: { width: 1280, height: 865 } } },
  ],
  webServer: pages
    ? {
        command: "python3 -m http.server 4175 --bind 127.0.0.1 --directory .pages",
        url: baseURL,
      }
    : {
        command: "npm run demo --prefix backend",
        env: { DEMO_PORT: "4174" },
        url: "http://127.0.0.1:4174/api/products/catalog",
        timeout: 120000,
      },
});
