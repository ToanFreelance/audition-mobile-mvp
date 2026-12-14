import { expect, test, type Page } from "@playwright/test";
import { DEFAULT_CHARACTER_CREATION_PROFILE } from "../components/character/character-profile";

const user = { id: "f5e5cc1e-5e39-429a-9f4d-31f14c298053", email: "creator@example.invalid" };
const account = { authenticated: true, user };
const empty = { ok: true, ownerId: user.id, profile: null, revision: null };
const other = "00000000-0000-4000-8000-000000000001";
const ownerDraft = "audition.accountCharacterCreatorDraft.v1:";
const nameInput = (page: Page) => page.getByRole("textbox", {name: "Tên nhân vật", exact: true});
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
    await expect(page.getByTestId("creator-logout")).toHaveAccessibleName("Đăng xuất");
    expect(profile).toBe(1);
    expect(auth).toBe(2);
    expect(await draftEvents(page)).toEqual([]);
  });
}

test("only explicit successful profile formats enable creation or redirect", async ({ page, baseURL }) => {
  await protectFixture(page, baseURL!);
  const variants = [{ ok: true }, { ok: false, profile: null, revision: null },
    { ...empty, profile: {}, revision: 1 }, { ...empty, revision: 3 },
    { ...empty, profile: { characterAssetId: "m3-neurohacker" }, revision: 2 }];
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
    await expect(page.getByTestId("creator-logout")).toHaveAccessibleName("Đăng xuất");
    expect(calls).toBe(2);
    expect(await draftEvents(page)).toEqual([]);
  });
}

test("explicit anonymous retry redirects to account entry without opening legacy draft", async ({ page, baseURL }) => {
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
  await expect(page).toHaveURL(/\/auth$/);
  await expect(page.getByTestId("auth-submit")).toBeVisible();
  expect(await draftEvents(page)).toEqual([]);
  await expect(page.getByTestId("entry-continue-rooms")).toHaveCount(0);
});


test("matching empty account restores its same-tab name and look only after server readback", async ({ page, baseURL }) => {
  await protectFixture(page, baseURL!);
  await page.route("**/api/auth", route => route.fulfill({ json: account }));
  let continueRead = () => {};
  let reads = 0;
  await page.route("**/api/account/character", async (route) => {
    if (++reads === 2) await new Promise<void>(resolve => { continueRead = resolve; });
    return route.fulfill({ json: empty });
  });
  await page.goto("/character/create");
  await expect(nameInput(page)).toBeEnabled();
  await nameInput(page).fill("Draft dancer");
  await page.getByTestId("creator-gender-male").click();
  await page.reload();
  await expect.poll(() => reads).toBe(2);
  await expect(nameInput(page)).toBeDisabled();
  await expect(nameInput(page)).toHaveValue("");
  continueRead();
  await expect(nameInput(page)).toHaveValue("Draft dancer");
  await expect(page.getByTestId("c2-character-creation")).toHaveAttribute("data-character-asset", "m3-neurohacker");
  expect(await draftEvents(page)).toEqual([]);
});

test("mismatched and ownerless profile receipts cannot reveal a seeded draft", async ({ page, baseURL }) => {
  await protectFixture(page, baseURL!);
  const seeded = { ownerId: user.id, profile: { ...DEFAULT_CHARACTER_CREATION_PROFILE, name: "A prior draft" } };
  await page.addInitScript(({ key, seeded }) => sessionStorage.setItem(key, JSON.stringify(seeded)),
    { key: ownerDraft + user.id, seeded });
  await page.route("**/api/auth", route => route.fulfill({ json: account }));
  let results = 0;
  await page.route("**/api/account/character", route => route.fulfill({ json: [
    { ...empty, ownerId: other },
    { ...empty, ownerId: other, profile: seeded.profile, revision: 1 },
    { ok: true, profile: null, revision: null },
    { ...empty, ownerId: "bad" },
    empty,
  ][results++] }));
  await page.goto("/character/create");
  for (let index = 0; index < 4; index++) {
    await expectClosed(page);
    await expect(nameInput(page)).toBeDisabled();
    await expect(nameInput(page)).toHaveValue("");
    await page.getByRole("button", { name: retryName, exact: true }).click();
  }
  await expect(nameInput(page)).toHaveValue("A prior draft");
  expect(results).toBe(5);
});

test("pagehide revokes old editor, restore coalesces requests, and stale GET cannot reveal a prior draft", async ({ page, baseURL }) => {
  await protectFixture(page, baseURL!);
  let actor = account;
  let held = false;
  let completeStaleRead = () => {};
  let profiles = 0;
  await page.route("**/api/auth", route => route.fulfill({ json: actor }));
  await page.route("**/api/account/character", async route => {
    const ownerId = actor.user.id;
    profiles++;
    if (held) await new Promise<void>(resolve => { completeStaleRead = resolve; });
    // Aborted browser requests may reject fixture fulfillment. The exact
    // stale response must not re-open the editor either way.
    try { await route.fulfill({ json: { ...empty, ownerId } }); } catch {}
  });
  const hide = () => page.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted: true })));
  const show = () => page.evaluate(() => {
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    window.dispatchEvent(new Event("focus"));
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await page.goto("/character/create");
  await nameInput(page).fill("A prior draft");
  await hide();
  await expect(nameInput(page)).toHaveValue("");
  await expect(nameInput(page)).toBeDisabled();
  held = true;
  await show();
  await expect.poll(() => profiles).toBe(2);
  await hide();
  held = false;
  actor = { authenticated: true, user: { ...user, id: other } };
  await show();
  await expect(nameInput(page)).toBeEnabled();
  completeStaleRead();
  await expect(nameInput(page)).toHaveValue("");
  expect(profiles).toBe(3);
  expect(await page.evaluate(key => sessionStorage.getItem(key), ownerDraft + user.id)).toContain("A prior draft");
});

test("confirmed logout clears only the named account's same-tab draft", async ({ page, baseURL }) => {
  await protectFixture(page, baseURL!);
  const origin = new URL(baseURL!).origin;
  let posts = 0;
  await page.route(origin + "/auth", route => route.fulfill({ contentType: "text/html", body: "<title>Signed out fixture</title>" }));
  await page.route("**/api/auth", route => {
    if (route.request().method() === "GET") return route.fulfill({ json: account });
    return route.fulfill(++posts === 1 ? { status: 503, json: { ok: false } } : { json: { ok: true } });
  });
  await page.route("**/api/account/character", route => route.fulfill({ json: empty }));
  await page.goto("/character/create");
  await nameInput(page).fill("Owner draft");
  await page.evaluate(key => sessionStorage.setItem(key, "Other draft stays"), ownerDraft + other);
  await page.getByTestId("creator-logout").click();
  await expect(page.getByTestId("c2-character-creation").getByRole("alert")).toContainText("Không thể đăng xuất");
  await expect(nameInput(page)).toHaveValue("Owner draft");
  await page.getByTestId("creator-logout").click();
  await expect(page).toHaveURL(/\/auth$/);
  expect(await page.evaluate(key => sessionStorage.getItem(key), ownerDraft + user.id)).toBeNull();
  expect(await page.evaluate(key => sessionStorage.getItem(key), ownerDraft + other)).toBe("Other draft stays");
});
