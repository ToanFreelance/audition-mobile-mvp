import { expect, test, type Page } from "@playwright/test";

const synthetic = { id: "f5e5cc1e-5e39-429a-9f4d-31f14c298053", email: "pc1@example.invalid" };
const allowAuthFixture = (page: Page) => page.route("**/*", route => {
  const request = route.request();
  if (new URL(request.url()).origin !== new URL(page.url()).origin && page.url() !== "about:blank") {
    return route.abort();
  }
  return route.continue();
});

test("unknown session presents retry, then recovers an existing account rather than a guest", async ({ page }) => {
  await allowAuthFixture(page);
  let connected = false;
  let mutations = 0;
  await page.route("**/api/auth", route => {
    if (route.request().method() !== "GET") { mutations++; return route.abort(); }
    return connected ? route.fulfill({ json: { authenticated: true, user: synthetic } })
      : route.fulfill({ status: 503, json: { error: "temporarily unavailable" } });
  });
  await page.route("**/api/account/character", route => route.fulfill({
    json: { ok: true, profile: { characterAssetId: "m3-neurohacker" } },
  }));
  await page.route("**/rooms", route => route.fulfill({ contentType: "text/html", body: "<title>Fixture rooms</title>" }));
  await page.goto("/auth");
  await expect(page.getByTestId("auth-session-retry")).toBeVisible();
  await expect(page.getByTestId("auth-submit")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Room Browser", exact: true })).toHaveCount(0);
  connected = true;
  await page.getByRole("button", { name: "THỬ LẠI", exact: true }).click();
  await expect(page).toHaveURL(/\/rooms$/);
  expect(mutations).toBe(0);
});

test("malformed success is not treated as anonymous; confirmed anonymous restores the form", async ({ page }) => {
  await allowAuthFixture(page);
  let ready = false;
  await page.route("**/api/auth", route => route.fulfill({
    json: ready ? { authenticated: false, user: null } : { ok: true },
  }));
  await page.goto("/auth?mode=register");
  await expect(page.getByTestId("auth-session-retry")).toBeVisible();
  ready = true;
  await page.getByRole("button", { name: "THỬ LẠI", exact: true }).click();
  await expect(page.getByRole("button", { name: /^tạo tài khoản$/i })).toBeVisible();
  await expect(page.getByRole("link", { name: "Character Studio", exact: true })).toHaveCount(0);
});

test("contradictory session payload does not unlock anonymous navigation", async ({ page }) => {
  await allowAuthFixture(page);
  let payload: unknown = { authenticated: false, user: synthetic };
  await page.route("**/api/auth", route => route.fulfill({ json: payload }));
  await page.goto("/auth");
  const retry = page.getByRole("button", { name: "THỬ LẠI", exact: true });
  await expect(retry).toBeVisible();
  await expect(page.getByTestId("auth-submit")).toHaveCount(0);
  await expect(page.getByRole("link", { name: "Room Browser", exact: true })).toHaveCount(0);
  payload = { authenticated: false, user: null };
  await retry.click();
  await expect(page.getByTestId("auth-submit")).toBeVisible();
});

test("profile failure after successful login keeps Enter Game and retries without sending password again", async ({ page }) => {
  await allowAuthFixture(page);
  let posts = 0;
  let healthy = false;
  await page.route("**/api/auth", route => {
    if (route.request().method() === "POST") {
      posts++;
      return route.fulfill({ json: { ok: true, pendingConfirmation: false, user: synthetic } });
    }
    return route.fulfill({ json: { authenticated: false, user: null } });
  });
  await page.route("**/api/account/character", route => healthy
    ? route.fulfill({ json: { ok: true, profile: { name: "QA Account", characterAssetId: "m3-neurohacker" } } })
    : route.fulfill({ status: 503, json: { error: "profile unavailable" } }));
  await page.route("**/rooms", route => route.fulfill({ contentType: "text/html", body: "<title>Rooms destination fixture</title>" }));
  await page.goto("/auth");
  await page.getByTestId("auth-email").fill(synthetic.email);
  await page.getByTestId("auth-password").fill("local-fixture-password");
  await page.getByTestId("auth-submit").click();
  await expect(page.getByTestId("auth-enter-game")).toBeEnabled();
  await expect(page.getByTestId("auth-password")).toHaveCount(0);
  healthy = true;
  await page.getByTestId("auth-enter-game").click();
  await expect(page).toHaveURL(/\/rooms$/);
  expect(posts).toBe(1);
});

test("email confirmation adopts once, strips the fragment, and retries only session lookup", async ({ page }) => {
  await allowAuthFixture(page);
  let connected = false;
  let adopted = 0;
  await page.route("**/api/auth", route => {
    if (route.request().method() === "POST") {
      adopted++;
      expect(route.request().postDataJSON().action).toBe("adopt");
      return route.fulfill({ json: { ok: true, user: synthetic } });
    }
    return connected ? route.fulfill({ json: { authenticated: true, user: synthetic } })
      : route.fulfill({ status: 503, json: { error: "offline" } });
  });
  await page.goto("/?account=1#access_token=synthetic-confirmation&refresh_token=synthetic-refresh");
  await expect(page.getByTestId("auth-session-retry")).toBeVisible();
  expect(new URL(page.url()).hash).toBe("");
  connected = true;
  await page.getByRole("button", { name: "THỬ LẠI", exact: true }).click();
  await expect(page.getByText("Email đã xác nhận. Tài khoản đã đăng nhập.")).toBeVisible();
  expect(adopted).toBe(1);
});

test("interrupted or incomplete profile response cannot route into Creator and remains retryable", async ({ page }) => {
  await allowAuthFixture(page);
  await page.clock.install();
  let mode: "hanging" | "malformed" | "good" = "hanging";
  let profileReads = 0;
  await page.route("**/api/auth", route => route.fulfill({ json: { authenticated: true, user: synthetic } }));
  await page.route("**/api/account/character", async route => {
    profileReads++;
    if (mode === "hanging") {
      // The virtual browser clock fires the component's abort without a real 12s sleep.
      await new Promise<void>(resolve => route.request().frame().page().once("requestfailed", () => resolve()));
      return;
    }
    return route.fulfill({ json: mode === "malformed" ? { ok: true }
      : { ok: true, profile: { characterAssetId: "m3-neurohacker" } } });
  });
  await page.route("**/rooms", route => route.fulfill({ contentType: "text/html", body: "<title>Rooms fixture</title>" }));
  const enter = page.getByTestId("auth-enter-game");
  const failure = page.getByRole("alert").filter({ hasText: "Không xác minh được nhân vật" });
  await page.goto("/auth");
  await expect.poll(() => profileReads).toBe(1);
  await page.clock.fastForward(12_100);
  await expect(failure).toBeVisible();
  await expect(page).toHaveURL(/\/auth$/);
  mode = "malformed";
  await enter.click();
  await expect(failure).toBeVisible();
  await expect(page).toHaveURL(/\/auth$/);
  mode = "good";
  await enter.click();
  await expect(page).toHaveURL(/\/rooms$/);
  expect(profileReads).toBe(3);
});
