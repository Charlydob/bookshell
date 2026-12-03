// Local fixture only. Install playwright-core, @sparticuz/chromium, leaflet@1.9.4 and echarts@6.1.0 in a separate npm prefix.
const {chromium}=require('playwright-core');
const browserPackage=require('@sparticuz/chromium');
const {readFileSync,existsSync}=require('node:fs');
const {resolve}=require('node:path');
const http=require('node:http');
const assert=require('node:assert/strict');
const root=resolve(__dirname,'..');
const vendorFile = (name) => require.resolve(name);
const types={js:'text/javascript',css:'text/css',html:'text/html',json:'application/json',webmanifest:'application/manifest+json'};
const server=http.createServer((req,res)=>{
 const path=new URL(req.url,'http://localhost').pathname;
 const json=value=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(value));};
 if(path==='/auth/me')return json({user:{id:'qa',email:'qa@example.invalid',legacyFirebaseUid:'qa'}});
 if(path==='/projects')return json({projects:[]});
 if(path==='/projects/notifications/agenda')return json({agenda:{today:[],overdue:[],items:[]}});
 if(path.startsWith('/web/')){res.statusCode=404;return json({error:'QA no versioned endpoints'});}
 if(path.startsWith('/data/'))return json({value:null});
 if(/^\/(auth|notifications|push|reminders)/.test(path)){
  return json({reminders:[],categories:[],preferences:{},subscriptions:[]});
 }
 if(path==='/scripts/shared/data/config.js'){
  res.setHeader('Content-Type','text/javascript');return res.end('export const DATA_PROVIDER="api", API_BASE_URL=location.origin;');
 }
 const file=resolve(root,'.'+(path==='/'?'/index.html':path));
 if(!file.startsWith(root+'/')){res.statusCode=400;return res.end();}
 try {const data=readFileSync(file);res.setHeader('Content-Type',types[file.split('.').pop()]||'application/octet-stream');res.end(data);}
 catch {res.statusCode=404;res.end();}
});
(async()=>{
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const base='http://127.0.0.1:'+server.address().port;
 const B=browserPackage.default??browserPackage;
 const browser=await chromium.launch({args:B.args,executablePath:await B.executablePath(),headless:true});
 try {
  for(const width of (process.env.QA_WIDTHS || '320,390,1280').split(',').map(Number)){
  const context=await browser.newContext({viewport:{width,height:844},isMobile:width<700,hasTouch:width<700,serviceWorkers:'block',locale:'es-ES'});
  const page=await context.newPage();page.setDefaultTimeout(8000);
  const errors=[];
  page.on('pageerror',e=>errors.push(e.stack));
  page.on('console',m=>{if(m.type()==='error'&&/Falló|Error carg|ReferenceError/.test(m.text()))errors.push(m.text());});
  await page.route('**/*',async r=>{
    const u=new URL(r.request().url());
    if(u.origin===base)return r.continue();
    if(/leaflet.*dist\/leaflet\.(js|css)$/.test(u.pathname)){
      const ext=u.pathname.endsWith('js')?'js':'css';return r.fulfill({path:vendorFile('leaflet/dist/leaflet.'+ext),contentType:types[ext]});
    }
    if(/echarts.*\.js$/.test(u.pathname))return r.fulfill({path:vendorFile('echarts/dist/echarts.esm.min.js'),contentType:'text/javascript'});
    return r.abort();
  });
  await page.goto(base+'/#view-books');
  await page.waitForFunction(()=>typeof window.__bookshellOpenViewRoot==='function');
  const modes={
   books:'.books-subtab',notes:'.notes-root-tab',projects:'#view-projects .pr-tab',
   recipes:'#view-recipes .recipes-subtab',habits:'.habit-subtab',world:'.world-tab',
   finance:'#view-finance .finance-topnav__btn',gym:'.gym-subtab'
  };
  for(const [tab,selector] of Object.entries(modes)){
    const result=await page.evaluate(tab=>window.__bookshellOpenViewRoot('view-'+tab,{reason:'qa',userInitiated:true,resetToRoot:false}),tab);
    const view=page.locator('#view-'+tab+'.view-active');
    await view.waitFor({state:'visible'});
    await view.locator('button').first().waitFor({state:'attached'});
    if(tab==='projects')await page.locator('.pr-tabs').waitFor({state:'visible'});
    const names=await page.locator(selector+':visible').allTextContents();
    const overflow=await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth);
    assert.ok(overflow<=1, tab+' overflows at '+width+'px');
    assert.ok(names.length, tab+' subviews did not render');
    console.log(width,tab,JSON.stringify({controls:await view.locator('button:visible').count(),overflow,names}));
    for(const control of await page.locator(selector+':visible').all()){
      const label=(await control.getAttribute('aria-label')||(await control.textContent())).trim();
      if(!label)continue;
      try{await control.click({timeout:6000});console.log(' ',tab,label,'OK');}catch(e){throw Error(tab+' "+label+" '+e.message);}
    }
    if(tab==='habits'){
      await page.locator('.habit-subtab:visible').first().click();await page.locator('.habit-subtab:visible').first().focus();
      await page.keyboard.press('ArrowRight');
      assert.equal(await page.locator('#habits-tab-schedule').getAttribute('aria-selected'),'true');
      assert.equal(await page.locator('#habits-panel-today').isVisible(),false);
    }
  }
  if(errors.length)throw Error(errors.join('\n'));
  await context.close();
 }
 }finally{await browser.close();server.close();}
})().catch(e=>{console.error(e);server.close();process.exitCode=1;});
