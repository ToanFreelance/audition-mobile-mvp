import { test, expect, type Page } from "@playwright/test";
import { join } from "node:path";
import type { Snapshot } from "../../lib/m3-animation-flow-sandbox/playback";
import { CMU_PIN } from "../../lib/m3-animation-flow-sandbox/fixtures";

type StageSample = Snapshot & { stanceWidth: number; cameraPosition: number[]; jointsNdc: number[][]; triangles: number };
const base = process.env.M3_BASE_URL ?? "http://127.0.0.1:3138";
const fixtures = process.env.M3_REPLAY_DIR;

async function replayPublicFixtures(page: Page) {
  if (!fixtures) return;
  await page.route(/https:\/\/raw\.githubusercontent\.com\/memelotsqui\/character-assets\/main\//, route => {
    const filename = new URL(route.request().url()).pathname.split("/main/")[1];
    return route.fulfill({ path: join(fixtures!, "m3", filename), contentType: "model/gltf-binary",
      headers: { "access-control-allow-origin": "*" } });
  });
  await page.route(/\/api\/m3-animation-flow-sandbox\/source\/(111_05|143_35|120_03|83_01)$/, route => {
    const id = new URL(route.request().url()).pathname.split("/").at(-1)!;
    return route.fulfill({ path: join(fixtures!, "cmu", id + ".bvh"), contentType: "text/plain",
      headers: { "x-animation-source-pin": CMU_PIN } });
  });
}

test("source route rejects inputs outside the four pinned excerpts", async ({request}) => {
  expect((await request.get(base + "/api/m3-animation-flow-sandbox/source/85_14")).status()).toBe(404);
});

for (const rig of ["drophunter", "neurohacker"] as const) {
  test(`${rig}: WebGL wardrobe, non-crossed REST, authored root motion and full auto sequence`, async ({ playwright }) => {
    test.setTimeout(100_000);
    const browser = await playwright.chromium.launch({
      executablePath: process.env.M3_CHROMIUM || undefined,
      args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
    });
    try {
      const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
      const errors: string[] = [];
      page.on("pageerror", error => errors.push(error.message));
      await replayPublicFixtures(page);
      const response = await page.goto(base + "/tools/m3-animation-flow-sandbox");
      expect(response?.status()).toBe(200);
      await expect(page.getByRole("heading", { name: "M3 Dance Animation Studio" })).toBeVisible();
      await expect(page.getByLabel("Pipeline")).toHaveValue("cmu");
      if (rig === "neurohacker") await page.getByRole("combobox", { name: "Character", exact: true }).selectOption("m3-neurohacker");
      const stage = page.getByTestId("stage");
      await expect(stage).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
      await expect(stage).toHaveAttribute("data-renderer", "webgl");
      await expect(stage).toHaveAttribute("data-rig", "m3-" + rig);
      await expect(stage).toHaveAttribute("data-bones", "22");
      expect(Number(await stage.getAttribute("data-skinned"))).toBeGreaterThan(5);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      const read = async () => JSON.parse((await stage.getAttribute("data-snapshot"))!) as StageSample;
      await page.getByRole("combobox", { name: "Camera tracking", exact: true }).selectOption("fixed");
      await expect(stage).toHaveAttribute("data-camera", "fixed");
      const initial = await read();
      const support = JSON.parse((await stage.getAttribute("data-support-frames"))!) as Record<string, number[]>;
      expect(support["Dance B"].every(count => count > 10)).toBe(true);
      expect(initial.triangles).toBeGreaterThan(10_000);
      expect(initial.stanceWidth).toBeGreaterThan(.015);
      expect(Math.min(...initial.feet.map(f => f.y))).toBeLessThan(.06);
      const start = page.getByRole("button", { name: "Enable playback" });
      await start.click();
      await page.getByRole("button", { name: "Auto sequence" }).click();
      for (const phase of ["Dance A", "Dance B", "Finish", "REST"] as const) {
        await expect.poll(async () => (await read()).phase, { timeout: 20_000 }).toBe(phase);
        const sample = await read();
        expect(sample.jointsNdc.flat().every(n => Number.isFinite(n) && Math.abs(n) < 1)).toBe(true);
      }
      await expect.poll(async () => (await read()).progress).toBe(1);
      const settled = await read();
      expect(settled.cameraPosition).toEqual(initial.cameraPosition);
      await page.getByRole("combobox", { name: "Camera tracking", exact: true }).selectOption("follow");
      await expect(stage).toHaveAttribute("data-camera", "follow");
      expect((await read()).cameraPosition).not.toEqual(initial.cameraPosition);
      expect(settled.stanceWidth).toBeGreaterThan(.015);
      expect(Math.hypot(settled.x, settled.z)).toBeGreaterThan(.1);
      expect(Math.hypot(settled.x, settled.z)).toBeLessThan(1.5);
      expect(Math.min(...settled.feet.map(f => f.y))).toBeLessThan(.06);
      if (rig === "drophunter") {
        await page.getByRole("combobox", {name: "Pipeline", exact: true }).selectOption("cmu-v1");
        await expect(stage).toHaveAttribute("data-ready", "true", { timeout: 60_000 });
        await expect(stage).toHaveAttribute("data-pipeline", "cmu-v1");
        await expect(page.getByRole("slider", { name: "BPM", exact: true })).toHaveValue("120");
        await expect(page.getByRole("slider", { name: "Crossfade", exact: true })).toHaveValue("0.5");
      }
      expect(errors).toEqual([]);
    } finally { await browser.close(); }
  });
}
