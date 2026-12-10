import test from "node:test";
import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fixtureFile, publishFixture, waitForFixture } from "./recovery-fixture-files.mjs";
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


test("signed app reset state is valid at 299s and denied at 300s", () => {
  const {cookie}=createRecoveryState(email,key,now);
  assert.ok(readRecoveryState(cookie,key,now+299000));
  assert.ok(readRecoveryState(cookie,key,now+299999));
  assert.equal(readRecoveryState(cookie,key,now+300000),null);
  assert.equal(readRecoveryState(cookie,key,now+300001),null);
});
test("fixture mailbox waits for late publication and ignores stale and unrelated records", async () => {
  const dir=mkdtempSync(join(tmpdir(),"e06-fixture-"));
  const mailbox=join(dir,"recovery-code");
  const other="fixture-other@example.test";
  const expected={email,code:"code",wrong:"other-account-code"};
  try {
    assert.notEqual(fixtureFile(mailbox,email),fixtureFile(mailbox,other));
    writeFileSync(fixtureFile(mailbox,email),JSON.stringify({email:other,code:"stale",wrong:"stale"}));
    await assert.rejects(waitForFixture(mailbox,email,20),/did not become ready/);
    const readiness=waitForFixture(mailbox,email,3000);
    publishFixture(mailbox,{email:other,code:"unrelated",wrong:"unrelated"});
    publishFixture(mailbox,expected);
    assert.deepEqual(await readiness,expected);
    assert.deepEqual(await waitForFixture(mailbox,email,200),expected);
  } finally {
    rmSync(dir,{recursive:true,force:true});
  }
});

test("legacy 15-minute cookie cannot become valid in its final five minutes", () => {
  const tag=(domain,value)=>createHmac("sha256",Buffer.from(key,"hex")).update(domain+"\0"+value).digest("base64url");
  const payload=["A".repeat(43),now+900000,tag("email",email)].join(".");
  const oldCookie=payload+"."+tag("state",payload);
  for(const ms of [0,599999,600000,600001,899999,900000]) {
    assert.equal(readRecoveryState(oldCookie,key,now+ms),null,`legacy cookie allowed after ${ms} ms`);
  }
});
