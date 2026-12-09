import { expect, test } from "@playwright/test";
import path from "node:path";
import type { Result } from "../src/analysis/types";

test.skip(
  process.env.POSEPLAY_DEPTH_INTEGRATION !== "1",
  "Requires real depth model and enabled server",
);

test("real depth review follows playing, seeking and DTW mode", async ({
  page,
}) => {
  const clip = path.resolve("..", "test_data", "pose.mp4");
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/#analysis");
  await page.getByRole("button", { name: /动作挑战/ }).click();
  await page.getByLabel("上传参考视频", { exact: true }).setInputFiles(clip);
  await page.getByLabel("上传模仿视频", { exact: true }).setInputFiles(clip);
  await page.getByRole("checkbox", { name: /启用深度辅助/ }).check();
  const response = page.waitForResponse(
    (res) => res.url().includes("/api/results/") && res.ok(),
  );
  await page.getByRole("button", { name: "开始模仿评分" }).click();
  const result: Result = await (await response).json();
  expect(result.depth?.status).toBe("available");
  expect(result.depth?.score).toBeGreaterThan(95);
  const review = page.getByRole("region", { name: "深度分析" });
  await expect(review.getByText("实验融合动作分")).toBeVisible();
  await review.getByRole("button", { name: /左肘/ }).click();
  await expect(review.getByRole("button", { name: /左肘/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(review.getByLabel("左肘深度详情")).toContainText("有效");
  await expect(
    page.getByRole("region", { name: "三维姿态与表情对比" }),
  ).toContainText("关节误差");
  await page.getByRole("button", { name: "深度图", exact: true }).click();
  const first = page.getByRole("img", { name: "参考视频相对深度图" });
  const second = page.getByRole("img", { name: "模仿视频相对深度图" });
  await expect(first).toBeVisible();
  await expect(second).toBeVisible();
  const firstSource = await first.getAttribute("src");
  const seek = page.getByRole("slider", { name: "回放进度" });
  await seek.fill("2.42");
  const frameAt = (role: "reference" | "attempt", t: number) => {
    const frames = result.depth!.frames[role]!;
    return frames.findLast((frame) => frame.timestamp <= t) ?? frames[0];
  };
  const mapping = result.timeline.findLast(
    (row) => row.reference_time <= 2.42,
  )!;
  await expect(first).toHaveAttribute("src", frameAt("reference", 2.42).image!);
  await expect(second).toHaveAttribute(
    "src",
    frameAt("attempt", mapping.attempt_time).image!,
  );
  await page.getByRole("checkbox", { name: "按动作对齐" }).uncheck();
  await expect(second).toHaveAttribute("src", frameAt("attempt", 2.42).image!);
  await page.locator(".feedback-row").first().click();
  await expect(first).toHaveAttribute(
    "src",
    frameAt("reference", result.feedback[0].time).image!,
  );
  const slow = frameAt("reference", 3.1).image!;
  let release!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route(
    "**" + slow,
    async (route) => {
      await gate;
      await route.continue().catch(() => {});
    },
    { times: 1 },
  );
  await seek.fill("3.10");
  await expect(first).toHaveAttribute("src", slow);
  await seek.fill("1.31");
  release();
  await expect(first).toHaveAttribute("src", frameAt("reference", 1.31).image!);
  await seek.fill("0");
  await expect(first).toHaveAttribute("src", firstSource!);
  await expect
    .poll(() => first.evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0);
  await page.getByRole("button", { name: "播放回放" }).click();
  await expect(first).not.toHaveAttribute("src", firstSource!);
  await page.getByRole("button", { name: "暂停回放" }).click();
  const paused = await first.getAttribute("src");
  await expect(first).toHaveAttribute("src", paused!);
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
  await page.screenshot({
    path: "../runtime/screenshots/depth-replay.png",
    fullPage: true,
  });
  await page.getByRole("button", { name: "深度图", exact: true }).click();
  await expect(first).toHaveCount(0);
  await expect(page.locator(".video-panel video").first()).toBeVisible();
  expect(errors).toEqual([]);
});
