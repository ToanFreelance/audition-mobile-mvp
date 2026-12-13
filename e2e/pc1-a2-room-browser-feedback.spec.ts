import { expect, test, type Page } from "@playwright/test";

const roomId = "mvp-a2-fixture";
const profile = { version: 1, gender: "female", characterAssetId: "c1-casual-grace",
  hairStyle: "female-bob-01", hairColor: "brown", skinTone: "warm", face: "basic-01", name: "Local fixture" };
const signedGuest = "guest-00000000-0000-4000-8000-000000000001";
const snapshot = (revision: number, state: "open" | "closed") => ({
  roomId, revision, status: "waiting", participants: [], slots: [{ slotIndex: 1, state }],
});

async function isolate(page: Page, origin: string) {
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname.startsWith("/api/")) return route.fulfill({ status: 503, json: { error: "Offline fixture" } });
    return route.continue();
  });
}

test("malformed Auth result never opens the signed Guest path, even with a saved draft", async ({ page, baseURL }) => {
  await isolate(page, new URL(baseURL!).origin);
  let guestCalls = 0;
  await page.addInitScript(value => localStorage.setItem("audition.characterCreationDraft.v1", JSON.stringify(value)), profile);
  await page.route("**/api/auth", route => route.fulfill({ json: { ok: true } }));
  await page.route("**/api/multiplayer/guest-session", route => {
    guestCalls++;
    return route.fulfill({ json: { ok: true, participantId: signedGuest } });
  });
  await page.route("**/api/multiplayer/room?browse=1", route => route.fulfill({ json: { ok: true, rooms: [] } }));
  await page.goto("/rooms");
  await expect(page.getByRole("heading", { name: "Không thể tải tài khoản" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Tài khoản" })).toHaveAttribute("href", "/auth");
  await expect(page.getByTestId("entry-open-create-room")).toHaveCount(0);
  expect(guestCalls).toBe(0);
});

for (const [name, payload] of [
  ["missing user", { authenticated: false }],
  ["contradictory user", { authenticated: false, user: { id: "fixture" } }],
] as const) {
  test(`rejects unknown anonymous identity: ${name}`, async ({ page, baseURL }) => {
    await isolate(page, new URL(baseURL!).origin);
    await page.addInitScript(value => localStorage.setItem("audition.characterCreationDraft.v1", JSON.stringify(value)), profile);
    await page.route("**/api/auth", route => route.fulfill({ json: payload }));
    let guestCalls = 0;
    await page.route("**/api/multiplayer/guest-session", route => {
      guestCalls++;
      return route.fulfill({ json: { ok: true, participantId: signedGuest } });
    });
    await page.goto("/rooms");
    await expect(page.getByRole("heading", { name: "Không thể tải tài khoản" })).toBeVisible();
    expect(guestCalls).toBe(0);
  });
}

test("explicit anonymous continues via signed Guest", async ({ page, baseURL }) => {
  await isolate(page, new URL(baseURL!).origin);
  await page.addInitScript(value => localStorage.setItem("audition.characterCreationDraft.v1", JSON.stringify(value)), profile);
  await page.route("**/api/auth", route => route.fulfill({ json: { authenticated: false, user: null } }));
  let guestCalls = 0;
  await page.route("**/api/multiplayer/guest-session", route => {
    guestCalls++;
    return route.fulfill({ json: { ok: true, participantId: signedGuest } });
  });
  await page.route("**/api/multiplayer/room?browse=1", route => route.fulfill({ json: { ok: true, rooms: [] } }));
  await page.goto("/rooms");
  await expect(page.getByTestId("entry-open-create-room")).toBeVisible();
  await expect.poll(() => guestCalls).toBeGreaterThan(0);
});

test("slot filled after join attempt: no duplicate POST; refreshing rooms retains the join error", async ({ page, baseURL }, testInfo) => {
  await isolate(page, new URL(baseURL!).origin);
  let roomReads = 0;
  let browseReads = 0;
  const posts: unknown[] = [];
  await page.route("**/api/auth", route => route.fulfill({ json: { authenticated: true, user: { id: "a2-fixture" } } }));
  await page.route("**/api/account/character", route => route.fulfill({ json: { ok: true, profile } }));
  await page.route("**/api/multiplayer/room?browse=1", route => {
    browseReads++;
    return route.fulfill({ json: { ok: true, rooms: [] } });
  });
  await page.route("**/api/multiplayer/room?roomId=" + roomId, route => {
    roomReads++;
    return route.fulfill({ json: { ok: true, snapshot: roomReads === 1 ? snapshot(1, "open") : snapshot(2, "closed") } });
  });
  await page.route("**/api/multiplayer/room", route => {
    posts.push(route.request().postDataJSON());
    return route.fulfill({ json: { ok: true, conflict: true, snapshot: snapshot(2, "closed") } });
  });
  await page.goto("/rooms");
  const code = page.getByRole("textbox", { name: "Mã phòng" });
  await code.fill(roomId);
  await page.getByRole("button", { name: "Tham gia", exact: true }).click();
  const error = page.getByRole("alert").filter({ hasText: "Phòng đã đầy" });
  await expect(error).toBeVisible();
  const beforeRefresh = browseReads;
  await page.getByRole("button", { name: "Làm mới danh sách phòng" }).click();
  await expect.poll(() => browseReads).toBeGreaterThan(beforeRefresh);
  await expect(page.getByRole("button", { name: "Làm mới danh sách phòng" })).toBeEnabled();
  await expect(error).toBeVisible();
  await expect(code).toHaveValue(roomId);
  await expect(page).toHaveURL(/\/rooms$/);
  expect(roomReads).toBe(2);
  expect(posts).toHaveLength(1);
  expect(posts[0]).toMatchObject({ action: "join", expectedRevision: 1, slotIndex: 1 });
  // Capture the live DOM styled by the existing Room Browser CSS, not the concept.
  await error.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("room-full-after-refresh.png"), animations: "disabled" });
});

for (const [name, payload] of [
  ["missing user", { authenticated: false }],
  ["contradictory user", { authenticated: false, user: { id: "fixture" } }],
  ["unknown response", { ok: true }],
] as const) {
  test(`direct Waiting Room link rejects ${name} without resolving Guest`, async ({ page, baseURL }, testInfo) => {
    await isolate(page, new URL(baseURL!).origin);
    await page.addInitScript(value => localStorage.setItem("audition.characterCreationDraft.v1", JSON.stringify(value)), profile);
    await page.route("**/api/auth", route => route.fulfill({ json: payload }));
    let guestCalls = 0;
    await page.route("**/api/multiplayer/guest-session", route => {
      guestCalls++;
      return route.fulfill({ json: { ok: true, participantId: signedGuest } });
    });
    await page.route("**/api/multiplayer/room?roomId=" + roomId, route => route.fulfill({ status: 404, json: { ok: false, error: "Fixture room unavailable" } }));
    await page.goto("/rooms/" + roomId);
    await expect(page.getByTestId("entry-room-cover")).toContainText("Danh tính tài khoản không hợp lệ.");
    await expect(page.getByRole("link", { name: /Quay lại sảnh phòng/ })).toHaveAttribute("href", "/rooms");
    expect(guestCalls).toBe(0);
    if (name === "unknown response") await page.screenshot({ path: testInfo.outputPath("direct-room-auth-error.png"), animations: "disabled" });
  });
}

test("direct Waiting Room link still resolves a signed Guest after an explicit anonymous response", async ({ page, baseURL }) => {
  await isolate(page, new URL(baseURL!).origin);
  await page.addInitScript(value => localStorage.setItem("audition.characterCreationDraft.v1", JSON.stringify(value)), profile);
  await page.route("**/api/auth", route => route.fulfill({ json: { authenticated: false, user: null } }));
  let guestCalls = 0;
  await page.route("**/api/multiplayer/guest-session", route => {
    guestCalls++;
    return route.fulfill({ json: { ok: true, participantId: signedGuest } });
  });
  await page.route("**/api/multiplayer/room?roomId=" + roomId, route => route.fulfill({ status: 404, json: { ok: false, error: "Fixture room unavailable" } }));
  await page.goto("/rooms/" + roomId);
  await expect(page.getByTestId("entry-room-cover")).toContainText("Fixture room unavailable");
  expect(guestCalls).toBeGreaterThan(0);
});
