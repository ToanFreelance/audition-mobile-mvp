import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { waitForFixture } from "./recovery-fixture-files.mjs";
import { chromium, request } from "playwright";
const baseURL = "http://127.0.0.1:3147";
const post = (api,data,headers={})=>api.post("/api/auth/recovery",{data,headers:{origin:baseURL,...headers}});
const fixtureEmail = ()=>`recovery-${randomUUID()}@example.test`;
const getFixture = email=>waitForFixture(process.env.E06_FIXTURE_CODE,email);
test("HTTP guards and neutral response for existence and upstream limits", async () => {
  const api = await request.newContext({baseURL});
  try {
    assert.equal((await post(api,{action:"request",email:fixtureEmail()},{origin:"https://cross-origin.example.test"})).status(),403);
    assert.equal((await post(api,['invalid'])).status(),400);
    assert.equal((await post(api,{action:"request",email:"!!"})).status(),400);
    assert.equal((await post(api,{action:"request",email:"x".repeat(5000)})).status(),413);
    assert.equal((await post(api,{action:"adopt"})).status(),400);
    assert.equal((await post(api,{action:"reset",code:"b6aa11f1-07df-4a96-a223-9a6255da5d64",password:"fictional-password"})).status(),400);
    for (const email of [fixtureEmail(),"unknown@example.test","limited@example.test"]) {
      const response = await post(api,{action:"request",email});
      assert.equal(response.status(),200);
      assert.deepEqual(await response.json(),{ok:true});
      assert.equal(response.headers()["cache-control"],"no-store");
      assert.match(response.headers()["set-cookie"],/HttpOnly; SameSite=strict/i);
    }
  } finally { await api.dispose(); }
});
test("HTTP can only reset the bound account, then cannot reuse a spent provider code", async()=>{
  const api = await request.newContext({baseURL});
  try {
    const wrongEmail=fixtureEmail();
    let out = await post(api,{action:"request",email:wrongEmail});
    assert.equal(out.status(),200);
    const {wrong} = await getFixture(wrongEmail);
    assert.equal((await post(api,{action:"reset",code:wrong,password:"fictional-password"})).status(),400);
    const boundEmail=fixtureEmail();
    out = await post(api,{action:"request",email:boundEmail});
    assert.equal(out.status(),200);
    const storedCookie = out.headers()["set-cookie"].split(";")[0];
    const {code} = await getFixture(boundEmail);
    out = await post(api,{action:"reset",code,password:"fictional-password"});
    assert.equal(out.status(),200);
    assert.match(out.headers()["set-cookie"], /audition_account_access=;.*Max-Age=0/);
    assert.doesNotMatch(await out.text(),/fixture-recovery-token/);
    assert.equal((await post(api,{action:"reset",code,password:"fictional-password"},{cookie:storedCookie})).status(),400);
  } finally { await api.dispose(); }
});
test("Chromium iPhone-sized 390/430 request and reset, natural layout and URL scrub", {timeout:45000}, async()=>{
  const browser = await chromium.launch({executablePath:process.env.E06_CHROMIUM || "/usr/bin/chromium",args:["--no-sandbox"]});
  try {
    for(const width of [390,430]) {
      const page = await browser.newPage({baseURL, viewport:{width,height:width===390?844:932},isMobile:true,hasTouch:true});
      page.setDefaultTimeout(7000);
      const errors=[];page.on("pageerror",err=>errors.push(err.stack || err.message));
      await page.route("**/api/auth", route=>route.fulfill({json:{authenticated:false,user:null}}));
      await page.goto("/auth");
      await page.getByRole("link",{name:"Quên mật khẩu?"}).click().catch(async err=>{
        console.error("Auth body:",await page.locator("body").innerText(),"page errors:",errors);
        throw err;
      });
      const email=fixtureEmail();
      await page.getByRole("textbox",{name:"EMAIL"}).fill(email);
      await page.screenshot({path:`${process.env.E06_EVIDENCE_DIR}/request-${width}.png`, animations:"disabled"});
      await page.getByRole("button",{name:"GỬI LIÊN KẾT"}).click();
      await page.getByText("Nếu email thuộc tài khoản đủ điều kiện", {exact:false}).waitFor();
      const {code} = await getFixture(email);
      const callback = await page.goto("/auth/recovery?code="+code);
      assert.equal(callback.headers()["referrer-policy"], "no-referrer");
      // Next dev sets no-cache/revalidate itself; hosted headers are a separate gate.
      assert.match(callback.headers()["cache-control"], /no-store|no-cache/);
      await page.getByRole("heading",{name:"TẠO MẬT KHẨU MỚI"}).waitFor();
      assert.equal(new URL(page.url()).search,"");
      assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),width);
      await page.screenshot({path:`${process.env.E06_EVIDENCE_DIR}/reset-${width}.png`, animations:"disabled"});
      await page.getByText("MẬT KHẨU MỚI",{exact:true}).locator("input").fill("fictional-password");
      await page.getByText("NHẬP LẠI MẬT KHẨU",{exact:true}).locator("input").fill("wrong-confirmation");
      await page.getByRole("button",{name:"ĐỔI MẬT KHẨU"}).click();
      await page.getByRole("alert").getByText("Hai mật khẩu chưa khớp.").waitFor();
      await page.getByText("NHẬP LẠI MẬT KHẨU",{exact:true}).locator("input").fill("fictional-password");
      await page.getByRole("button",{name:"ĐỔI MẬT KHẨU"}).click();
      await page.getByRole("heading",{name:"ĐÃ ĐỔI MẬT KHẨU"}).waitFor();
      await page.getByRole("link",{name:"Đăng nhập bằng mật khẩu mới"}).click();
      await page.getByRole("button",{name:"Gửi lại email xác minh"}).waitFor();
      assert.deepEqual(errors,[]);
      await page.close();
    }
  } finally { await browser.close(); }
});
