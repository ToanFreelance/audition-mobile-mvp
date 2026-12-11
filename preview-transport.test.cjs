"use strict";
const { test }=require("node:test");
const a=require("node:assert/strict");const x=require("./preview-transport.cjs");
test("only exact origin can receive the token",()=>{
  a.equal(x.classify(x.ORIGIN+"/auth","GET"),"read");
  a.equal(x.classify(x.ORIGIN+"/_next/static/chunks/main.js","GET"),"read");
  for(const p of ["/auth?redirect=/rooms","/api/profile","/api/multiplayer/rooms","/admin","/tools","/_next/data/test/rooms.json"])
    a.equal(x.classify(x.ORIGIN+p,"GET"),"deny");
  for(const u of ["https://example.com/auth", x.ORIGIN.replace(".app",".app.example.com")+"/auth",x.ORIGIN.replace("https:","http:")+"/auth"])
    a.equal(x.classify(u,"GET"),"deny");
});
test("denies all writes except bodyless exact clock POST",()=>{
  a.equal(x.classify(x.ORIGIN+"/api/multiplayer/clock","POST"),"clock");
  for(const [p,b] of [["/api/multiplayer/room",null],["/api/multiplayer/clock?a=1",null],["/api/multiplayer/clock","{}"]])
    a.equal(x.classify(x.ORIGIN+p,"POST",b),"deny");
});
test("requires exact immutable GitHub workflow and fresh claims",()=>{
  const sha="a".repeat(40),now=1000;
  const c={iss:x.ISSUER,aud:x.AUDIENCE,repository_id:"1346275720",repository_owner_id:"80197261",ref:x.REF,sub:x.SUB,workflow_ref:x.WORKFLOW_REF,workflow_sha:sha,sha,event_name:"push",runner_environment:"github-hosted",iat:now,exp:now+300};
  a.equal(x.claimsMatch(c,sha,now),true);
  for(const bad of [{sub:"repo:unrelated"},{workflow_sha:"b".repeat(40)},{ref:"refs/heads/main"},{event_name:"pull_request"},{exp:now},{iat:now+60},{repository_id:"1"}])
    a.equal(x.claimsMatch({...c,...bad},sha,now),false);
});
