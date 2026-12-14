import { expect, test } from "@playwright/test";
import { NextRequest } from "next/server";
import { GET, POST } from "../app/api/account/character/route";
import { DEFAULT_CHARACTER_CREATION_PROFILE } from "../components/character/character-profile";

const A = "f5e5cc1e-5e39-429a-9f4d-31f14c298053";
const B = "00000000-0000-4000-8000-000000000001";
const profile = { ...DEFAULT_CHARACTER_CREATION_PROFILE, name: "Test dancer" };
const fixtureOrigin = "https://account-fixture.invalid";

function request(body?: object, origin = fixtureOrigin, authenticated = true) {
  const req = new NextRequest(fixtureOrigin + "/api/account/character", {
    method: body ? "POST" : "GET",
    headers: { host: new URL(fixtureOrigin).host, origin, "content-type": "application/json" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  if (authenticated) req.cookies.set("audition_account_access", "synthetic-test-session");
  return req;
}

test("character routes bind reads and mutations to the authenticated account before storage", async () => {
  const fetchBefore = globalThis.fetch;
  const keys = ["SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "SUPABASE_SERVICE_ROLE_KEY"] as const;
  const restore = keys.map(key => [key, process.env[key]] as const);
  process.env.SUPABASE_URL = fixtureOrigin;
  process.env.NEXT_PUBLIC_SUPABASE_URL = fixtureOrigin;
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_synthetic_fixture";
  process.env.SUPABASE_SERVICE_ROLE_KEY = "sb_secret_synthetic_fixture";
  let owner = A;
  let row: { user_id: string; profile: typeof profile; revision: number; updated_at: string } | null = null;
  let providerReads = 0;
  const writes: { method: string; target: string | null }[] = [];
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    expect(url.origin).toBe(fixtureOrigin);
    if (url.pathname === "/auth/v1/user") return Response.json({ id: owner, email: "not-returned@example.invalid" });
    expect(url.pathname).toBe("/rest/v1/player_characters");
    const method = init?.method;
    if (method === "GET") {
      providerReads++;
      expect(url.searchParams.get("user_id")).toBe("eq." + owner);
      return Response.json(row ? [row] : []);
    }
    const value = JSON.parse(String(init?.body));
    writes.push({ method: method!, target: method === "POST" ? value.user_id : url.searchParams.get("user_id") });
    row = { user_id: owner, profile: value.profile, revision: value.revision, updated_at: "synthetic" };
    return Response.json([row]);
  };
  try {
    const empty = await GET(request());
    expect(empty.headers.get("cache-control")).toBe("no-store");
    expect(await empty.json()).toEqual({ ok: true, ownerId: A, profile: null, revision: null, updatedAt: null });
    expect(providerReads).toBe(1);
    // The editor was verified for A. An account switch made B's receipt current.
    owner = B;
    for (const expectedOwnerId of [A, null, undefined, "invalid"]) {
      const denied = await POST(request({ expectedOwnerId, profile, expectedRevision: null }));
      expect(denied.status).toBe(409);
      expect(await denied.json()).toEqual({ code: "CHARACTER_OWNER_MISMATCH", error: expect.any(String) });
    }
    expect((await POST(request({ expectedOwnerId: B, profile }, "https://other.invalid"))).status).toBe(403);
    expect((await POST(request({ expectedOwnerId: B, profile }, fixtureOrigin, false))).status).toBe(401);
    expect(providerReads).toBe(1);
    expect(writes).toEqual([]);

    const created = await POST(request({ expectedOwnerId: B, profile, expectedRevision: null }));
    expect(created.status).toBe(200);
    expect(await created.json()).toMatchObject({ ok: true, ownerId: B, revision: 1 });
    const existing = await GET(request());
    expect(await existing.json()).toMatchObject({ ok: true, ownerId: B, profile, revision: 1 });
    const stale = await POST(request({ expectedOwnerId: B, profile, expectedRevision: null }));
    expect(stale.status).toBe(409);
    const updated = await POST(request({ expectedOwnerId: B, profile, expectedRevision: 1 }));
    expect(await updated.json()).toMatchObject({ ok: true, ownerId: B, revision: 2 });
    expect(writes).toEqual([{ method: "POST", target: B }, { method: "PATCH", target: "eq." + B }]);
  } finally {
    globalThis.fetch = fetchBefore;
    for (const [key, value] of restore) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});
