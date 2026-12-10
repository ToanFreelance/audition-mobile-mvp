import { expect, test, type Page } from "@playwright/test";

const user = { id: "f5e5cc1e-5e39-429a-9f4d-31f14c298053", email: "creator@example.invalid" };
const account = { authenticated: true, user };
const empty = { ok: true, profile: null, revision: null };
const draftKey = "audition.characterCreationDraft.v1";
const retryName = "THỬ LẠI";
const create = (page: Page) => page.getByTestId("c2-confirm-character");

async function protectFixture(page: Page, baseURL: string) {
  const origin = new URL(baseURL).origin;
  await page.route("**/*", route => new URL(route.request().url()).origin === origin
    ? route.continue() : route.abort());
  await page.addInitScript(key => {
    const get = Storage.prototype.getItem;
    const set = Storage.prototype.setItem;
    const events: string[] = [];
    Object.assign(window, { creatorFixtureDraftEvents: events });
    Storage.prototype.getItem = function (item) {
      if (item === key) events.push("read");
      return get.call(this, item);
    };
    Storage.prototype.setItem = function (item, value) {
      if (item === key) events.push("write");
      return set.call(this, item, value);
    };
  }, draftKey);
}

const draftEvents = (page: Page) => page.evaluate(() =>
  (window as unknown as { creatorFixtureDraftEvents: string[] }).creatorFixtureDraftEvents);

async function expectClosed(page: Page) {
  await expect(page.getByTestId("c2-character-creation").getByRole("alert")).toContainText("Không");
  await expect(page.getByRole("button", { name: retryName, exact: true })).toBeVisible();
  await expect(page.getByTestId("entry-continue-rooms")).toHaveCount(0);
  await expect(page).toHaveURL(/\/character\/create$/);
  expect(await draftEvents(page)).toEqual([]);
}

for (const [label, payload] of [
  ["missing Auth fields", { ok: true }],
  ["contradictory anonymous Auth", { authenticated: false, user }],
  ["authenticated without UUID", { authenticated: true, user: { id: "bogus" } }],
  ["authenticated with wrong UUID version", { authenticated: true, user: { id: "f5e5cc1e-5e39-029a-9f4d-31f14c298053" } }],
  ["authenticated with wrong UUID variant", { authenticated: true, user: { id: "f5e5cc1e-5e39-429a-7f4d-31f14c298053" } }],
] as const) {
  test(`${label} blocks Creator before a confirmed retry`, async ({ page, baseURL }) => {
    await protectFixture(page, baseURL!);
    let ready = false, auth = 0, profile = 0;
    await page.route("**/api/auth", route => {
      expect(route.request().method()).toBe("GET");
      auth++;
      return route.fulfill({ json: ready ? account : payload });
    });
    await page.route("**/api/account/character", route => {
      expect(route.request().method()).toBe("GET");
      profile++;
      return route.fulfill({ json: empty });
    });
    await page.goto("/character/create");
    await expectClosed(page);
    expect(profile).toBe(0);
    ready = true;
    await page.getByRole("button", { name: retryName, exact: true }).click();
    await expect(page.getByTestId("creator-account-link")).toHaveAccessibleName("Quản lý tài khoản");
    expect(profile).toBe(1);
    expect(auth).toBe(2);
    expect(await draftEvents(page)).toEqual([]);
  });
}

test("only explicit successful profile formats enable creation or redirect", async ({ page, baseURL }) => {
  await protectFixture(page, baseURL!);
  const variants = [{ ok: true }, { ok: false, profile: null, revision: null },
    { ok: true, profile: {}, revision: 1 }, { ok: true, profile: null, revision: 3 },
    { ok: true, profile: { characterAssetId: "m3-neurohacker" }, revision: 2 }];
  let profile = 0;
  await page.route("**/api/auth", route => route.fulfill({ json: account }));
  await page.route("**/api/account/character", route => {
    expect(route.request().method()).toBe("GET");
    return route.fulfill({ json: variants[profile++] });
  });
  await page.route("**/rooms", route => route.fulfill({ contentType: "text/html", body: "<title>Fixture rooms</title>" }));
  await page.goto("/character/create");
  for (let i = 0; i < variants.length - 1; i++) {
    await expectClosed(page);
    await page.getByRole("button", { name: retryName, exact: true }).click();
  }
  await expect(page).toHaveURL(/\/rooms$/);
  expect(profile).toBe(5);
});

for (const endpoint of ["/api/auth", "/api/account/character"] as const) {
  test(`stalled ${endpoint} aborts, then retries without Guest storage`, async ({ page, baseURL }) => {
    await protectFixture(page, baseURL!);
    await page.clock.install();
    await page.route("**/api/auth", route => route.fulfill({ json: account }));
    await page.route("**/api/account/character", route => route.fulfill({ json: empty }));
    let calls = 0;
    await page.route("**" + endpoint, route => {
      if (++calls === 1) return; // Withhold headers until AbortController cancels this request.
      return route.fulfill({ json: endpoint === "/api/auth" ? account : empty });
    });
    await page.goto("/character/create");
    await expect.poll(() => calls).toBe(1);
    await expect(create(page)).toBeDisabled();
    const aborted = page.waitForEvent("requestfailed", { predicate: req => req.url().endsWith(endpoint) });
    await page.clock.fastForward(12_100);
    await expectClosed(page);
    await aborted;
    await page.getByRole("button", { name: retryName, exact: true }).click();
    await expect(page.getByTestId("creator-account-link")).toHaveAccessibleName("Quản lý tài khoản");
    expect(calls).toBe(2);
    expect(await draftEvents(page)).toEqual([]);
  });
}

test("explicit anonymous retry unlocks Guest draft read only after Auth verification", async ({ page, baseURL }) => {
  await protectFixture(page, baseURL!);
  let ready = false;
  await page.route("**/api/auth", route => !ready
    ? route.fulfill({ status: 503, json: { error: "offline" } })
    : route.fulfill({ json: { authenticated: false, user: null } }));
  await page.route("**/api/account/character", () => { throw new Error("Guest must not fetch account profile"); });
  await page.goto("/character/create");
  await expectClosed(page);
  ready = true;
  await page.getByRole("button", { name: retryName, exact: true }).click();
  await expect.poll(() => draftEvents(page)).toEqual(["read"]);
  await expect(page.getByTestId("creator-account-link")).toHaveAccessibleName("Đăng nhập");
  await expect(page.getByTestId("entry-continue-rooms")).toHaveCount(0);
});
