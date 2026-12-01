// Verifies the one-screen question grid, uncapped solved-progress storage,
// migration from older history, and the Settings "start fresh" controls.
// Run: npx electron scripts/gpn/progress-check.cjs   (SHOTS=dir saves screenshots)
const {app,BrowserWindow}=require('electron');const fs=require('fs');const path=require('path');
const root=path.resolve(__dirname,'../..');
app.setPath('userData',fs.mkdtempSync('/private/tmp/parrot-progress-check-'));app.disableHardwareAcceleration();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1150,height:1000,webPreferences:{contextIsolation:true}});
 const run=code=>win.webContents.executeJavaScript(code);const js=x=>JSON.stringify(x);
 const ok=async(code,note)=>{if(!await run(code))throw Error(note)};
 const click=async text=>{await run(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${js(text)});if(!b)throw Error('Missing button '+${js(text)});b.click()})()`);await pause(200)};
 const section=async title=>{await run(`[...document.querySelectorAll('button')].find(b=>b.querySelector('h2')?.textContent===${js(title)}).click()`);await pause(250)};
 const shot=async name=>{if(!process.env.SHOTS)return;fs.mkdirSync(process.env.SHOTS,{recursive:true});fs.writeFileSync(path.join(process.env.SHOTS,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 const openReadSelect=async()=>{await win.loadFile(path.join(root,'dist/index.html'));await pause(600);await section('GPN DET Sample');await click('Untimed practice');await section('Read and Select')};
 const gpnTitle=n=>`GPN · Read and Select · Question ${n}`;
 try{
  // Older installs only had det.history; their solved marks must carry over.
  await win.loadFile(path.join(root,'dist/index.html'));await pause(400);
  await run(`localStorage.clear();localStorage.setItem('det.history',JSON.stringify([{id:'old',title:${js(gpnTitle(7))},overall:120,date:'2026-09-01T00:00:00Z'}]));localStorage.setItem('det.settings',JSON.stringify({ttsRate:1.25}))`);
  await openReadSelect();
  await ok(`document.querySelectorAll('button[data-question]').length===500`,'Read and Select should show all 500 boxes on one screen');
  await ok(`!document.body.textContent.includes('Next page')&&!/\\b1 \\/ 10\\b/.test(document.body.textContent)`,'Pagination should be gone');
  await ok(`document.querySelector('button[data-question="7"]').title.endsWith('(completed)')`,'Migrated history should mark question 7 solved');
  await shot('read-select-grid');
  // Solve 45 questions through the real storage path: more than the 40-attempt history cap.
  await run(`(()=>{const h=JSON.parse(localStorage.getItem('det.history')||'[]');const p=JSON.parse(localStorage.getItem('det.progress')||'{}');for(let n=100;n<145;n++){const t=${js('GPN · Read and Select · Question ')}+n;h.unshift({id:'a'+n,title:t,overall:100});p[t]={best:100,last:100,date:new Date().toISOString()}}localStorage.setItem('det.history',JSON.stringify(h.slice(0,40)));localStorage.setItem('det.progress',JSON.stringify(p))})()`);
  // Now finish one more real question in the UI so upsertAttempt/recordProgress run for real.
  await run(`document.querySelector('button[data-question="1"]').click()`);await pause(250);
  await run(`document.querySelector('button.choice')?.click()`);await pause(80);
  for(let i=0;i<20&&!(await run(`document.body.textContent.includes('Question review')`));i++){
   await run(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>['Yes 1','Next','Submit','Finish','See results','See summary','Check'].includes(b.textContent.trim())&&!b.disabled);b?.click()})()`);await pause(250)}
  await ok(`!!JSON.parse(localStorage.getItem('det.progress'))[${js(gpnTitle(1))}]`,'Finishing a question should save it to det.progress');
  // Reload (same as restarting the app) and confirm all 47 solved marks survive.
  await openReadSelect();
  await ok(`[1,7,100,144].every(n=>document.querySelector('button[data-question="'+n+'"]').title.endsWith('(completed)'))`,'Solved marks must survive the 40-attempt cap and a reload');
  await ok(`document.querySelectorAll('button[data-question][title$="(completed)"]').length===47`,'Expected 47 solved boxes');
  await shot('read-select-solved');
  // Settings shows the count; "Clear progress" wipes progress + results but keeps settings.
  await win.loadFile(path.join(root,'dist/index.html'));await pause(500);
  await click('⚙️ Settings');
  await ok(`document.body.textContent.includes('47 solved questions')`,'Settings should report 47 solved');
  await run(`(()=>{const b=[...document.querySelectorAll('h2')].find(h=>h.textContent==='Saved progress');b.scrollIntoView()})()`);await pause(150);
  await shot('settings-start-fresh');
  await run(`window.confirm=()=>true;undefined`);
  await click('Clear progress & start fresh');
  await ok(`localStorage.getItem('det.progress')==='{}'&&!localStorage.getItem('det.history')&&JSON.parse(localStorage.getItem('det.settings')).ttsRate===1.25`,'Clear progress should keep settings');
  await openReadSelect();
  await ok(`document.querySelectorAll('button[data-question][title$="(completed)"]').length===0`,'No solved marks after clearing');
  // "Reset everything" also removes settings; cancelling the dialog changes nothing.
  await win.loadFile(path.join(root,'dist/index.html'));await pause(500);await click('⚙️ Settings');
  await run(`window.confirm=()=>false;undefined`);await click('Reset everything (incl. settings)');
  await ok(`!!localStorage.getItem('det.settings')`,'Cancel must not reset');
  await run(`window.confirm=()=>true;undefined`);await click('Reset everything (incl. settings)');
  await ok(`!localStorage.getItem('det.settings')&&localStorage.getItem('det.progress')==='{}'`,'Reset everything should clear settings too');
  console.log('PASS: one-screen grid (500 boxes, no paging), history migration, uncapped solved marks across reload, clear progress keeps settings, reset everything, cancel safe.');
  app.exit(0);
 }catch(e){console.error('FAIL:',e.message);await shot('failure');app.exit(1)}
});
