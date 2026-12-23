import { expect, test } from "@playwright/test";
import type { Page } from "@playwright/test";

const profile = {
  version: 1, gender: "female", characterAssetId: "c1-casual-grace",
  hairStyle: "female-bob-01", hairColor: "brown", skinTone: "warm",
  face: "basic-01", name: "Loading Fixture",
};

function deferred() {
  let release!: () => void;
  const wait = new Promise<void>(done => { release = done; });
  return { wait, release };
}

async function isolate(page: Page, origin: string) {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 503, json: { error: "Offline fixture" } });
    return route.continue();
  });
}

test("initial identity shows shared loading; background room refresh does not", async ({page,baseURL}, info) => {
  await isolate(page,new URL(baseURL!).origin);
  const identity = deferred();
  const refresh = deferred();
  const refreshRequested = deferred();
  let holdRefresh = false;
  await page.route("**/api/auth", async route => {
    if (route.request().method() === "GET") await identity.wait;
    await route.fulfill({json:{authenticated:true,user:{id:"00000000-0000-4000-8000-000000000017"}}});
  });
  await page.route("**/api/account/character", route => route.fulfill({json:{ok:true,ownerId:"00000000-0000-4000-8000-000000000017",profile}}));
  await page.route("**/api/multiplayer/room?browse=1", async route => {
    if (holdRefresh) { refreshRequested.release(); await refresh.wait; }
    await route.fulfill({json:{ok:true,rooms:[]}});
  });
  try {
    await page.goto("/rooms", {waitUntil:"domcontentloaded"});
    const loading = page.getByTestId("entry-shared-loading");
    await expect(loading).toHaveAttribute("data-loading-phase","session");
    await expect(loading.getByRole("status")).toContainText("Đang tải sảnh phòng");
    await page.screenshot({path:info.outputPath("session-loading.png")});
    identity.release();
    const reload = page.getByRole("button",{name:"Làm mới danh sách phòng"});
    await expect(reload).toBeEnabled();
    await expect(loading).toHaveCount(0);
    holdRefresh = true;
    // Exercise the existing navigation/foreground refresh, not the initial read.
    await page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow")));
    await refreshRequested.wait;
    await expect(reload).toBeDisabled();
    await expect(loading).toHaveCount(0);
    refresh.release();
    await expect(reload).toBeEnabled();
  } finally { identity.release(); refresh.release(); }
});

test("initial canonical room read shows loading then exposes the real error", async ({page,baseURL}, info) => {
  await isolate(page,new URL(baseURL!).origin);
  const room = deferred();
  await page.route("**/api/auth", route => route.fulfill({json:{authenticated:true,user:{id:"00000000-0000-4000-8000-000000000017"}}}));
  await page.route("**/api/account/character", route => route.fulfill({json:{ok:true,profile}}));
  await page.route("**/api/multiplayer/room?roomId=mvp-loading-fixture", async route => {
    await room.wait;
    await route.fulfill({status:404,json:{ok:false,error:"Không tìm thấy phòng kiểm thử."}});
  });
  try {
    await page.goto("/rooms/mvp-loading-fixture", {waitUntil:"domcontentloaded"});
    const loading = page.getByTestId("entry-shared-loading");
    await expect(loading).toHaveAttribute("data-loading-phase","room");
    await expect(loading.getByRole("status")).toContainText("ĐANG KẾT NỐI PHÒNG");
    await page.screenshot({path:info.outputPath("room-loading.png")});
    room.release();
    await expect(loading).toHaveCount(0);
    const error = page.getByTestId("entry-room-cover");
    await expect(error).toContainText("Không tìm thấy phòng kiểm thử.");
    await expect(error.getByRole("link",{name:/Quay lại sảnh phòng/})).toHaveAttribute("href","/rooms");
  } finally { room.release(); }
});
