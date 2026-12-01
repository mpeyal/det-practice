// "Marked by" on AI grade cards: the model/provider that graded is shown, saved
// with the grade, still shown when the result is reopened from Recent results,
// and older grades without the record say so. Grading replies are controlled
// fixtures here (no real AI requests).
// Run: npx electron scripts/marked-by-check.cjs   (SHOTS=dir saves screenshots)
const {app,BrowserWindow}=require('electron');const fs=require('fs');const path=require('path');const {pathToFileURL}=require('url');
const root=path.resolve(__dirname,'..');const dist=process.env.TEST_DIST||path.join(root,'dist');
app.setPath('userData',fs.mkdtempSync('/private/tmp/parrot-marked-by-'));app.disableHardwareAcceleration();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
const REPLY=JSON.stringify({score:110,cefr:'B2',task_fulfillment:'Relevant.',coherence:'Clear.',vocabulary:'Good range.',grammar:'Mostly accurate.',summary:'A solid description.',improved_version:'A fuller example answer.'});
app.whenReady().then(async()=>{
 const {startServer}=await import(pathToFileURL(path.join(root,'server/server.mjs')));const {server,port}=await startServer({port:0,distDir:dist});
 let grades=0;
 const handler=server.listeners('request')[0];server.removeAllListeners('request');
 server.on('request',(req,res)=>{
  const json=o=>{res.setHeader('Content-Type','application/json');res.end(JSON.stringify(o))};
  if(req.url==='/api/health')return json({ok:true,backend:'openai-cli',provider:'openai'});
  if(req.url.startsWith('/api/status'))return json({ok:true,provider:'openai',providerLabel:'ChatGPT',signedIn:true,online:true,checking:false,busy:false,reason:'',model:'gpt-6-luna',modelLabel:'GPT-6-Luna',defaultModel:{id:'gpt-6-luna',label:'GPT-6-Luna'},models:[{id:'gpt-6-luna',label:'GPT-6-Luna'}],availability:{'gpt-6-luna':'ok'},labels:{'gpt-6-luna':'GPT-6-Luna'}});
  // Same response shape as the real /api/grade (text + who marked it).
  if(req.url==='/api/grade'){grades++;let b='';req.on('data',c=>b+=c);req.on('end',()=>json({ok:true,text:REPLY,model:'gpt-6-luna',providerLabel:'ChatGPT',modelLabel:'GPT-6-Luna'}));return}
  handler(req,res);
 });
 const win=new BrowserWindow({show:false,width:1150,height:1000,webPreferences:{contextIsolation:true}});
 const run=code=>win.webContents.executeJavaScript(code);const js=x=>JSON.stringify(x);
 const waitFor=async(code,note,ms=15000)=>{const end=Date.now()+ms;while(Date.now()<end){if(await run(code))return;await pause(100)}throw Error(note)};
 const click=async t=>{await run(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${js(t)});if(!b)throw Error('Missing button '+${js(t)});b.click()})()`);await pause(200)};
 const clickStart=async t=>{await run(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(${js(t)}));if(!b)throw Error('Missing button '+${js(t)});b.click()})()`);await pause(250)};
 const section=async t=>{await run(`[...document.querySelectorAll('button')].find(b=>b.querySelector('h2')?.textContent===${js(t)}).click()`);await pause(250)};
 const shot=async name=>{if(!process.env.SHOTS)return;fs.mkdirSync(process.env.SHOTS,{recursive:true});fs.writeFileSync(path.join(process.env.SHOTS,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 const marked=`document.querySelector('[data-testid=marked-by]')`;
 try{
  await win.loadURL(`http://localhost:${port}`);await pause(600);
  // Write one photo description, finish the run, and let the AI grade it on the results page.
  await section('GPN DET Sample');await click('Untimed practice');await section('Write About the Photo');
  await clickStart('▶ Start from Question 1');await pause(350);
  await run(`(()=>{const e=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'People are walking along a path in a green park.');e.dispatchEvent(new Event('input',{bubbles:true}))})()`);
  await click('Submit');await clickStart('Finish & see results (1)');
  await waitFor(`document.body.textContent.includes('Estimated practice grade')`,'AI grade card should appear');
  await waitFor(`${marked}?.textContent.includes('Marked by GPT-6-Luna · ChatGPT')`,'Card should say Marked by GPT-6-Luna · ChatGPT');
  const saved=await run(`JSON.parse(localStorage.getItem('det.history'))[0]`);
  const by=Object.values(saved.subjectiveResults||{})[0]?.gradedBy;
  if(!(by&&by.model==='GPT-6-Luna'&&by.provider==='ChatGPT'&&by.via==='subscription'&&by.at))throw Error('gradedBy not saved with the result: '+JSON.stringify(by));
  await run(`${marked}.scrollIntoView({block:'center'})`);await pause(150);await shot('marked-by-new');
  // Reopen from Recent results: the saved record is shown, and no new grading request is made.
  const before=grades;
  await click('Done — back to GPN practice');await win.loadURL(`http://localhost:${port}`);await pause(600);
  await run(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('GPN · Write About the Photo')).click()`);await pause(400);
  await waitFor(`${marked}?.textContent.includes('Marked by GPT-6-Luna · ChatGPT')`,'Reopened result should still say who marked it');
  if(grades!==before)throw Error('Reopening history must not re-grade');
  // An older saved grade (before this version) says the model was not recorded.
  await run(`(()=>{const h=JSON.parse(localStorage.getItem('det.history'));for(const r of Object.values(h[0].subjectiveResults))delete r.gradedBy;localStorage.setItem('det.history',JSON.stringify(h))})()`);
  await win.loadURL(`http://localhost:${port}`);await pause(600);
  await run(`[...document.querySelectorAll('button')].find(b=>b.textContent.includes('GPN · Write About the Photo')).click()`);await pause(400);
  await waitFor(`${marked}?.textContent.includes('not recorded')`,'Old grades should say the model was not recorded');
  await run(`${marked}.scrollIntoView({block:'center'})`);await pause(150);await shot('marked-by-old');
  console.log(`PASS: grade card shows "Marked by GPT-6-Luna · ChatGPT · <date>", saved with the result, kept on reopen without re-grading, older grades labelled not recorded. Grading requests: ${grades}.`);
  app.exit(0);
 }catch(e){console.error('FAIL:',e.message);await shot('marked-by-failure');app.exit(1)}
});
