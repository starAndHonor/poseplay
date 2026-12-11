import type { Page } from "@playwright/test";
/** Record only depth settings; Chrome does not expose multipart file bodies via postData. */
export async function captureDepthSettings(page: Page) {
  await page.addInitScript(() => {
    const original = window.fetch.bind(window);
    (window as any).__depthSettings = [];
    window.fetch = (input, init) => {
      if (init?.body instanceof FormData) {
        (window as any).__depthSettings.push({
          path: String(input),
          depth: init.body.get("depth"),
        });
      }
      return original(input, init);
    };
  });
}
