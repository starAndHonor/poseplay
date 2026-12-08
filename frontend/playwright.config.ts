import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "tests",
  timeout: 120000,
  use: {
    baseURL: process.env.POSEPLAY_TEST_URL || "http://127.0.0.1:8000",
    headless: true,
    launchOptions: {
      executablePath: process.env.CHROME_PATH || "/opt/google/chrome/chrome",
      args: ["--no-sandbox"],
    },
  },
  workers: 1,
});
