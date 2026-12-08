import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import path from "node:path";

test("practice studio navigation, shooting guide and drop upload work", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "拍摄指南", exact: true }).click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(
    page.getByText("拍清楚，才能评得准。", { exact: true }),
  ).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).not.toBeVisible();
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("button", { name: "双视频分析" })
    .click();
  const bytes = [...readFileSync(path.resolve("..", "test_data", "pose.mp4"))];
  const data = await page.evaluateHandle((bytes) => {
    const dt = new DataTransfer();
    dt.items.add(
      new File([new Uint8Array(bytes)], "pose.mp4", { type: "video/mp4" }),
    );
    return dt;
  }, bytes);
  await page
    .locator(".video-panel .viewport")
    .first()
    .dispatchEvent("drop", { dataTransfer: data });
  await expect(page.locator(".file-row").first()).toContainText("pose.mp4");
  await page.getByRole("button", { name: "实时跟练", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "摄像头跟练", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "双视频分析", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "开始模仿评分", exact: true }),
  ).toBeVisible();
});

test("studio layouts fit desktop tablet and mobile and retain accessible contrast", async ({
  page,
}) => {
  await page.goto("/#analysis");
  for (const [width, height] of [
    [1440, 1000],
    [1024, 900],
    [820, 1180],
    [768, 1024],
    [390, 844],
    [320, 800],
  ]) {
    await page.setViewportSize({ width, height });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `../runtime/screenshots/ui-upload-${width}.png`,
      fullPage: true,
    });
    await page.goto("/#live");
    await expect(
      page.getByRole("heading", { name: "实时跟练", exact: true }),
    ).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(width);
    await page.screenshot({
      path: `../runtime/screenshots/ui-live-${width}.png`,
      fullPage: true,
    });
    await page.goto("/#analysis");
    await expect(
      page.getByRole("heading", { name: "双视频分析", exact: true }),
    ).toBeVisible();
  }
  await page.setViewportSize({ width: 1440, height: 1000 });
  const report = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(
    report.violations.map((v) => ({
      id: v.id,
      help: v.help,
      nodes: v.nodes.map((n) => n.target),
    })),
  ).toEqual([]);
  await page.getByRole("button", { name: "实时跟练", exact: true }).click();
  const liveReport = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(
    liveReport.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => n.target),
    })),
  ).toEqual([]);
  await page.getByRole("button", { name: "拍摄指南", exact: true }).click();
  const guideReport = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(
    guideReport.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => n.target),
    })),
  ).toEqual([]);
});

async function busyWorkbench(page: import("@playwright/test").Page) {
  const ident = "c".repeat(32);
  await page.route("**/api/jobs", (route) =>
    route.fulfill({
      json: [{ id: "d".repeat(32), status: "completed", mode: "body" }],
    }),
  );
  await page.route("**/api/compare", (route) =>
    route.fulfill({ json: { id: ident } }),
  );
  await page.route("**/api/jobs/" + ident, (route) =>
    route.fulfill({
      json: {
        id: ident,
        status: "processing",
        stage: "分析参考视频",
        progress: 0.2,
      },
    }),
  );
  await page.goto("/#analysis");
  const clip = path.resolve("..", "test_data", "pose.mp4");
  await page.getByLabel("上传参考视频", { exact: true }).setInputFiles(clip);
  await page.getByLabel("上传模仿视频", { exact: true }).setInputFiles(clip);
  await page.getByRole("button", { name: "开始模仿评分", exact: true }).click();
  await expect(page.getByText("分析参考视频", { exact: true })).toBeVisible();
}

test("busy upload viewport still blocks browser default drag navigation", async ({
  page,
}) => {
  await busyWorkbench(page);
  const prevented = await page
    .locator(".viewport")
    .first()
    .evaluate((el) => {
      const event = new DragEvent("dragover", {
        bubbles: true,
        cancelable: true,
        dataTransfer: new DataTransfer(),
      });
      el.dispatchEvent(event);
      return event.defaultPrevented;
    });
  expect(prevented).toBe(true);
});

test("history cannot replace an in-progress analysis workspace", async ({
  page,
}) => {
  await busyWorkbench(page);
  await page.getByRole("button", { name: "历史记录", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "查看结果", exact: true }),
  ).toBeDisabled();
  await expect(
    page.getByRole("button", { name: "清理记录", exact: true }),
  ).toBeDisabled();
  await page.getByRole("button", { name: "双视频分析", exact: true }).click();
  await expect(page.getByText("分析参考视频", { exact: true })).toBeVisible();
});

test("history navigation has a useful destination before the first challenge", async ({
  page,
}) => {
  await page.route("**/api/jobs", (route) => route.fulfill({ json: [] }));
  await page.goto("/");
  await page.getByRole("button", { name: "历史记录", exact: true }).click();
  await expect(page.getByText("还没有练习记录", { exact: true })).toBeVisible();
});

test("appearance and the compact sidebar persist and dark pages remain accessible", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.goto("/");
  await page.getByRole("button", { name: "折叠侧边栏" }).click();
  await page.getByRole("button", { name: "外观设置" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "深色" }).click();
  await page.keyboard.press("Escape");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.getByRole("button", { name: "展开侧边栏" })).toBeVisible();
  for (const target of ["/", "/#analysis", "/#live", "/#history"]) {
    await page.goto(target);
    const report = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa"])
      .analyze();
    expect(
      report.violations.map((item) => ({
        id: item.id,
        nodes: item.nodes.map((node) => node.target),
      })),
    ).toEqual([]);
  }
  await page.getByRole("button", { name: "切换到浅色主题" }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "打开导航" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "工作台" })
    .click();
  await expect(
    page.getByRole("heading", { name: "动作与表情分析" }),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).not.toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
});
