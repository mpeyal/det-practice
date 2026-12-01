// Verifies the one-screen question grid, continuous one-after-another runs with
// right/wrong results at the end, resume-where-you-stopped (also after closing
// the app mid-run), uncapped saved progress, and Settings "start fresh".
// Run: npx electron scripts/gpn/progress-check.cjs   (SHOTS=dir saves screenshots)
const {app,BrowserWindow}=require('electron');const fs=require('fs');const path=require('path');
const root=path.resolve(__dirname,'../..');const data=JSON.parse(fs.readFileSync(path.join(root,'src/data/gpnSamples.json')));
app.setPath('userData',fs.mkdtempSync('/private/tmp/parrot-progress-check-'));app.disableHardwareAcceleration();
const pause=ms=>new Promise(r=>setTimeout(r,ms));
app.whenReady().then(async()=>{
 const win=new BrowserWindow({show:false,width:1150,height:1000,webPreferences:{contextIsolation:true}});
 const run=code=>win.webContents.executeJavaScript(code);const js=x=>JSON.stringify(x);
 const ok=async(code,note)=>{if(!await run(code))throw Error(note)};
 const contains=async(text,note)=>{for(let i=0;i<25;i++){if(await run(`document.body.textContent.includes(${js(text)})`))return;await pause(120)}throw Error(note||('Missing text '+text))};
 const click=async text=>{await run(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${js(text)});if(!b)throw Error('Missing button '+${js(text)});b.click()})()`);await pause(200)};
 const clickStart=async prefix=>{await run(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim().startsWith(${js(prefix)}));if(!b)throw Error('Missing button '+${js(prefix)});b.click()})()`);await pause(250)};
 const section=async title=>{await run(`[...document.querySelectorAll('button')].find(b=>b.querySelector('h2')?.textContent===${js(title)}).click()`);await pause(250)};
 const shot=async name=>{if(!process.env.SHOTS)return;fs.mkdirSync(process.env.SHOTS,{recursive:true});fs.writeFileSync(path.join(process.env.SHOTS,name+'.png'),(await win.webContents.capturePage()).toPNG())};
 const home=async()=>{await win.loadFile(path.join(root,'dist/index.html'));await pause(600)};
 const openReadSelect=async()=>{await home();await section('GPN DET Sample');await click('Untimed practice');await section('Read and Select')};
 const gpnTitle=n=>`GPN · Read and Select · Question ${n}`;
 // Answer Read and Select question n, right or wrong on purpose.
 const answerRS=async(n,right)=>{const real=data.readSelect[n-1].isReal;await contains(data.readSelect[n-1].word,`Question ${n} word not shown`);await pause(350);await click((real===right)?'Yes 1':'No 2');await pause(150)};
 const status=n=>`document.querySelector('button[data-question="${n}"]').dataset.status`;
 try{
  // Older installs only had det.history; their solved marks must carry over.
  await home();
  await run(`localStorage.clear();localStorage.setItem('det.history',JSON.stringify([{id:'old',title:${js(gpnTitle(7))},overall:120,date:'2026-09-01T00:00:00Z'}]));localStorage.setItem('det.settings',JSON.stringify({ttsRate:1.25}));undefined`);
  await openReadSelect();
  await ok(`document.querySelectorAll('button[data-question]').length===500`,'Read and Select should show all 500 boxes on one screen');
  await ok(`!document.body.textContent.includes('Next page')&&!/\\b1 \\/ 10\\b/.test(document.body.textContent)`,'Pagination should be gone');
  await ok(`${status(7)}==='right'`,'Migrated history should mark question 7 solved');
  await ok(`document.querySelector('input[type=checkbox]').checked===false`,'Continuous mode (no per-question answers) is the default');

  // Continuous run from the first untried question: 1 right, 2 wrong, 3 right — no feedback screens between.
  await clickStart('▶ Continue from Question 1');
  await answerRS(1,true);
  await ok(`!document.body.textContent.includes('Nice!')`,'No answer screen between questions');
  await answerRS(2,false);await answerRS(3,true);
  await contains(data.readSelect[3].word,'Should be on question 4');
  await ok(`document.body.textContent.includes('3 answered')`,'Header should count answered questions');
  await shot('continuous-question');
  await clickStart('Finish & see results (3)');
  await contains('Right or wrong','Results should show right/wrong summary');
  await ok(`document.body.textContent.includes('✓ 2 right')&&document.body.textContent.includes('✗ 1 wrong')`,'Results should count 2 right, 1 wrong');
  await ok(`[...document.querySelectorAll('[data-result]')].map(b=>b.textContent+b.dataset.result).join()==='1right,2wrong,3right'`,'Per-question right/wrong boxes');
  await ok(`document.body.textContent.includes('GPN · Read and Select · Questions 1–3')`,'Run title');
  await shot('continuous-results');

  // Continue straight from the results page.
  await clickStart('▶ Continue from Question 4');
  await answerRS(4,true);
  // Close the app mid-run without finishing: progress and resume point must already be saved.
  await openReadSelect();
  await ok(`${status(1)}==='right'&&${status(2)}==='wrong'&&${status(3)}==='right'&&${status(4)}==='right'&&${status(5)}==='new'`,'Grid colors after runs');
  await ok(`document.querySelector('button[data-question="5"]').className.includes('ring-2')`,'Next question highlighted');
  await ok(`document.body.textContent.includes('✓ 4 right')&&document.body.textContent.includes('✗ 1 wrong')&&document.body.textContent.includes('495 not tried')`,'Section counts (incl. migrated #7)');
  await shot('read-select-grid');
  await clickStart('▶ Continue from Question 5');await answerRS(5,false);
  await clickStart('Finish & see results (1)');await click('Done — back to GPN practice');
  await ok(`${status(5)}==='wrong'&&document.body.textContent.includes('Continue from Question 6')`,'Resume after second run');

  // Tapping any number starts from there; going back earlier is allowed.
  await run(`document.querySelector('button[data-question="2"]').click()`);await pause(250);
  await answerRS(2,true);await clickStart('Finish & see results (1)');await click('Done — back to GPN practice');
  await ok(`${status(2)}==='right'`,'Re-answering an earlier question updates its mark');

  // Optional per-question answers still work.
  await run(`document.querySelector('input[type=checkbox]').click()`);await pause(150);
  await run(`document.querySelector('button[data-question="10"]').click()`);await pause(250);
  await answerRS(10,true);await contains('Nice!','Check-each mode should show the answer');
  await clickStart('Finish & see results (1)');await click('Done — back to GPN practice');
  await run(`document.querySelector('input[type=checkbox]').click()`);await pause(150);

  // Last question: the run ends by itself, and the section reports reaching the end.
  await run(`document.querySelector('button[data-question="500"]').click()`);await pause(250);
  await answerRS(500,true);await contains('Right or wrong','Last question should go to results');
  await ok(`![...document.querySelectorAll('button')].some(b=>b.textContent.startsWith('▶ Continue'))`,'No continue after the last question');
  await click('Done — back to GPN practice');await contains('You reached the end of all 500');

  // Other section types run continuously too: typed answers and writing (graded later).
  await home();await section('GPN DET Sample');await click('Untimed practice');await section('Fill in the Blanks');
  await clickStart('▶ Start from Question 1');await contains(data.fillBlanks[0].before.trim(),'FIB 1');await pause(350);await click('Next');
  await contains(data.fillBlanks[1].before.trim(),'FIB should move straight to question 2');
  await clickStart('Finish & see results (1)');
  await ok(`[...document.querySelectorAll('[data-result]')].map(b=>b.textContent+b.dataset.result).join()==='1wrong'`,'FIB right/wrong');
  await click('Done — back to GPN practice');await click('← GPN sections');await section('Write About the Photo');
  await clickStart('▶ Start from Question 1');await pause(350);
  await run(`(()=>{const e=document.querySelector('textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,'People are walking in a park.');e.dispatchEvent(new Event('input',{bubbles:true}))})()`);await pause(100);
  await click('Submit');await pause(200);
  await ok(`document.body.textContent.includes('1 answered')&&!!document.querySelector('textarea')&&document.querySelector('textarea').value===''`,'Writing should move straight to the next photo');
  await clickStart('Finish & see results (1)');
  await ok(`document.body.textContent.includes('1 to grade below')&&document.querySelector('[data-result]').dataset.result==='pending'`,'Writing shows as to-grade, not wrong');
  await click('Done — back to GPN practice');
  await ok(`document.querySelector('button[data-question="1"]').dataset.status==='done'&&document.body.textContent.includes('Continue from Question 2')`,'Writing marked done, resume at 2');

  // More than 40 solved questions survive (history keeps only 40 attempts).
  await run(`(()=>{const p=JSON.parse(localStorage.getItem('det.progress'));for(let n=100;n<145;n++)p[${js('GPN · Read and Select · Question ')}+n]={best:1,last:1,correct:true};localStorage.setItem('det.progress',JSON.stringify(p))})()`);
  await openReadSelect();
  await ok(`document.querySelectorAll('button[data-question][data-status=right]').length===52`,'Expected 52 right after adding 45');

  // Settings shows the count; "Clear progress" wipes marks, results and resume points but keeps settings.
  await home();await click('⚙️ Settings');
  await contains('55 solved questions','Settings should report solved count');
  await run(`[...document.querySelectorAll('h2')].find(h=>h.textContent==='Saved progress').scrollIntoView();undefined`);await pause(150);
  await shot('settings-start-fresh');
  await run(`window.confirm=()=>true;undefined`);
  await click('Clear progress & start fresh');
  await ok(`localStorage.getItem('det.progress')==='{}'&&!localStorage.getItem('det.history')&&!localStorage.getItem('det.resume')&&JSON.parse(localStorage.getItem('det.settings')).ttsRate===1.25`,'Clear progress should keep settings');
  await openReadSelect();
  await ok(`document.querySelectorAll('button[data-question]:not([data-status=new])').length===0&&document.body.textContent.includes('Start from Question 1')`,'Fresh start after clearing');
  // "Reset everything" also removes settings; cancelling the dialog changes nothing.
  await home();await click('⚙️ Settings');
  await run(`window.confirm=()=>false;undefined`);await click('Reset everything (incl. settings)');
  await ok(`!!localStorage.getItem('det.settings')`,'Cancel must not reset');
  await run(`window.confirm=()=>true;undefined`);await click('Reset everything (incl. settings)');
  await ok(`!localStorage.getItem('det.settings')&&localStorage.getItem('det.progress')==='{}'`,'Reset everything should clear settings too');
  console.log('PASS: one-screen grid, continuous run with no stops, right/wrong results, continue from results, resume after closing mid-run, jump to any number, optional per-question answers, end of section, >40 saved, clear progress, reset everything, cancel safe.');
  app.exit(0);
 }catch(e){console.error('FAIL:',e.message);await shot('failure');app.exit(1)}
});
