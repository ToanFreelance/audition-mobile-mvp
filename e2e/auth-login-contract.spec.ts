import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { POST } from "../app/api/auth/route";

const app = "https://game.test";
const provider = "https://auth-fixture.test";
const user = { id: "fixture-id", email: "player@example.test" };

async function authFixture(action: "login" | "register", payload: Record<string, unknown>) {
  const restore = new Map([
    ["NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL],
    ["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY],
    ["AUTH_REDIRECT_ORIGIN", process.env.AUTH_REDIRECT_ORIGIN],
  ]);
  const originalFetch = globalThis.fetch;
  const calls: { url: string; method?: string }[] = [];
  process.env.NEXT_PUBLIC_SUPABASE_URL = provider;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "fixture";
  process.env.AUTH_REDIRECT_ORIGIN = app;
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), method: init?.method });
    return Response.json(payload);
  };
  try {
    const response = await POST(new NextRequest(app + "/api/auth", {
      method: "POST",
      headers: { host: "game.test", origin: app, "content-type": "application/json" },
      body: JSON.stringify({ action, email: user.email, password: "fixture-password" }),
    }));
    expect(calls).toEqual([{
      url: action === "login"
        ? provider + "/auth/v1/token?grant_type=password"
        : provider + "/auth/v1/signup?redirect_to=" + encodeURIComponent(app + "/auth"),
      method: "POST",
    }]);
    return response;
  } finally {
    globalThis.fetch = originalFetch;
    for (const [key, value] of restore) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
}

for (const { name, tokens } of [
  { name: "no tokens", tokens: {} },
  { name: "missing access token", tokens: { refresh_token: "refresh-fixture" } },
  { name: "missing refresh token", tokens: { access_token: "access-fixture" } },
  { name: "empty token", tokens: { access_token: "", refresh_token: "refresh-fixture" } },
  { name: "blank token", tokens: { access_token: "access-fixture", refresh_token: "   " } },
  { name: "non-string token", tokens: { access_token: 42, refresh_token: "refresh-fixture" } },
]) {
  test(`password login rejects upstream 200 with ${name}`, async () => {
    const response = await authFixture("login", { user, ...tokens });
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.has("set-cookie")).toBe(false);
    expect(await response.json()).toEqual({ error: expect.any(String) });
  });
}

test("signup without a session retains neutral confirmation response", async () => {
  const response = await authFixture("register", { user });
  expect(response.status).toBe(200);
  expect(response.headers.has("set-cookie")).toBe(false);
  expect(await response.json()).toEqual({ ok: true, pendingConfirmation: true });
});

test("password login with both tokens issues HttpOnly cookies but keeps tokens out of JSON", async () => {
  const response = await authFixture("login", {
    user, access_token: "access-fixture", refresh_token: "refresh-fixture", expires_in: 3600,
  });
  expect(response.status).toBe(200);
  expect(response.cookies.get("audition_account_access")).toMatchObject({
    value: "access-fixture", httpOnly: true, sameSite: "lax",
  });
  expect(response.cookies.get("audition_account_refresh")).toMatchObject({
    value: "refresh-fixture", httpOnly: true, sameSite: "lax",
  });
  expect(await response.json()).toEqual({ ok: true, pendingConfirmation: false, user });
});
