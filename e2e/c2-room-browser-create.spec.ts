import { expect, test, type Page } from "@playwright/test";
const profile = { version:1, gender:"female", characterAssetId:"c1-casual-grace", hairStyle:"female-bob-01", hairColor:"brown", skinTone:"warm", face:"basic-01", name:"Lucas" };
async function setup(page:Page) {
  await page.route("**/api/auth", route => route.fulfill({json:{authenticated:true,user:{id:"c2-fixture"}}}));
  await page.route("**/api/account/character", route => route.fulfill({json:{ok:true,profile}}));
  await page.route("**/api/multiplayer/room?browse=1", route => route.fulfill({json:{ok:true,rooms:Array.from({length:12},(_,i)=>({
    roomId:`mvp-c2-${i}`,roomName:`Fixture room ${i}`,modeId:"solo-easy-battle",playerCount:2,maxPlayers:5,openSlots:3,
  }))}}));

}
test("C2 create-room mode and name go through canonical Solo Easy only",async({page})=>{
  await setup(page); await page.goto("/rooms");
  const open=page.getByTestId("entry-open-create-room");
  const dialog=page.getByRole("dialog");
  await expect(dialog).not.toBeVisible();
  await open.click();
  await expect(dialog).toBeVisible();
  const name=page.getByRole("textbox",{name:"Tên phòng"});
  const modes=page.getByRole("group",{name:"Chọn chế độ chơi"});
  const create=page.getByTestId("entry-create-room");
  await expect(name).toBeVisible();
  await expect(modes.getByRole("button")).toHaveCount(3);
  await modes.getByRole("button",{name:/Khiêu vũ/}).click();
  await expect(create).toBeDisabled();
  await expect(dialog.getByRole("status")).toContainText("sắp ra mắt");
  await modes.getByRole("button",{name:/Boss hiện đại/}).click();
  await expect(create).toBeDisabled();
  await modes.getByRole("button",{name:/Pop tự do/}).click();
  await expect(create).toBeEnabled();
  await name.fill("C2 Custom Room");
  await page.route("**/api/multiplayer/room",r=>r.request().method()==="POST"
    ?r.fulfill({status:400,contentType:"application/json",body:JSON.stringify({ok:false,error:"QA blocked create"})})
    :r.continue());
  const req=page.waitForRequest(r=>r.method()==="POST"&&r.url().includes("/api/multiplayer/room"));
  await create.click();
  expect((await req).postDataJSON()).toMatchObject({action:"create",roomName:"C2 Custom Room",modeId:"solo-easy-battle",displayName:"Lucas",characterAssetId:"c1-casual-grace"});
  await expect(page.locator("p[role=\"alert\"]")).toContainText("QA blocked create");
});
// Authenticated mode rejection is covered by room-security-closeout.spec.ts.
test("C2 API refuses unsigned direct Create",async({page})=>{
  const res=await page.request.post("/api/multiplayer/room",{headers:{origin:new URL(page.url()==="about:blank"?(process.env.PLAYWRIGHT_TEST_BASE_URL??"http://127.0.0.1:3000"):page.url()).origin},data:{
    action:"create",roomName:"Never Saved",modeId:"boss-preview",
    participantId:"player-00000000-0000-4000-8000-000000000001",displayName:"QA",characterAssetId:"c1-casual-grace"
  }});
  expect(res.status()).toBe(401);
});
test("C2 portrait tablet and desktop layout does not overlap or scroll document",async({page})=>{
  await setup(page);
  for(const size of [
    {label:"small-phone",width:320,height:568},
    {label:"iphone",width:390,height:740},
    {label:"tablet-portrait",width:768,height:1024},
    {label:"tablet-landscape",width:1024,height:768},
    {label:"desktop",width:1280,height:800},
    {label:"desktop-wide",width:1440,height:900},
  ]){
    await page.setViewportSize({width:size.width,height:size.height});
    await page.goto("/rooms");
    await expect(page.getByTestId("entry-open-create-room")).toBeVisible();
    await expect(page.getByTestId("entry-room-scroll")).toBeVisible();
    const data=await page.evaluate(()=>{
      const box=(selector:string)=>{const rect=document.querySelector(selector)!.getBoundingClientRect();
        return {x:rect.x,right:rect.right,top:rect.top,bottom:rect.bottom,width:rect.width,height:rect.height};};
      const scroller=document.querySelector('[data-testid="entry-room-scroll"]') as HTMLElement;
      return {dw:document.documentElement.scrollWidth,dh:document.documentElement.scrollHeight,iw:innerWidth,ih:innerHeight,
        footer:box('footer[aria-label="Điều hướng chính"]'),
        list:box('[data-testid="entry-room-scroll"]'),
        button:box('[data-testid="entry-open-create-room"]'),
        scrollHeight:scroller.scrollHeight,listHeight:scroller.clientHeight};
    });
    console.log("C2_RESPONSIVE "+size.label+" "+JSON.stringify(data));
    expect(data.dw).toBeLessThanOrEqual(size.width+1);
    expect(data.dh).toBeLessThanOrEqual(size.height+1);
    expect(data.button.bottom).toBeLessThanOrEqual(data.footer.top+1);
    expect(data.list.bottom).toBeLessThanOrEqual(data.footer.top+1);
    expect(data.listHeight).toBeGreaterThan(60);
    expect(data.scrollHeight).toBeGreaterThanOrEqual(data.listHeight);
    await page.getByTestId("entry-open-create-room").click();
    const dialog=page.getByRole("dialog");
    await expect(dialog.getByRole("textbox",{name:"Tên phòng"})).toBeVisible();
    await expect(dialog.getByRole("group",{name:"Chọn chế độ chơi"})).toBeVisible();
    const bounds=await dialog.boundingBox();
    expect(bounds?.x).toBeGreaterThanOrEqual(0);
    expect((bounds?.x??0)+(bounds?.width??0)).toBeLessThanOrEqual(size.width+1);
    expect((bounds?.y??0)+(bounds?.height??0)).toBeLessThanOrEqual(size.height+1);
    await page.keyboard.press("Escape");
    await expect(dialog).not.toBeVisible();
    await expect(page.getByTestId("entry-open-create-room")).toBeFocused();
    await page.screenshot({path:`test-results/c2-responsive/${size.label}-${size.width}x${size.height}.png`,animations:"disabled"});
    const list=page.getByTestId("entry-room-scroll");
    await list.evaluate(el=>el.scrollTop=el.scrollHeight);
    if (data.scrollHeight > data.listHeight + 1) {
      expect(await list.evaluate(el=>el.scrollTop)).toBeGreaterThan(0);
    } else {
      expect(await list.evaluate(el=>el.scrollTop)).toBe(0);
    }
  }
});
