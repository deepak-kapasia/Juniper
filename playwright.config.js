const { defineConfig } = require("@playwright/test");

module.exports = defineConfig({
  testDir: "./tests",
  use: {
    baseURL: "http://127.0.0.1:4174",
    channel: process.env.PLAYWRIGHT_CHANNEL,
    trace: "retain-on-failure",
  },
  projects: [
    { name: "phone", use: { viewport: { width: 390, height: 844 }, hasTouch: true } },
    { name: "desktop", use: { viewport: { width: 1280, height: 865 } } },
  ],
  webServer: {
    command: "npm run demo --prefix backend",
    env: { DEMO_PORT: "4174" },
    url: "http://127.0.0.1:4174/api/products/catalog",
    timeout: 120000,
  },
});
