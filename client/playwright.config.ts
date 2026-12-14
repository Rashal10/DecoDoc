import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests against the real client with the API mocked in the browser (see e2e/mock-api.ts),
 * so they need no keys, database or network. Locally, PW_CHANNEL=chrome (or msedge) uses an installed
 * browser instead of downloading Playwright's Chromium.
 */
const PORT = 4317;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    // Animations are skipped, as for users who prefer reduced motion, so steps don't race transitions.
    reducedMotion: "reduce",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"], channel: process.env.PW_CHANNEL || undefined },
    },
  ],
  webServer: {
    command: `npx vite --port ${PORT} --strictPort --host 127.0.0.1`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
});
