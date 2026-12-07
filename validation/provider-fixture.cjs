// Loopback test only. No upstream auth calls or real credentials.
const { createHash, randomUUID } = require("node:crypto");
const { writeFileSync } = require("node:fs");
const original = globalThis.fetch;
const flows = new Map();
const ok = value => Response.json(value);
const error = status => Response.json({ internal: "fixture must never leak" }, {status});
globalThis.fetch = async (input, init) => {
  const url = new URL(typeof input === "string" ? input : input.url ?? input.href);
  if (url.hostname !== "fake-auth.example.test") return original(input, init);
  const data = init?.body ? JSON.parse(init.body) : {};
  if (url.pathname === "/auth/v1/recover") {
    if (data.email === "unknown@example.test") return error(404);
    if (data.email === "limited@example.test") return error(429);
    if (data.code_challenge_method !== "s256" || url.searchParams.get("redirect_to") !== "http://127.0.0.1:3147/auth/recovery") return error(422);
    const code = randomUUID();
    const wrong = randomUUID();
    flows.set(code, data);
    flows.set(wrong, { ...data, email: "different@example.test" });
    writeFileSync(process.env.E06_FIXTURE_CODE, JSON.stringify({code, wrong}), { mode: 0o600 });
    return ok({});
  }
  if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
    const flow = flows.get(data.auth_code);
    if (!flow || createHash("sha256").update(data.code_verifier).digest("base64url") !== flow.code_challenge) return error(400);
    flows.delete(data.auth_code);
    return ok({ access_token:"fixture-recovery-token", user:{id:"fixture-account", email:flow.email} });
  }
  if (url.pathname === "/auth/v1/user" && init.method === "PUT") {
    return init.headers.authorization === "Bearer fixture-recovery-token" ? ok({id:"fixture-account"}) : error(403);
  }
  return error(400);
};
