// Mobile-steering smoke test: emulated Pixel 7 (Chromium) and iPhone 13 (WebKit).
// Needs a static server on :4177 (e.g. `python3 -m http.server 4177`) and `npx playwright install chromium webkit`.
// Emulation only - it does not replace a pass on a real phone.

import { chromium, webkit, devices } from 'playwright';
const BASE = (process.env.BASE_URL || 'http://localhost:4177') + '/explorations/workbench.html?preset=resonant-bloom&mode=';
const SHOTS = process.env.SHOTS_DIR || '/tmp/hex-workbench-mobile-shots';
import { mkdirSync } from 'node:fs';
mkdirSync(SHOTS, { recursive: true });
const results = [];
const note = (name, ok, extra='') => { results.push({name, ok}); console.log((ok?'PASS':'FAIL')+' '+name+(extra?'  '+extra:'')); };

async function stats(page){ const t = await page.locator('#statusLeft').innerText(); const m=t.match(/ALIVE ([\d.]+)%/); return {gen:+(t.match(/GEN (\d+)/)||[])[1], alive: m? +m[1]:NaN, t}; }
async function canvasHash(page, box){ return page.evaluate(([x,y,w,h]) => { const c=document.getElementById('cv'); const d=c.getContext('2d').getImageData(x,y,w,h).data; let s=0; for(let i=0;i<d.length;i+=4) s+= d[i]+d[i+1]*3+d[i+2]*7; return s; }, box); }

async function run(label, browserType, device, {landscape=false}={}){
  console.log('\n== '+label);
  const b = await browserType.launch();
  const ctx = await b.newContext(device);
  const page = await ctx.newPage();
  const errs=[]; page.on('pageerror', e=>errs.push(String(e))); page.on('console', m=>{ if(m.type()==='error') errs.push(m.text()); });
  await page.goto(BASE+'watch', {waitUntil:'load'});
  await page.waitForTimeout(1500);
  const vp = page.viewportSize();
  note(label+': no page errors', errs.length===0, errs.join('|'));
  // layout
  const lay = await page.evaluate(() => { const c=document.getElementById('cv').getBoundingClientRect(); const de=document.documentElement; return { cw:c.width, ch:c.height, cx:c.x, cy:c.y, sw:de.scrollWidth, iw:innerWidth, sh:de.scrollHeight, ih:innerHeight, dpr:devicePixelRatio, bw:document.getElementById('cv').width, bh:document.getElementById('cv').height, touchAction:getComputedStyle(document.getElementById('cv')).touchAction, coarse: matchMedia('(pointer: coarse)').matches }; });
  console.log('  layout', JSON.stringify(lay));
  note(label+': no horizontal overflow', lay.sw<=lay.iw+1 && lay.sh<=lay.ih+1);
  note(label+': canvas inside viewport', lay.cx>=0 && lay.cy>=0 && lay.cx+lay.cw<=lay.iw+1 && lay.cy+lay.ch<=lay.ih+1);
  note(label+': backing store is dpr-crisp (>= css*dpr or >=layout)', lay.bw >= Math.min(lay.cw*lay.dpr, 1)*0 + Math.floor(lay.cw*lay.dpr)-2 || lay.bw>=lay.cw*lay.dpr-2, 'backing '+lay.bw+'x'+lay.bh+' css '+Math.round(lay.cw)+' dpr '+lay.dpr);
  note(label+': canvas touch-action none', lay.touchAction==='none');
  note(label+': pointer coarse emulated', lay.coarse);
  await page.screenshot({path:SHOTS+'/'+label+'-watch.png'});

  // tap targets
  const small = await page.evaluate(() => { const out=[]; for (const el of document.querySelectorAll('button, a[href], select, input, summary, textarea, canvas')) { const r=el.getBoundingClientRect(); const cs=getComputedStyle(el); if (r.width===0||r.height===0||cs.visibility==='hidden') continue; if (el.closest('[hidden]')) continue; if (el.classList.contains('skip')) continue; if (r.width<44||r.height<44) out.push((el.id||el.textContent||el.tagName).trim().slice(0,20)+' '+Math.round(r.width)+'x'+Math.round(r.height)); } return out; });
  note(label+': all visible controls >=44px (watch)', small.length===0, small.join(', '));

  // pause so the field is static, step once to refresh stats
  await page.locator('#playBtn').tap();
  await page.waitForTimeout(100);
  note(label+': play button toggled to Play', (await page.locator('#playBtn').innerText()).toLowerCase()==='play');
  await page.locator('#stepBtn').tap(); await page.waitForTimeout(250);
  const s0 = await stats(page);
  const cv = await page.locator('#cv').boundingBox();
  // empty corner of the field
  const tx = cv.x + cv.width*0.12, ty = cv.y + cv.height*0.14;
  const cw = await page.evaluate(()=>document.getElementById('cv').width), ch = await page.evaluate(()=>document.getElementById('cv').height);
  const region = [Math.floor(cw*0.06), Math.floor(ch*0.06), Math.floor(cw*0.14), Math.floor(ch*0.16)];
  await page.waitForTimeout(700);
  const h0 = await canvasHash(page, region);
  await page.touchscreen.tap(tx, ty);
  await page.waitForTimeout(800);
  const h1 = await canvasHash(page, region);
  note(label+': tap seeds cells (canvas region changed)', h0!==h1, h0+' -> '+h1);
  await page.locator('#stepBtn').tap(); await page.waitForTimeout(250);
  const s1 = await stats(page);
  note(label+': tap steering raised alive% after step', s1.alive > s0.alive, s0.alive+'% -> '+s1.alive+'%');
  const mode1 = await page.locator('#modeCrumb').innerText();
  note(label+': tap in Watch did not open the panel (stays Watch)', mode1.toLowerCase()==='watch');

  // drag
  const sy0 = await page.evaluate(()=>[scrollX,scrollY,document.documentElement.scrollTop,document.body.scrollTop, visualViewport.scale]);
  const a0 = (await stats(page)).alive;
  const x0 = cv.x + cv.width*0.2, y0 = cv.y + cv.height*0.75, x1 = cv.x + cv.width*0.8, y1 = cv.y + cv.height*0.85;
  if (browserType === chromium) {
    const cdp = await ctx.newCDPSession(page);
    const pt = (x,y)=>[{x,y,id:1}];
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:pt(x0,y0)});
    for (let i=1;i<=12;i++) await cdp.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:pt(x0+(x1-x0)*i/12,y0+(y1-y0)*i/12)});
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    console.log('  (drag: real touch events via CDP)');
  } else {
    await page.evaluate(([x0,y0,x1,y1])=>{ const c=document.getElementById('cv'); const mk=(t,x,y)=>new PointerEvent(t,{pointerId:7,pointerType:'touch',isPrimary:true,clientX:x,clientY:y,bubbles:true,cancelable:true,button:0,buttons:1}); c.dispatchEvent(mk('pointerdown',x0,y0)); for(let i=1;i<=12;i++) c.dispatchEvent(mk('pointermove',x0+(x1-x0)*i/12,y0+(y1-y0)*i/12)); c.dispatchEvent(mk('pointerup',x1,y1)); },[x0,y0,x1,y1]);
    console.log('  (drag: synthetic touch PointerEvents - WebKit emulation has no touch-move API)');
  }
  await page.waitForTimeout(500);
  await page.locator('#stepBtn').tap(); await page.waitForTimeout(250);
  const a1 = (await stats(page)).alive;
  note(label+': drag painted a stroke (alive% jumped)', a1 > a0+0.3, a0+'% -> '+a1+'%');
  const sy1 = await page.evaluate(()=>[scrollX,scrollY,document.documentElement.scrollTop,document.body.scrollTop, visualViewport.scale]);
  note(label+': page did not scroll or zoom during steering', JSON.stringify(sy0)===JSON.stringify(sy1), JSON.stringify(sy1));
  await page.screenshot({path:SHOTS+'/'+label+'-after-steer.png'});

  // steer panel
  await page.locator('#steerBtn').tap();
  await page.waitForTimeout(500);
  const lay2 = await page.evaluate(() => { const c=document.getElementById('cv').getBoundingClientRect(); const d=document.getElementById('drawer').getBoundingClientRect(); const de=document.documentElement; return { cvBottom:c.bottom, cvRight:c.right, cvH:c.height, dTop:d.top, dLeft:d.left, dW:d.width, dH:d.height, sw:de.scrollWidth, iw:innerWidth, ih:innerHeight }; });
  console.log('  steer layout', JSON.stringify(lay2));
  note(label+': steer panel does not cover the canvas', lay2.cvBottom<=lay2.dTop+1 || lay2.cvRight<=lay2.dLeft+1);
  note(label+': canvas still usable size with panel open', lay2.cvH>=120, Math.round(lay2.cvH)+'px');
  note(label+': no horizontal overflow with panel', lay2.sw<=lay2.iw+1);
  const small2 = await page.evaluate(() => { const out=[]; for (const el of document.querySelectorAll('#drawer button, #drawer select, #drawer input:not([type=file]), #drawer summary, #drawer textarea, #rail button, .top button, #watchActions button')) { const tgt = (el.type==='checkbox' && el.closest('label')) || el; const r=tgt.getBoundingClientRect(); const cs=getComputedStyle(el); if (r.width===0||r.height===0||cs.visibility==='hidden'||el.closest('[hidden]')) continue; if (r.width<44||r.height<44) out.push((el.id||el.textContent||el.type||el.tagName).trim().slice(0,18)+' '+Math.round(r.width)+'x'+Math.round(r.height)); } return out; });
  note(label+': panel controls >=44px', small2.length===0, small2.join(', '));
  // slider via keyboard changes engine params: pressure value text
  const before = await page.locator('#pVal').innerText();
  await page.locator('#pSl').focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  const after = await page.locator('#pVal').innerText();
  note(label+': Survival Pressure slider steers (keyboard)', before!==after, before+' -> '+after);
  await page.screenshot({path:SHOTS+'/'+label+'-steer-panel.png'});
  // preset next
  const pc0 = await page.locator('#presetCrumb').innerText();
  await page.locator('#nextPreset').tap(); await page.waitForTimeout(400);
  const pc1 = await page.locator('#presetCrumb').innerText();
  note(label+': Next preset button works', pc0!==pc1, pc0+' -> '+pc1);
  note(label+': live region announced preset', /Loaded/.test(await page.locator('#live').textContent()));
  await page.locator('#presetSel').selectOption({index:0}).catch(()=>{});
  // orientation / resize refit
  const vs = page.viewportSize();
  await page.setViewportSize({width: vs.height, height: vs.width});
  await page.waitForTimeout(500);
  const rot = await page.evaluate(() => { const c=document.getElementById('cv').getBoundingClientRect(); const de=document.documentElement; return {cw:c.width,ch:c.height,x:c.x,y:c.y,right:c.right,bottom:c.bottom,iw:innerWidth,ih:innerHeight,sw:de.scrollWidth,sh:de.scrollHeight}; });
  note(label+': after rotate canvas refit inside viewport, no overflow', rot.right<=rot.iw+1 && rot.bottom<=rot.ih+1 && rot.sw<=rot.iw+1 && rot.sh<=rot.ih+1, JSON.stringify(rot));
  await page.screenshot({path:SHOTS+'/'+label+'-rotated-steer-panel.png'});
  await b.close();
}

await run('pixel7', chromium, devices['Pixel 7']);
await run('iphone13', webkit, devices['iPhone 13']);
const fails = results.filter(r=>!r.ok);
console.log('\n'+results.length+' checks, '+fails.length+' failed');
process.exit(fails.length?1:0);
