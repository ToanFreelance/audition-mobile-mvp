"use strict";
const { createPublicKey, verify } = require("node:crypto");
const ORIGIN = "https://audition-mobile-o3tt534hr-toan-freelances-projects.vercel.app";
const ISSUER = "https://token.actions.githubusercontent.com";
const AUDIENCE = "urn:danceup:pc1:golden-qa:hosted:v1";
const REF = "refs/heads/work/pc1-golden-qa-hosted-r3";
const identityAudience = AUDIENCE + ".identity";
const LEGACY_SUB = "repo:ToanFreelance/audition-mobile-mvp:ref:" + REF;
const SUB = "repo:ToanFreelance@80197261/audition-mobile-mvp@1346275720:ref:" + REF;
const subjectClass = value => value===SUB ? "immutable" : value===LEGACY_SUB ? "legacy" : "other";
function httpOutcome(status, location) {
  if (!Number.isInteger(status) || status < 100 || status > 599) return "unknown";
  if (status>=300 && status<400) {
    try {
      const url=new URL(location);
      if(url.origin==="https://vercel.com"&&url.pathname==="/sso-api")return "vercel-sso";
    } catch {}
    return "redirect";
  }
  return "http-"+status;
}
const isAnonymousSession = v => Boolean(v && v.authenticated===false && v.user===null);
const stages = new Set(["token-issue","token-signature","token-claims","auth-http","browser-launch","browser-auth-render","browser-auth-session","clock","internal"]);
class ProbeFailure extends Error {
  constructor(stage){super("probe-failed");this.stage=stages.has(stage)?stage:"internal";}
}
async function at(stage, fn) {
  try {return await fn();} catch {throw new ProbeFailure(stage);}
}
const WORKFLOW_REF = "ToanFreelance/audition-mobile-mvp/.github/workflows/pc1-hosted-qa.yml@" + REF;
const HEADER = "x-vercel-trusted-oidc-idp-token";
const requestOptions = () => ({ redirect: "error", signal: AbortSignal.timeout(8000) });
const b64 = text => Buffer.from(text, "base64url");

function classify(url, method, body) {
  const u = new URL(url);
  if (u.origin !== ORIGIN || u.username || u.password || u.hash) return "deny";
  if (method === "GET" && u.pathname === "/api/auth" && !u.search && body == null) return "auth-session";
  if ((method === "GET" || method === "HEAD") &&
      ((u.pathname === "/auth" && !u.search) || u.pathname.startsWith("/_next/static/") ||
      (u.pathname === "/favicon.ico" && !u.search))) return "read";
  if (method === "POST" && u.pathname === "/api/multiplayer/clock" && !u.search && !body) return "clock";
  return "deny";
}

function claimsMatch(c, sha, now, audience=AUDIENCE, enforceSubject=true) {
  if (!/^[a-f0-9]{40}$/.test(sha ?? "")) return false;
  const expected = {
    iss: ISSUER, aud: audience, repository_id: "1346275720",
    repository_owner_id: "80197261", ref: REF, workflow_ref: WORKFLOW_REF,
    workflow_sha: sha, sha, event_name: "push", runner_environment: "github-hosted",
  };
  return (!enforceSubject||c.sub===SUB) && Object.entries(expected).every(([k, v]) => c[k] === v) &&
    Number.isInteger(c.iat) && c.iat <= now + 30 &&
    Number.isInteger(c.exp) && c.exp > now + 15 && c.exp - c.iat <= 600 &&
    (c.nbf == null || Number.isInteger(c.nbf) && c.nbf <= now + 30);
}

async function mint(audience=AUDIENCE) {
  const {value,h,p,s,header,claims} = await at("token-issue",async()=>{
    const request = new URL(process.env.ACTIONS_ID_TOKEN_REQUEST_URL);
    if (request.protocol !== "https:" || request.username || request.password || request.port ||
        !request.hostname.endsWith(".actions.githubusercontent.com")) throw Error();
    request.searchParams.set("audience", audience);
    const response = await fetch(request, {...requestOptions(),
      headers: { authorization: "Bearer " + process.env.ACTIONS_ID_TOKEN_REQUEST_TOKEN },
    });
    if (!response.ok) throw Error();
    const { value } = await response.json();
    const parts = typeof value === "string" ? value.split(".") : [];
    if (parts.length !== 3) throw Error();
    const [h,p,s] = parts;
    return {value,h,p,s,header:JSON.parse(b64(h)),claims:JSON.parse(b64(p))};
  });
  await at("token-signature",async()=>{
    if(header.alg!=="RS256")throw Error();
    const d = await fetch(ISSUER + "/.well-known/openid-configuration", requestOptions());
    if (!d.ok) throw Error();
    const config = await d.json();
    if (config.issuer !== ISSUER || new URL(config.jwks_uri).origin !== ISSUER) throw Error();
    const keys = await fetch(config.jwks_uri,requestOptions());
    if (!keys.ok) throw Error();
    const jwk = (await keys.json()).keys.find(k=>k.kid===header.kid && k.kty==="RSA");
    if (!jwk || !verify("RSA-SHA256",Buffer.from(h+"."+p),createPublicKey({key:jwk,format:"jwk"}),b64(s))) throw Error();
  });
  const now=Math.floor(Date.now()/1000);
  if(!claimsMatch(claims,process.env.GITHUB_SHA,now,audience,false))throw new ProbeFailure("token-claims");
  const subject=subjectClass(claims.sub);
  if(audience===identityAudience) {
    console.log(JSON.stringify({stage:"signed-identity",subject,valid:subject==="immutable",previewRequests:0}));
    if(subject!=="immutable")throw new ProbeFailure("token-claims");
    return null;
  }
  if(subject!=="immutable")throw new ProbeFailure("token-claims");
  return { value, exp: claims.exp };
}

async function makeTransport(context, first) {
  let current=first, pending;
  async function get() {
    if (current && current.exp > Math.floor(Date.now()/1000)+45) return current.value;
    pending ??= mint().then(v => {current=v;return v.value}).finally(()=>{pending=undefined});
    return pending;
  }
  await context.route("**/*", async route => {
    const request=route.request();
    try {
      const kind=classify(request.url(),request.method(),request.postData());
      if (kind==="deny") return await route.abort();
      const headers=await request.allHeaders();
      delete headers[HEADER];
      const response=await route.fetch({headers:{...headers,[HEADER]:await get()},maxRedirects:0,timeout:kind==="clock"?4000:12000});
      if (response.status()>=300 && response.status()<400 && response.headers().location &&
          classify(new URL(response.headers().location,request.url()).href,"GET")==="deny") return await route.abort();
      await route.fulfill({response});
    } catch { await route.abort().catch(()=>{}); }
  });
}

async function run() {
  const token=await mint();
  await at("auth-http",async()=>{
    const r=await fetch(ORIGIN+"/auth",{
      redirect:"manual",signal:AbortSignal.timeout(8000),
      headers:{[HEADER]:token.value}
    });
    console.log(JSON.stringify({stage:"auth-http",outcome:httpOutcome(r.status,r.headers.get("location"))}));
    await r.body?.cancel();
    if(r.status!==200)throw Error();
  });
  const browser=await at("browser-launch",()=>require("playwright-core").chromium.launch({executablePath:"/opt/google/chrome/chrome",
    chromiumSandbox:true,ignoreDefaultArgs:["--enable-unsafe-swiftshader"],
    args:["--use-gl=angle","--use-angle=swiftshader"],timeout:15000}));
  try {
    const c=await browser.newContext({serviceWorkers:"block",acceptDownloads:false,viewport:{width:390,height:844}});
    await makeTransport(c,token);
    const page=await c.newPage();
    const session=at("browser-auth-session",async()=>{
      const response=await page.waitForResponse(r=>r.url()===ORIGIN+"/api/auth"&&r.request().method()==="GET",{timeout:22000});
      if(response.status()!==200||!isAnonymousSession(await response.json()))throw Error();
      console.log(JSON.stringify({stage:"browser-auth-session",anonymous:true}));
    });
    const entry=at("browser-auth-render",async()=>{
      const r=await page.goto(ORIGIN+"/auth",{waitUntil:"domcontentloaded",timeout:20000});
      if(r?.status()!==200||page.url()!==ORIGIN+"/auth")throw Error();
    });
    await Promise.all([session,entry]);
    await at("browser-auth-render",()=>page.getByTestId("auth-submit").waitFor({timeout:10000}));
    const samples=await page.evaluate(async ()=>{
      const valid=[];
      for(let i=0;i<5;i++){
        const start=performance.now();
        try {
          const r=await fetch("/api/multiplayer/clock",{method:"POST",cache:"no-store",redirect:"error",credentials:"omit",signal:AbortSignal.timeout(4000)});
          const j=await r.json();
          const ms=Math.round(performance.now()-start);
          valid.push({ms,ok:r.ok&&ms<4000&&j.protocolVersion===1&&Number.isSafeInteger(j.serverReceiveMs)&&Number.isSafeInteger(j.serverSendMs)&&j.serverSendMs>=j.serverReceiveMs});
        } catch { valid.push({ms:Math.round(performance.now()-start),ok:false}); }
      }
      return valid;
    });
    const count=samples.filter(r=>r.ok).length;
    console.log(JSON.stringify({stage:"authenticated-vercel-no-room",available:count>=3,valid:count,total:5,roomsCreated:0}));
    if(count<3)process.exitCode=1;
  } finally { await browser.close(); }
}

if(require.main===module){
  const main=process.argv.length===3&&process.argv[2]==="--identity-only"
    ? ()=>mint(identityAudience)
    : process.argv.length===2 ? run : ()=>{throw new ProbeFailure("internal");};
  Promise.resolve().then(main).catch(e=>{
    console.log(JSON.stringify({stage:e instanceof ProbeFailure?e.stage:"internal",ok:false}));
    process.exitCode=1;
  });
}
module.exports={classify,claimsMatch,ORIGIN,ISSUER,AUDIENCE,REF,SUB,LEGACY_SUB,WORKFLOW_REF,identityAudience,subjectClass,httpOutcome,isAnonymousSession};
