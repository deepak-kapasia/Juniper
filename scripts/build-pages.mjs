import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { sampleProducts } from "../backend/scripts/sample-products.js";

const mobile = fileURLToPath(new URL("../mobile/", import.meta.url));
const basePath = "/E-commerce-App";
const output = new URL("../.pages" + basePath + "/", import.meta.url);

execFileSync(
  process.execPath,
  ["node_modules/expo/bin/cli", "export", "--platform", "web", "--output-dir", fileURLToPath(output)],
  {
    cwd: mobile,
    stdio: "inherit",
    env: { ...process.env, EXPO_NO_DOTENV: "1", EXPO_PUBLIC_PAGES_PATH: basePath },
  },
);

const html = readFileSync(new URL("index.html", output), "utf8");
if (!html.includes('src="' + basePath + "/_expo/")) throw new Error("Incorrect Pages asset path");
writeFileSync(new URL("catalog.json", output), JSON.stringify(sampleProducts));
