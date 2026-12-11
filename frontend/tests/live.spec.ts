import { captureDepthSettings } from "./depth-settings";
import { test, expect, chromium } from "@playwright/test";
import { captureThemes } from "./screenshot";
import path from "node:path";
const clip = path.resolve("..", "test_data", "business-person.mp4");
const camera = path.resolve("..", "test_data", "camera.y4m");

async function fakeBrowser() {
  return chromium.launch({
    headless: true,
    executablePath: process.env.CHROME_PATH || "/opt/google/chrome/chrome",
    args: [
      "--no-sandbox",
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-video-capture=${camera}`,
    ],
  });
}

test("webcam challenge receives real scores then records and obtains final DTW result", async () => {
  const browser = await fakeBrowser();
  try {
    const context = await browser.newContext({
      permissions: ["camera"],
      viewport: { width: 1440, height: 1000 },
    });
    const page = await context.newPage();
    const errors: string[] = [];
    const scores: any[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.on("response", (r) => {
      if (r.status() >= 400 && r.url().includes("/api/"))
        console.log("API failure", r.status(), r.url());
    });
    await page.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = async (c) => {
        const s = await original(c);
        (window as any).__cameraTracks = s.getTracks();
        return s;
      };
    });
    page.on("websocket", (ws) =>
      ws.on("framereceived", (e) => {
        try {
          const j = JSON.parse(String(e.payload));
          if (j.type === "score") scores.push(j);
        } catch {}
      }),
    );
    await captureDepthSettings(page);
    await page.goto("/#live");
    const depthToggle = page.getByRole("checkbox", {
      name: "实验性深度辅助",
      exact: true,
    });
    await expect(depthToggle).toBeChecked();
    await depthToggle.uncheck();
    const referenceRequest = page.waitForRequest(
      (r) => r.url().endsWith("/api/live/references") && r.method() === "POST",
    );
    await page.getByLabel("上传实时参考视频").setInputFiles(clip);
    await referenceRequest;
    expect(
      await page.evaluate(() => (window as any).__depthSettings),
    ).toContainEqual({ path: "/api/live/references", depth: "false" });
    await expect(
      page.getByRole("button", { name: "开启摄像头", exact: true }),
    ).toBeEnabled({ timeout: 60000 });
    await page.getByRole("button", { name: "开启摄像头", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "开始实时跟练", exact: true }),
    ).toBeVisible();
    await page
      .getByRole("button", { name: "开始实时跟练", exact: true })
      .click();
    await expect(page.getByTestId("live-body")).toHaveText(/^\d+$/, {
      timeout: 30000,
    });
    await expect(page.getByTestId("live-expression")).toHaveText(/^\d+$/);
    const stable = page.getByRole("checkbox", {
      name: "稳定显示",
      exact: true,
    });
    await expect(stable).toBeChecked();
    await captureThemes(page, "live", false);
    await stable.uncheck();
    await expect(
      page.getByText(/原始显示 · 角度与系数保留原始值/),
    ).toBeVisible();
    await stable.check();
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: "../runtime/screenshots/live-desktop.png",
      fullPage: true,
    });
    await expect(page.getByText("你的模仿成绩")).toBeVisible({
      timeout: 90000,
    });
    expect(scores.length).toBeGreaterThan(1);
    expect(
      scores.some(
        (s) =>
          s.visualization?.reference.face_points.length === 478 &&
          s.visualization?.attempt.face_points.length === 478 &&
          typeof s.visualization?.reference.timestamp === "number" &&
          typeof s.visualization?.attempt.timestamp === "number",
      ),
    ).toBe(true);
    await expect(
      page
        .getByRole("region", { name: "三维姿态与表情对比" })
        .locator("canvas"),
    ).toHaveCount(1);
    expect(
      scores.some(
        (s) => s.scores.body !== null && s.scores.expression !== null,
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() =>
        (window as any).__cameraTracks.every(
          (t: MediaStreamTrack) => t.readyState === "ended",
        ),
      ),
    ).toBe(true);
    expect(errors).toEqual([]);
    await page.getByRole("button", { name: "播放回放", exact: true }).click();
    await page.waitForTimeout(300);
    expect(
      await page
        .locator("video")
        .last()
        .evaluate((v: HTMLVideoElement) => v.currentTime),
    ).toBeGreaterThan(0);
  } finally {
    await browser.close();
  }
});

test("permission denial and challenge abort give feedback and release camera", async () => {
  const browser = await fakeBrowser();
  try {
    const context = await browser.newContext({ permissions: ["camera"] });
    const page = await context.newPage();
    await page.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      let first = true;
      navigator.mediaDevices.getUserMedia = async (c) => {
        if (first) {
          first = false;
          throw new DOMException("denied", "NotAllowedError");
        }
        const s = await original(c);
        (window as any).__cameraTracks = s.getTracks();
        return s;
      };
    });
    await page.goto("/#live");
    await page.getByLabel("上传实时参考视频").setInputFiles(clip);
    await page.setViewportSize({ width: 390, height: 844 });
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth),
    ).toBeLessThanOrEqual(390);
    await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
    await page.screenshot({
      path: "../runtime/screenshots/live-mobile.png",
      fullPage: true,
    });
    const enable = page.getByRole("button", {
      name: "开启摄像头",
      exact: true,
    });
    await expect(enable).toBeEnabled({ timeout: 60000 });
    await enable.click();
    await expect(page.getByRole("alert")).toContainText("权限被拒绝");
    await enable.click();
    await page
      .getByRole("button", { name: "开始实时跟练", exact: true })
      .click();
    await expect(
      page.getByRole("button", { name: "中止挑战", exact: true }),
    ).toBeVisible();
    await page.getByRole("button", { name: "中止挑战", exact: true }).click();
    await expect(page.getByRole("alert")).toContainText("已中止");
    expect(
      await page.evaluate(() =>
        (window as any).__cameraTracks.every(
          (t: MediaStreamTrack) => t.readyState === "ended",
        ),
      ),
    ).toBe(true);
    await enable.click();
    await page.getByRole("button", { name: "打开导航" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: "双视频分析", exact: true })
      .click();
    expect(
      await page.evaluate(() =>
        (window as any).__cameraTracks.every(
          (t: MediaStreamTrack) => t.readyState === "ended",
        ),
      ),
    ).toBe(true);
  } finally {
    await browser.close();
  }
});

test("pending camera opening is disabled and unmount stops acquired tracks", async () => {
  const browser = await fakeBrowser();
  try {
    const context = await browser.newContext({ permissions: ["camera"] });
    const page = await context.newPage();
    await page.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(
        navigator.mediaDevices,
      );
      navigator.mediaDevices.getUserMedia = async (c) => {
        const s = await original(c);
        (window as any).__cameraTracks = s.getTracks();
        return s;
      };
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = async function () {
        await play.call(this);
        if (this.srcObject) {
          (window as any).__previewPlayPending = true;
          await new Promise((r) => setTimeout(r, 1500));
        }
      };
    });
    await page.goto("/#live");
    await page.getByLabel("上传实时参考视频").setInputFiles(clip);
    const enable = page.getByRole("button", {
      name: "开启摄像头",
      exact: true,
    });
    await expect(enable).toBeEnabled({ timeout: 60000 });
    await enable.click();
    await expect
      .poll(() => page.evaluate(() => (window as any).__previewPlayPending))
      .toBe(true);
    await expect(enable).toBeDisabled();
    await page.getByRole("button", { name: "双视频分析", exact: true }).click();
    await page.waitForTimeout(1700);
    expect(
      await page.evaluate(() =>
        (window as any).__cameraTracks.every(
          (t: MediaStreamTrack) => t.readyState === "ended",
        ),
      ),
    ).toBe(true);
  } finally {
    await browser.close();
  }
});
