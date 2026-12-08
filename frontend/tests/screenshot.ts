import { expect, type Locator, type Page } from "@playwright/test";

export async function captureThemes(
  page: Page,
  name: string,
  fullPage = true,
  section?: Locator,
) {
  const root = page.locator("html");
  for (const theme of ["light", "dark"]) {
    if ((await root.getAttribute("data-theme")) !== theme) {
      await page
        .getByRole("button", {
          name: theme === "light" ? "切换到浅色主题" : "切换到深色主题",
        })
        .click();
    }
    await expect(root).toHaveAttribute("data-theme", theme);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.mouse.move(0, 1);
    const path =
      "../runtime/screenshots/ui-refresh/" + name + "-" + theme + ".png";
    if (section) await section.screenshot({ path, animations: "disabled" });
    else await page.screenshot({ path, fullPage, animations: "disabled" });
  }
  await page.getByRole("button", { name: "切换到浅色主题" }).click();
}
