const assert = require('node:assert/strict');
const http = require('node:http');
const { chromium } = require(process.env.QUAL_PLAYWRIGHT || 'playwright-core');
const server = http.createServer((req,res) => {
  if (req.url !== '/') return res.writeHead(404).end();
  res.writeHead(200, {'content-type':'text/html'}).end('<!doctype html><button>Enable audio</button><canvas width="2" height="2"></canvas>');
});
(async () => {
  let browser;
  try {
    await new Promise((ok,fail)=>{server.once('error',fail);server.listen(0,'127.0.0.1',ok);});
    const origin='http://127.0.0.1:'+server.address().port;
    browser=await chromium.launch({...(process.env.QUAL_CHROME?{executablePath:process.env.QUAL_CHROME}:{}),chromiumSandbox:true,ignoreDefaultArgs:['--enable-unsafe-swiftshader'],args:['--use-gl=angle','--use-angle=swiftshader'],timeout:15000});
    const [host,guest]=await Promise.all([390,430].map(async width=>(await browser.newContext({viewport:{width,height:844},serviceWorkers:'block'})).newPage()));
    for(const page of [host,guest]) await page.route('**/*',route=>new URL(route.request().url()).origin===origin?route.continue():route.abort());
    await Promise.all([host,guest].map(page=>page.goto(origin,{timeout:10000})));
    await host.evaluate(()=>{localStorage.setItem('actor','host');document.cookie='qa=host; SameSite=Lax'});
    assert.deepEqual(await guest.evaluate(()=>[localStorage.getItem('actor'),document.cookie]),[null,'']);
    await guest.evaluate(()=>{localStorage.setItem('actor','guest');document.cookie='qa=guest; SameSite=Lax'});
    assert.deepEqual(await host.evaluate(()=>[localStorage.getItem('actor'),document.cookie]),['host','qa=host']);
    console.log('PASS separate actor storage');
    const result=await Promise.all([host,guest].map(async page=>{
      const pixel=await page.evaluate(()=>{
        const gl=document.querySelector('canvas').getContext('webgl2',{preserveDrawingBuffer:true});
        if(!gl) return null;
        const p=gl.createProgram();
        for(const [type,source] of [[gl.VERTEX_SHADER, '#version 300 es\nvoid main(){vec2 v=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(v*2.-1.,0.,1.);}'],[gl.FRAGMENT_SHADER,'#version 300 es\nprecision highp float;out vec4 color;void main(){color=vec4(.25,.5,.75,1.);}']]){
          const s=gl.createShader(type);gl.shaderSource(s,source);gl.compileShader(s);
          if(!gl.getShaderParameter(s,gl.COMPILE_STATUS)) throw Error('shader compile');
          gl.attachShader(p,s);
        }
        gl.linkProgram(p);
        if(!gl.getProgramParameter(p,gl.LINK_STATUS)) throw Error('shader link');
        gl.useProgram(p);gl.bindVertexArray(gl.createVertexArray());gl.viewport(0,0,2,2);gl.drawArrays(gl.TRIANGLES,0,3);
        const pixel=new Uint8Array(4);gl.readPixels(0,0,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pixel);return Array.from(pixel);
      });
      assert.deepEqual(pixel,[64,128,191,255]);
      await page.evaluate(()=>document.querySelector('button').addEventListener('click',async e=>{
        window.trusted=e.isTrusted;
        window.ctx=new AudioContext();
        const tone=ctx.createOscillator(),muted=ctx.createGain();muted.gain.value=0;
        tone.connect(muted).connect(ctx.destination);tone.start();await ctx.resume();
      },{once:true}));
      await page.locator('button').click({timeout:8000});
      await page.waitForFunction(()=>window.trusted&&window.ctx?.state==='running'&&window.ctx.currentTime>=.15,undefined,{timeout:6000});
      return {pixel,audioMs:Math.round(await page.evaluate(()=>window.ctx.currentTime)*1000)};
    }));
    console.log('PASS Host',JSON.stringify(result[0]));
    console.log('PASS Guest',JSON.stringify(result[1]));
    console.log('PASS 3/3 credential-free loopback browser='+browser.version());
  } finally {
    if(browser) await browser.close();
    await new Promise(ok=>server.close(ok));
  }
})().catch(e=>{console.error(e.stack || String(e));process.exitCode=1;});
