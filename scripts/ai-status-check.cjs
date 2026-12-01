// Bottom-left AI status pill: real provider/model/online state from the local
// server, simulated offline state, click-through to Settings → AI Account,
// live update after choosing a model, and the no-server (file://) fallback.
// Run: npx electron scripts/ai-status-check.cjs   (SHOTS=dir saves screenshots)
const {app,BrowserWindow}=require('electron');const fs=require('fs');const path=require('path');const {pathToFileURL}=require('url');
const root=path.resolve(__dirname,'..');const dist=process.env.TEST_DIST||path.join(root,'dist');
app.setPath('userData',fs.mkdtempSync('/private/tmp/parrot-ai-status-'));app.disableHardwareAcceleration();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const {startServer}=await import(pathToFileURL(path.join(root,'server/server.mjs')));const {server,port}=await startServer({port:0,distDir:dist});
 let simulateOffline=false;let fakeStatus=null;let statusHits=0;
 const handler=server.listeners('request')[0];server.removeAllListeners('request');
 server.on('request',(req,res)=>{
  if(req.url.startsWith('/api/status'))statusHits++;
  if(fakeStatus&&req.url.startsWith('/api/status')){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(fakeStatus))}
  if(simulateOffline&&req.url.startsWith('/api/status')){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({ok:true,provider:'claude',providerLabel:'Claude',online:false,reason:'Not signed in to Claude',defaultModel:{id:'',label:'Claude (default model)'},models:[{id:'opus',label:'Claude Opus'}]}))}
  handler(req,res)
 });
 const win=new BrowserWindow({show:false,width:1150,height:850,webPreferences:{contextIsolation:true}});
 const run=code=>win.webContents.executeJavaScript(code);const js=x=>JSON.stringify(x);
 const ok=async(code,note)=>{if(!await run(code))throw Error(note)};
 const waitFor=async(code,note,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await run(code))return;await pause(100)}throw Error(note)};
 const shot=async name=>{if(!process.env.SHOTS)return;fs.mkdirSync(process.env.SHOTS,{recursive:true});fs.writeFileSync(path.join(process.env.SHOTS,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 const pill=`document.querySelector('[data-testid=ai-status]')`;
 try{
  // 1. Real status from this machine's provider CLI.
  const real=await (await fetch(`http://localhost:${port}/api/status`)).json();
  await win.loadURL(`http://localhost:${port}`);
  await waitFor(`!!${pill}`,'Pill never appeared');
  const r=await run(`({text:${pill}.textContent,online:${pill}.dataset.online,box:${pill}.getBoundingClientRect().toJSON(),vh:innerHeight})`);
  if(r.online!==String(real.online))throw Error('Pill online state differs from server');
  if(!r.text.includes(real.defaultModel.label))throw Error('Pill should show active model '+real.defaultModel.label+', got '+r.text);
  if(!(r.box.left<40&&r.box.bottom>r.vh-40&&r.box.bottom<=r.vh))throw Error('Pill should sit at bottom-left: '+JSON.stringify(r.box));
  await shot('ai-status-'+(real.online?'online':'offline'));
  // 2. Choosing a model updates the pill immediately (no restart).
  const other=real.models.find(m=>m.id!==real.defaultModel.id);
  if(other&&process.env.REAL_PROBE==='1'){ // real check requests: opt-in
   await run(`document.querySelector('[data-testid=ai-status]').click()`);
   await waitFor(`!!document.querySelector('#grading-model')`,'AI Account dialog should open from the pill');
   await waitFor(`document.querySelector('#grading-model').options.length>1`,'Model list did not load');
   await run(`(()=>{const s=document.querySelector('#grading-model');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${js(other.id)});s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
   await waitFor(`${pill}.textContent.includes(${js(other.label)})`,'Pill should switch to the chosen model');
   await run(`(()=>{const s=document.querySelector('#grading-model');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,'');s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
   await waitFor(`${pill}.textContent.includes(${js(real.defaultModel.label)})`,'Pill should return to the default model');
  }
  // 2b. A model the plan can use turns the pill green; one it can't stays gray with the reason.
  if(process.env.REAL_PROBE==='1'&&real.provider==='openai'&&real.models.some(m=>m.id==='gpt-6-luna')){
   await run(`document.querySelector('[data-testid=ai-status]').click()`);
   await waitFor(`!!document.querySelector('#grading-model')&&document.querySelector('#grading-model').options.length>1`,'dialog');
   const pick=async id=>run(`(()=>{const s=document.querySelector('#grading-model');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(s,${js(id)});s.dispatchEvent(new Event('change',{bubbles:true}))})()`);
   await pick('gpt-6-luna');
   await waitFor(`document.querySelector('[data-testid=model-check]')?.textContent.includes('works with your plan')`,'GPT-6-Luna should pass its check',90000);
   await waitFor(`${pill}.dataset.online==='true'&&${pill}.textContent.includes('GPT-6-Luna')`,'Pill should be green for a working model',30000);
   await shot('ai-status-working-model');
   await pick('');
   await waitFor(`!!document.querySelector('[data-testid=model-check]')&&!document.querySelector('[data-testid=model-check]').textContent.includes('Checking')`,'default recheck',90000);
   const def=await run(`({pill:${pill}.dataset.online,check:document.querySelector('[data-testid=model-check]').textContent,opts:[...document.querySelector('#grading-model').options].map(o=>o.textContent)})`);
   if(def.pill!==String(real.online))throw Error('Default model state should match server: '+JSON.stringify(def));
   if(!def.opts.some(t=>t.includes('GPT-6-Luna ✓ works')))throw Error('Dropdown should mark GPT-6-Luna as working: '+def.opts.join('|'));
   if(!real.online&&!def.check.includes("isn't available on your"))throw Error('Unavailable default should explain why: '+def.check);
   console.log('Real check: default',real.modelLabel,real.online?'works':'NOT on plan','·',def.opts.join(' | '));
  }
  // 2c. Simulated "busy" (rate limited) and "not on plan" states — no real requests.
  for(const fake of [{state:'busy',body:{online:false,busy:true,reason:'ChatGPT is limiting requests right now (too many requests) — try again in a few minutes'}},{state:'offline',body:{online:false,busy:false,reason:"GPT-6-Astra isn't available on your ChatGPT plan — choose another model in Settings"}}]){
   fakeStatus={ok:true,provider:'openai',providerLabel:'ChatGPT',signedIn:true,checking:false,model:'gpt-6-astra',modelLabel:'GPT-6-Astra',defaultModel:{id:'gpt-6-astra',label:'GPT-6-Astra'},models:[{id:'gpt-6-luna',label:'GPT-6-Luna'}],availability:{'gpt-6-astra':fake.state==='busy'?'busy':'not-on-plan'},...fake.body};
   await win.loadURL(`http://localhost:${port}`);
   await waitFor(`${pill}?.dataset.state===${js(fake.state)}`,'Pill should show '+fake.state);
   await ok(`${pill}.textContent.includes('GPT-6-Astra')&&${pill}.title.includes(${js(fake.body.reason.slice(0,25))})`,fake.state+' reason in tooltip');
   await shot('ai-status-'+fake.state+'-sim');
  }
  fakeStatus=null;
  // 3. Offline (signed out): gray dot, "offline", click opens Settings with the AI Account dialog.
  simulateOffline=true;
  await win.loadURL(`http://localhost:${port}`);
  await waitFor(`${pill}?.dataset.online==='false'`,'Pill should show offline');
  await ok(`${pill}.textContent.includes('offline')&&${pill}.querySelector('span').className.includes('bg-neutral-400')&&${pill}.title.includes('Not signed in to Claude')`,'Offline look and reason');
  await shot('ai-status-offline');
  await run(`${pill}.click()`);
  await waitFor(`document.body.textContent.includes('Grading provider')`,'Clicking offline pill should open the AI Account dialog');
  await shot('ai-status-account-dialog');
  // 4. No local server at all (opened from file://): explains that no AI is connected.
  await win.loadFile(path.join(dist,'index.html'));
  await waitFor(`${pill}?.dataset.online==='false'&&${pill}.textContent.includes('No AI connected')`,'file:// fallback should be offline / No AI connected');
  if(statusHits>(process.env.REAL_PROBE==='1'?60:30))throw Error('Status polled too often: '+statusHits);
  console.log(`PASS: pill shows "${r.text}" (${real.online?'online':'offline'}, real ${real.providerLabel}), bottom-left, model switch updates live, offline gray + reason, click opens AI Account, no-server fallback. Status requests: ${statusHits}.`);
  app.exit(0);
 }catch(e){console.error('FAIL:',e.message);await shot('ai-status-failure');app.exit(1)}
});
