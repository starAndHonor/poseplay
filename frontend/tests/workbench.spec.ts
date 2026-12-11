import { captureDepthSettings } from "./depth-settings";
import { test, expect } from "@playwright/test";
import path from "node:path";
import AxeBuilder from "@axe-core/playwright";
import { captureThemes } from "./screenshot";

test("upload real videos and display actual combined inference", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await captureDepthSettings(page);
  await page.goto("/#analysis");
  const depthToggle = page.getByRole("checkbox", { name: /启用深度辅助/ });
  await expect(depthToggle).toBeChecked();
  await depthToggle.uncheck();
  const uploadRequest = page.waitForRequest(
    (r) => r.url().endsWith("/api/compare") && r.method() === "POST",
  );
  await expect(page.getByText("本地模型已就绪")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "开始模仿评分" }),
  ).toBeDisabled();
  const clip = path.resolve("..", "test_data", "business-person.mp4");
  await page.getByLabel("上传参考视频").setInputFiles(clip);
  await page
    .getByLabel("上传模仿视频")
    .setInputFiles(path.resolve("..", "test_data", "portrait.mp4"));
  await expect
    .poll(() =>
      page
        .locator(".video-panel video")
        .evaluateAll((videos) =>
          videos.map((video) => (video as HTMLVideoElement).readyState >= 2),
        ),
    )
    .toEqual([true, true]);
  await captureThemes(page, "analysis");
  await page.getByRole("button", { name: "开始模仿评分" }).click();
  await uploadRequest;
  expect(
    await page.evaluate(() => (window as any).__depthSettings),
  ).toContainEqual({ path: "/api/compare", depth: "false" });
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
  const stage = page.getByRole("region", { name: "三维姿态与表情对比" });
  const canvas = stage.locator("canvas");
  const initial = (await canvas.boundingBox())!.height;
  await stage.getByRole("button", { name: "扩大舞台" }).click();
  await expect
    .poll(async () => (await canvas.boundingBox())!.height)
    .toBeGreaterThan(initial);
  await stage.getByRole("button", { name: "还原舞台" }).click();
  await stage.getByRole("checkbox", { name: "重叠对比" }).uncheck();
  await stage.getByLabel("视角").selectOption("斜视");
  await page.getByRole("checkbox", { name: "显示骨架叠加" }).uncheck();
  await expect(page.locator(".video-panel canvas")).toHaveCount(0);
  await page.getByRole("checkbox", { name: "显示骨架叠加" }).check();
  await page.getByRole("checkbox", { name: "按动作对齐" }).uncheck();
  await page.getByRole("checkbox", { name: "按动作对齐" }).check();
  await page.getByRole("slider", { name: "回放进度" }).fill("1");
  await expect
    .poll(() =>
      page
        .locator(".video-panel video")
        .first()
        .evaluate((video: HTMLVideoElement) => video.currentTime),
    )
    .toBeCloseTo(1, 1);
  await page.getByRole("button", { name: "从头播放" }).click();
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa"])
    .analyze();
  expect(
    accessibility.violations.map((v) => ({
      id: v.id,
      nodes: v.nodes.map((n) => n.target),
    })),
  ).toEqual([]);
  await captureThemes(page, "result");
  await stage.getByRole("button", { name: "面部点云", exact: true }).click();
  await captureThemes(page, "face", false, stage);
  await stage.getByRole("button", { name: "上肢骨架", exact: true }).click();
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
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("button", { name: "历史记录" })
    .click();
  await page.reload();
  await expect(page.getByText("本机分析记录")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "查看结果" }).first(),
  ).toBeVisible();
  await captureThemes(page, "history");
  const search = page.getByRole("searchbox", { name: "搜索历史记录" });
  await search.fill("找不到该任务");
  await expect(page.getByText("没有符合条件的记录")).toBeVisible();
  await page.getByRole("button", { name: "清除筛选" }).click();
  await page.getByLabel("筛选分析模式").selectOption("face");
  await expect(page.getByText("没有符合条件的记录")).toBeVisible();
  await page.getByLabel("筛选分析模式").selectOption("combined");
  await page
    .getByRole("navigation", { name: "主导航" })
    .getByRole("button", { name: "工作台" })
    .click();
  await expect(
    page.getByRole("heading", { name: "动作与表情分析" }),
  ).toBeVisible();
  await captureThemes(page, "home");
  await page.getByRole("button", { name: "查看结果" }).first().click();
  await expect(page.getByText("你的模仿成绩")).toBeVisible();
  await page.getByRole("button", { name: "清理本次视频" }).click();
  await page.getByRole("button", { name: "取消" }).click();
  await expect(page.getByText("你的模仿成绩")).toBeVisible();
  await page.getByRole("button", { name: "清理本次视频" }).click();
  await page.getByRole("button", { name: "确认清理" }).click();
  await expect(page.getByText("你的模仿成绩")).not.toBeVisible();
});

test("mobile viewport does not overflow and corrupt video produces useful error", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/#analysis");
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
  await page.getByRole("button", { name: "打开导航" }).click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "历史记录" })
    .click();
  await expect(
    page.getByRole("button", { name: "清理记录" }).first(),
  ).toBeVisible();
  await page.getByRole("button", { name: "清理记录" }).first().click();
  await page.getByRole("button", { name: "确认清理" }).click();
  await expect(page.getByRole("dialog")).not.toBeVisible();
});
