import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRecoveryState, matchesRecoveryAccount, normalizeRecoveryEmail,
  readRecoveryState, recoveryOrigin } from "../lib/account-recovery.ts";

const key = "12".repeat(32), email = "fictional@example.test", now = 1800000000000;
test("trusted redirect allowlist: HTTPS and bare host only outside local dev", () => {
  assert.equal(recoveryOrigin("https://preview.example.test", true), "https://preview.example.test");
  for (const value of [undefined,"http://127.0.0.1:3147","https://a.test/path","https://user@a.test",
    "https://a.test/#fragment","https://a.test/?next=other"]) assert.equal(recoveryOrigin(value,true),null);
  assert.equal(recoveryOrigin("http://127.0.0.1:3147", false), "http://127.0.0.1:3147");
  assert.equal(recoveryOrigin("http://preview.example.test", false), null);
});
test("PKCE state binds a random verifier and normalized account; does not carry clear email", () => {
  const flow = createRecoveryState(email,key,now);
  const state = readRecoveryState(flow.cookie,key,now);
  assert.equal(flow.challenge,createHash("sha256").update(state.verifier).digest("base64url"));
  assert.notEqual(flow.challenge,createRecoveryState(email,key,now).challenge);
  assert.equal(matchesRecoveryAccount(" Fictional@example.test ",state.emailTag,key),true);
  assert.equal(matchesRecoveryAccount("different@example.test",state.emailTag,key),false);
  assert.equal(flow.cookie.includes(email),false);
});
test("missing, modified, expired, wrong-key and future-issued state rejected", () => {
  const flow = createRecoveryState(email,key,now);
  assert.equal(readRecoveryState(undefined,key,now),null);
  assert.equal(readRecoveryState(flow.cookie.replace(/^./, c=>c==="A"?"B":"A"),key,now),null);
  assert.equal(readRecoveryState(flow.cookie,key,now+900000),null);
  assert.equal(readRecoveryState(flow.cookie,"ab".repeat(32),now),null);
  assert.equal(readRecoveryState(flow.cookie,key,now-1000),null);
});
test("reject invalid or oversized email",()=>{
  for(const value of [null,false,"user", "a@a@test.test", "a b@x.test","x".repeat(255)+"@x.test"]) {
    assert.equal(normalizeRecoveryEmail(value),null);
  }
});
