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
test("immutable subject binds owner, repository and exact R2 branch",()=>{
  a.equal(x.SUB,"repo:ToanFreelance@80197261/audition-mobile-mvp@1346275720:ref:refs/heads/work/pc1-golden-qa-hosted-r3");
});
test("identity probe uses separate audience and fixed subject classification",()=>{
  a.equal(x.identityAudience, x.AUDIENCE+".identity");
  a.equal(x.subjectClass(x.SUB),"immutable");
  a.equal(x.subjectClass(x.LEGACY_SUB),"legacy");
  a.equal(x.subjectClass("private unexpected input"),"other");
});
test("direct HTTP classification refuses unapproved redirects and arbitrary values",()=>{
  a.equal(x.httpOutcome(302,"https://vercel.com/sso-api?secret=hidden"),"vercel-sso");
  a.equal(x.httpOutcome(302,"https://unrelated.invalid/sso-api"),"redirect");
  a.equal(x.httpOutcome(403,""),"http-403");
  a.equal(x.httpOutcome(200,""),"http-200");
});
test("Auth browser may read only the exact bodyless session initializer",()=>{
  a.equal(x.classify(x.ORIGIN+"/api/auth","GET",null),"auth-session");
  for(const [u,m,b] of [[x.ORIGIN+"/api/auth?x=1","GET",null],[x.ORIGIN+"/api/auth","HEAD",null],[x.ORIGIN+"/api/auth","POST",null],[x.ORIGIN+"/api/auth","GET","{}"],[x.ORIGIN+"/api/profile","GET",null],["https://example.test/api/auth","GET",null]])a.equal(x.classify(u,m,b),"deny");
});
test("session read accepts explicit anonymous only",()=>{
  const good={authenticated:false,user:null};
  a.equal(x.isAnonymousSession(good),true);
  for(const data of [null,{}, {authenticated:false}, {authenticated:false,user:{}},{authenticated:true,user:null},{authenticated:true,user:{id:"must-not-be-used"}}]) a.equal(x.isAnonymousSession(data),false);
});
