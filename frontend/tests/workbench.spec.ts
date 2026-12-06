import { test, expect } from "@playwright/test";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";

test("upload real videos and display actual combined inference", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await expect(page.getByText("本地模型已就绪")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "开始模仿评分" }),
  ).toBeDisabled();
  const clip = path.resolve("..", "test_data", "business-person.mp4");
  await page.getByLabel("上传参考视频").setInputFiles(clip);
  await page.getByLabel("上传模仿视频").setInputFiles(clip);
  await page.getByRole("button", { name: "开始模仿评分" }).click();
  await expect(page.getByText("你的模仿成绩")).toBeVisible({ timeout: 100000 });
  await expect(page.getByText("动作姿态", { exact: true })).toBeVisible();
  await expect(page.getByText("表情相似", { exact: true })).toBeVisible();
  await expect(page.getByText("节奏表现", { exact: true })).toBeVisible();
  await expect(page.locator("video[controls]")).toHaveCount(0);
  await expect(
    page.getByRole("region", { name: "三维姿态与表情对比" }).locator("canvas"),
  ).toHaveCount(1);
  await page.getByRole("button", { name: "面部点云", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "面部点云", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.getByLabel("视角", { exact: false }).selectOption("侧面");
  await page.getByRole("checkbox", { name: "重叠对比" }).check();
  await page.getByRole("button", { name: "上肢骨架", exact: true }).click();
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(
    accessibility.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => n.target),
    })),
  ).toEqual([]);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({
    path: "../runtime/screenshots/result-desktop.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "播放回放", exact: true }).click();
  await page.waitForTimeout(500);
  expect(
    await page
      .locator("video")
      .first()
      .evaluate((v: HTMLVideoElement) => v.currentTime),
  ).toBeGreaterThan(0);
  await page.getByRole("button", { name: "暂停回放", exact: true }).click();
  expect(errors).toEqual([]);
  await page.reload();
  await expect(page.getByText("本机分析记录")).toBeVisible();
  await page.getByRole("button", { name: "查看结果" }).first().click();
  await expect(page.getByText("你的模仿成绩")).toBeVisible();
  await page.getByRole("button", { name: "清理本次视频" }).click();
  await expect(page.getByText("你的模仿成绩")).not.toBeVisible();
});

test("mobile viewport does not overflow and corrupt video produces useful error", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
  ).toBeLessThanOrEqual(390);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({
    path: "../runtime/screenshots/upload-mobile.png",
    fullPage: true,
  });
  await page.getByLabel("上传参考视频").setInputFiles({
    name: "broken.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("broken"),
  });
  await page.getByLabel("上传模仿视频").setInputFiles({
    name: "broken.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("broken"),
  });
  await page.getByRole("button", { name: "开始模仿评分" }).click();
  await expect(page.getByRole("alert")).toContainText("解码", {
    timeout: 10000,
  });
  await expect(
    page.getByRole("button", { name: "清理记录" }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "清理记录" }).first().click();
});
