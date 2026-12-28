// Qishloq 3D — vazifaga mos agentlar va kuzatiladigan ishlar.
const PAGE='https://raw.githubusercontent.com/lazizbekakmalov01-hash/qishloq-3d-mini/main/qishloq-cloud.html';
const AGENTS=[
 {name:'Tadqiqotchi',skill:'Dalillar va manbalar',tools:['text_stats','extract_links','extract_lines','web_search'],guide:'Berilgan dalillarni ajrat, manbalarni bahola. Qidiruv ishlamasa buni ochiq ayt.'},
 {name:'Tarjimon va muharrir',skill:'Tarjima va tahrir',tools:['text_stats','extract_lines'],guide:'Matnni so‘ralgan tilga tarjima qil yoki tahrirla. Mazmunni saqla.'},
 {name:'Til ustozi',skill:'Til va IELTS',tools:['text_stats','extract_lines'],guide:'Til mashqlari, grammatika va IELTS uchun amaliy yordam ber.'},
 {name:'Dasturchi',skill:'Kod va hisoblash',tools:['calculate','text_stats','extract_lines'],guide:'So‘ralgan dasturiy yechim, kod yoki hisobni tayyorla. Ishga tushirilmagan kodni sinovdan o‘tdi deb aytma.'},
 {name:'Tanqidchi',skill:'Tekshirish va baholash',tools:['calculate','text_stats','extract_links'],guide:'Natijalarni dalil va mezonlarga ko‘ra tekshir, xatolarni va noaniqliklarni ko‘rsat.'},
 {name:'Boshqaruvchi',skill:'Reja va yakunlash',tools:['calculate','text_stats','extract_lines'],guide:'Maqsad, amaliy reja va natijani shakllantir. Keraksiz bosqichlarni qo‘shma.'}
];
const TOOL_HELP={
 calculate:'Arifmetik ifodani hisoblaydi. input faqat sonlar va + - * / ( ) bo‘lsin.',
 text_stats:'Matndagi so‘z, belgi va qatorlar sonini hisoblaydi. input matn.',
 extract_links:'Berilgan matndan URL manbalarni ajratadi. input matn.',
 extract_lines:'Berilgan matnning bo‘sh bo‘lmagan qatorlarini ajratadi. input matn.',
 web_search:'Google qidiruvi orqali dalil izlaydi. input qidiruv savoli. Faqat WEB_SEARCH_ENABLED=true bo‘lsa.'
};
function store(){return PropertiesService.getScriptProperties()}
function config(){
 const p=store().getProperties();
 if(!p.TELEGRAM_BOT_TOKEN||!p.GEMINI_API_KEY||!p.OWNER_CHAT_ID||!p.APP_URL) throw Error('Bulut sozlamalari yetishmaydi.');
 return p;
}
function doGet(){
 const r=UrlFetchApp.fetch(PAGE,{muteHttpExceptions:true});
 if(r.getResponseCode()!==200)return HtmlService.createHtmlOutput('Sahifa vaqtincha mavjud emas.');
 return HtmlService.createHtmlOutput(r.getContentText()).setTitle('Qishloq 3D').addMetaTag('viewport','width=device-width,initial-scale=1');
}
function tg(method,body,p){
 const r=UrlFetchApp.fetch('https://api.telegram.org/bot'+p.TELEGRAM_BOT_TOKEN+'/'+method,{method:'post',contentType:'application/json',payload:JSON.stringify(body),muteHttpExceptions:true});
 const d=JSON.parse(r.getContentText());if(!d.ok)throw Error('Telegram kodi '+r.getResponseCode());return d.result;
}
function setup(){
 const p=config();tg('getMe',{},p);
 if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==='pollBot'))
   ScriptApp.newTrigger('pollBot').timeBased().everyMinutes(1).create();
}
function limits(p){return {hour:Number(p.HOURLY_REQUEST_LIMIT)||15,day:Number(p.DAILY_REQUEST_LIMIT)||30,month:Number(p.MONTHLY_REQUEST_LIMIT)||500}}
function buckets(){
 const d=new Date(),tz='Asia/Tashkent';
 return {hour:'USAGE_H_'+Utilities.formatDate(d,tz,'yyyyMMddHH'),day:'USAGE_D_'+Utilities.formatDate(d,tz,'yyyyMMdd'),month:'USAGE_M_'+Utilities.formatDate(d,tz,'yyyyMM')};
}
function readBucket(k){const s=store().getProperty(k);return s?JSON.parse(s):{requests:0,input:0,output:0,total:0,unknown:0}}
function usageView(){
 const p=config(),b=buckets(),l=limits(p),out={};
 Object.keys(b).forEach(k=>out[k]=Object.assign(readBucket(b[k]),{limit:l[k]}));
 out.pricing=!!(Number(p.INPUT_USD_PER_M)>0&&Number(p.OUTPUT_USD_PER_M)>0);
 if(out.pricing)Object.keys(b).forEach(k=>out[k].usd=(out[k].input*Number(p.INPUT_USD_PER_M)+out[k].output*Number(p.OUTPUT_USD_PER_M))/1e6);
 return out;
}
function reserve(n,p){
 const lock=LockService.getScriptLock();lock.waitLock(10000);
 try{
  const b=buckets(),l=limits(p),v={};
  Object.keys(b).forEach(k=>{v[k]=readBucket(b[k]);if(v[k].requests+n>l[k])throw Error(({hour:'Soatlik',day:'Kunlik',month:'Oylik'})[k]+' so‘rov chegarasi tugadi.')});
  Object.keys(b).forEach(k=>{v[k].requests+=n;v[k].unknown+=n;store().setProperty(b[k],JSON.stringify(v[k]))});
  return b;
 }finally{lock.releaseLock()}
}
function account(b,metas){
 const lock=LockService.getScriptLock();lock.waitLock(10000);
 try{
  Object.keys(b).forEach(k=>{
   const v=readBucket(b[k]);
   metas.forEach(m=>{if(!m||!Number.isFinite(m.totalTokenCount))return;
    const input=Number(m.promptTokenCount)||0,total=Number(m.totalTokenCount)||0;
    v.input+=input;v.output+=Math.max(0,total-input);v.total+=total;v.unknown=Math.max(0,v.unknown-1);
   });
   store().setProperty(b[k],JSON.stringify(v));
  });
 }finally{lock.releaseLock()}
}
function generate(reqs,p){
 const b=reserve(reqs.length,p),model=p.GEMINI_MODEL||'gemini-3.5-flash-lite',start=Date.now();
 const requests=reqs.map(q=>{
  const body={systemInstruction:{parts:[{text:q.system}]},contents:[{role:'user',parts:[{text:q.prompt}]}],
   generationConfig:{maxOutputTokens:q.max||1400}};
  if(q.json)body.generationConfig.responseMimeType='application/json';
  if(q.search)body.tools=[{google_search:{}}];
  return {url:'https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',
   method:'post',contentType:'application/json',headers:{'x-goog-api-key':p.GEMINI_API_KEY},payload:JSON.stringify(body),muteHttpExceptions:true};
 });
 let responses;
 try{responses=UrlFetchApp.fetchAll(requests)}catch(_){responses=[]}
 const parsed=reqs.map((q,i)=>{
  const r=responses[i];if(!r)return {error:'Gemini aloqa xatosi',retry:true,ms:Date.now()-start};
  const code=r.getResponseCode();let d={};try{d=JSON.parse(r.getContentText())}catch(_){}
  if(code!==200)return {error:'Gemini kodi '+code,retry:[429,500,502,503,504].includes(code),meta:d.usageMetadata,ms:Date.now()-start};
  const c=d.candidates?.[0],text=(c?.content?.parts||[]).filter(x=>!x.thought).map(x=>x.text||'').join('').trim();
  const sources=(c?.groundingMetadata?.groundingChunks||[]).map(x=>x.web?.uri).filter(Boolean);
  return {text,meta:d.usageMetadata,sources,ms:Date.now()-start,error:text?'':'Gemini matn qaytarmadi.'};
 });
 account(b,parsed.map(x=>x.meta));return parsed;
}
function calculate(s){
 if(!/^[\d\s.+*/()\-]{1,160}$/.test(s))throw Error('Faqat arifmetik ifoda kerak.');
 const a=s.match(/\d*\.?\d+|[()+*/-]/g)||[];let i=0;
 function atom(){const t=a[i++];if(t==='-')return -atom();if(t==='+')return atom();
  if(t==='('){const v=sum();if(a[i++]!==')')throw Error('Qavs xato.');return v}
  if(t===undefined||!/^\d*\.?\d+$/.test(t))throw Error('Ifoda xato.');return Number(t)}
 function mul(){let v=atom();while(a[i]==='*'||a[i]==='/'){const op=a[i++],w=atom();v=op==='*'?v*w:v/w}return v}
 function sum(){let v=mul();while(a[i]==='+'||a[i]==='-'){const op=a[i++],w=mul();v=op==='+'?v+w:v-w}return v}
 const v=sum();if(i!==a.length||!Number.isFinite(v))throw Error('Hisoblab bo‘lmadi.');return String(v);
}
function runTool(name,input,p){
 const s=String(input||'').slice(0,6000);
 if(name==='calculate')return calculate(s);
 if(name==='text_stats')return JSON.stringify({belgilar:s.length,sozlar:(s.match(/\S+/g)||[]).length,qatorlar:s?s.split(/\r?\n/).length:0});
 if(name==='extract_links')return JSON.stringify([...new Set(s.match(/https?:\/\/[^\s<>"')]+/g)||[])]);
 if(name==='extract_lines')return s.split(/\r?\n/).map(x=>x.trim()).filter(Boolean).slice(0,100).join('\n');
 if(name==='web_search'){
  if(p.WEB_SEARCH_ENABLED!=='true')throw Error('Internet qidiruvi sozlamada yoqilmagan.');
  throw Error('Qidiruv alohida bosqichda bajariladi.');
 }
 throw Error('Ko‘nikma topilmadi.');
}
function meta(id){const s=store().getProperty('JOB_'+id);if(!s)throw Error('Vazifa topilmadi.');const j=JSON.parse(s);if(!j.task)j.task=store().getProperty('TASK_'+id)||'';return j}
function put(id,j){const copy=Object.assign({},j);if(copy.task){if(!store().getProperty('TASK_'+id))store().setProperty('TASK_'+id,copy.task);delete copy.task}store().setProperty('JOB_'+id,JSON.stringify(copy))}
function artifact(id,role){const s=store().getProperty('ART_'+id+'_'+role);return s?JSON.parse(s):null}
function saveArtifact(id,role,a){
 let s=JSON.stringify(a);
 while(Utilities.newBlob(s).getBytes().length>8000){
  if(a.answer&&a.answer.length>500)a.answer=a.answer.slice(0,-200)+'…';
  else if(a.tools?.some(t=>t.output.length>200)){const t=a.tools.find(t=>t.output.length>200);t.output=t.output.slice(0,-200)+'…'}
  else throw Error('Natija saqlash chegarasidan oshdi.');
  s=JSON.stringify(a);
 }
 store().setProperty('ART_'+id+'_'+role,s);
}
function events(j,tag,rs){
 j.calls=(j.calls||0)+rs.length;j.tokens=j.tokens||0;j.unknown=j.unknown||0;j.input=j.input||0;j.output=j.output||0;
 rs.forEach(r=>{const m=r.meta;if(!m||!Number.isFinite(m.totalTokenCount)){j.unknown++;return}
  const inp=Number(m.promptTokenCount)||0;j.input+=inp;j.output+=Math.max(0,m.totalTokenCount-inp);j.tokens+=m.totalTokenCount;
 });
 j.log=j.log||[];j.log.push({tag,at:Date.now(),ms:Math.max(...rs.map(r=>r.ms||0)),calls:rs.length,errors:rs.filter(r=>r.error).length,
   tokens:rs.reduce((n,r)=>n+(Number(r.meta?.totalTokenCount)||0),0)});
}
function startCloudJob(text,focus){
 if(typeof text!=='string'||!text.trim()||Utilities.newBlob(text).getBytes().length>6000)throw Error('Matn 6000 baytdan oshmasin.');
 config();const lock=LockService.getScriptLock();lock.waitLock(10000);
 try{
  const s=store(),active=s.getProperty('ACTIVE_JOB');
  if(active&&!meta(active).notified)throw Error('Avvalgi ish yoki PDF hali yakunlanmagan.');
  const id=Utilities.getUuid();put(id,{task:text.trim(),focus:Number.isInteger(focus)&&focus>=0&&focus<6?focus:-1,status:'queued',created:Date.now(),
    plan:[],done:[],active:[],calls:0,tokens:0,unknown:0,input:0,output:0,log:[],notified:false});
  s.setProperty('ACTIVE_JOB',id);
  const list=JSON.parse(s.getProperty('JOB_INDEX')||'[]');list.unshift(id);s.setProperty('JOB_INDEX',JSON.stringify(list.slice(0,50)));
  return id;
 }finally{lock.releaseLock()}
}
function getCloudJob(id){
 const j=meta(id);
 if(!j.plan){return {task:j.task,status:j.status,legacy:true,plan:[],items:[],active:[],calls:0,tokens:0,unknown:0,notified:!!j.notified,pdfSent:!!j.pdfSent}}
 return {task:j.task,status:j.status,plan:j.plan,items:j.plan.map(x=>({role:x.role,data:artifact(id,x.role)})),
  active:j.active||[],done:j.done||[],calls:j.calls,tokens:j.tokens,unknown:j.unknown,notice:j.notice||'',error:j.error||'',
  pdfSent:!!j.pdfSent,notified:!!j.notified,created:j.created,elapsed:j.finished?j.finished-j.created:Date.now()-j.created};
}
function getJobHistory(){
 const ids=JSON.parse(store().getProperty('JOB_INDEX')||'[]');
 return ids.map(id=>{const j=meta(id);return {id,task:j.task,status:j.status,created:j.created,calls:j.calls||0,tokens:j.tokens||0}});
}
function routePrompt(j,p){
 return 'Topshiriq: '+j.task+'\nTanlangan ustaxona: '+j.focus+
 '\nAgentlar: '+JSON.stringify(AGENTS.map((a,i)=>({role:i,name:a.name,skill:a.skill})))+
 '\nFaqat kerakli agentlarni tanlang. Oddiy ish uchun bitta agent yetarli. Mustaqil ishlar parallel bo‘lsin. '+
 'JSON qaytaring {"plan":[{"role":0,"depends":[]}]} . depends faqat oldin ro‘yxatga qo‘shilgan agent indekslari. '+
 'Tanlash sababini "reason" maydonida yozing. Bir rolni takrorlamang.';
}
function parsePlan(text,focus){
 let d;try{d=JSON.parse(text)}catch(_){throw Error('Agent rejasi o‘qilmadi.')}
 if(!Array.isArray(d.plan)||!d.plan.length||d.plan.length>6)throw Error('Agent rejasi noto‘g‘ri.');
 const seen=new Set(),plan=[];
 d.plan.forEach(x=>{
  if(!Number.isInteger(x.role)||x.role<0||x.role>5||seen.has(x.role))throw Error('Agent tanlovi noto‘g‘ri.');
  const deps=Array.isArray(x.depends)?[...new Set(x.depends)]:[];
  if(deps.some(v=>!seen.has(v)))throw Error('Agent bog‘lanishi noto‘g‘ri.');
  plan.push({role:x.role,depends:deps});seen.add(x.role);
 });
 return {plan,reason:String(d.reason||'Vazifaga mos ko‘nikmalar tanlandi.').slice(0,500)};
}
function agentPrompt(id,j,x,p){
 const a=AGENTS[x.role],prev=x.depends.map(r=>AGENTS[r].name+': '+(artifact(id,r)?.answer||'')).join('\n');
 const data=artifact(id,x.role)||{},tools=a.tools.filter(t=>t!=='web_search'||p.WEB_SEARCH_ENABLED==='true');
 return {json:true,system:a.guide+' Foydalanuvchi tilida javob ber. Faktlarni to‘qima. '+
  'Kerak bo‘lsa ruxsat etilgan vositani chaqir. JSON: {"action":"tool","tool":"...","input":"..."} yoki {"action":"finish","answer":"..."}.',
  prompt:'Topshiriq: '+j.task+'\nBog‘liq natijalar: '+prev+'\nVositalar: '+JSON.stringify(Object.fromEntries(tools.map(t=>[t,TOOL_HELP[t]])))+
   '\nOldingi vosita natijalari: '+JSON.stringify(data.tools||[]),max:1600};
}
function reportProgress(id,j,p,label){
 try{tg('sendMessage',{chat_id:p.OWNER_CHAT_ID,text:'Qishloq 3D · '+id.slice(0,8)+'\n'+label+
  '\nBajarildi '+j.done.length+'/'+j.plan.length+' agent · '+j.calls+' so‘rov · '+j.tokens+' token'+(j.unknown?' ('+j.unknown+' so‘rovda token noma’lum)':'')},p)}
 catch(_){j.progressError='Telegram jarayon xabari yuborilmadi.'}
}
function processCloudJob(id){
 const p=config(),lock=LockService.getScriptLock();lock.waitLock(10000);let j;
 try{
  j=meta(id);if(!j.plan||j.notified||['done','failed'].includes(j.status)||j.nextAttempt>Date.now()||(j.status==='running'&&j.lease>Date.now()))return;
  j.status='running';j.lease=Date.now()+7*60*1000;put(id,j);
 }finally{lock.releaseLock()}
 try{
  if(!j.plan.length){
   j.active=[];const rs=generate([{json:true,system:'Siz vazifa taqsimlovchisiz. Faqat JSON qaytaring.',prompt:routePrompt(j,p),max:650}],p);
   events(j,'rejalashtirish',rs);put(id,j);
   if(rs[0].error){const e=Error(rs[0].error);e.retry=rs[0].retry;throw e}
   const route=parsePlan(rs[0].text,j.focus);j.plan=route.plan;j.reason=route.reason;
   reportProgress(id,j,p,'Tanlangan agentlar · '+j.plan.map(x=>AGENTS[x.role].name).join(', '));put(id,j);
  }
  const wave=j.plan.filter(x=>!j.done.includes(x.role)&&x.depends.every(r=>j.done.includes(r)));
  if(!wave.length)throw Error('Agent bog‘lanishlarini bajarib bo‘lmadi.');
  j.active=wave.map(x=>x.role);put(id,j);
  const rs=generate(wave.map(x=>agentPrompt(id,j,x,p)),p);rs.forEach((r,i)=>events(j,AGENTS[wave[i].role].name,[r]));
  let retry=false,fatal='';
  wave.forEach((x,i)=>{
   const r=rs[i],a=artifact(id,x.role)||{tools:[],steps:0};
   if(r.error){if(r.retry)retry=true;else fatal=r.error;return}
   let v;try{v=JSON.parse(r.text)}catch(_){fatal='Agent javobi JSON shaklida emas.';return}
   if(v.action==='finish'&&typeof v.answer==='string'&&v.answer.trim()){
    a.answer=v.answer.slice(0,4500);a.finished=true;saveArtifact(id,x.role,a);j.done.push(x.role);return;
   }
   if(v.action!=='tool'||!AGENTS[x.role].tools.includes(v.tool)||a.steps>=2){
    fatal='Agent vosita chegarasiga yetdi yoki noto‘g‘ri javob qaytardi.';return;
   }
   let out;const toolStart=Date.now();
   try{
    if(v.tool==='web_search'&&p.WEB_SEARCH_ENABLED==='true'){
     const sr=generate([{search:true,system:'Qidiruv natijasini qisqacha dalillar va manbalar bilan ber.',prompt:String(v.input||j.task).slice(0,2000)}],p);
     events(j,'qidiruv',sr);
     if(sr[0].error)throw Error(sr[0].error);
     out=sr[0].text+'\nManbalar: '+(sr[0].sources||[]).join(' ');
    }else out=runTool(v.tool,v.input,p);
   }catch(e){out='Xato: '+String(e.message).slice(0,150)}
   a.tools.push({name:v.tool,input:String(v.input||'').slice(0,700),output:String(out).slice(0,1800),ms:Date.now()-toolStart});a.steps++;saveArtifact(id,x.role,a);
  });
  j.active=[];put(id,j);
  if(fatal)throw Error(fatal);
  if(retry){j.retries=(j.retries||0)+1;if(j.retries>3)throw Error('Gemini qayta urinish chegarasi tugadi.');
   j.nextAttempt=Date.now()+15000*Math.pow(2,j.retries-1);j.notice='Vaqtinchalik xato. Qayta urinish '+j.retries+'/3.';}
  else{j.retries=0;j.nextAttempt=0;j.notice='';}
  reportProgress(id,j,p,'Agentlar bosqichi yangilandi.');
  if(j.done.length===j.plan.length){j.status='done';j.finished=Date.now();}
  else j.status='queued';
  j.lease=0;put(id,j);
 }catch(e){
  j.active=[];j.lease=0;
  if(e.retry&&(j.retries||0)<3){j.retries=(j.retries||0)+1;j.nextAttempt=Date.now()+15000*Math.pow(2,j.retries-1);j.status='queued';j.notice='Qayta urinish '+j.retries+'/3.';put(id,j);return}
  j.status='failed';j.error=String(e.message||'Ish to‘xtadi.').slice(0,220);j.finished=Date.now();put(id,j);
 }
 if(['done','failed'].includes(j.status))notifyJob(id,p);
}
function createReport(id,j,p){
 const doc=DocumentApp.create('Qishloq malumotnoma '+id.slice(0,8)),b=doc.getBody();
 function h(t){b.appendParagraph(t).setHeading(DocumentApp.ParagraphHeading.HEADING1)}
 b.appendParagraph('Qishloq 3D · Ish ma’lumotnomasi').setHeading(DocumentApp.ParagraphHeading.TITLE);
 b.appendParagraph('Ish raqami '+id.slice(0,8)+' · '+Utilities.formatDate(new Date(j.created),'Asia/Tashkent','yyyy-MM-dd HH:mm'));
 h('1. Topshiriq va holat');b.appendParagraph(j.task);
 b.appendParagraph('Holat: '+(j.status==='done'?'Tayyor':'To‘liq yakunlanmadi')+' · '+j.done.length+'/'+j.plan.length+' agent');
 if(j.error)b.appendParagraph('Cheklov: '+j.error);
 h('2. Tanlov va ish rejasi');b.appendParagraph(j.reason||'Reja tuzilmadi.');
 j.plan.forEach(x=>b.appendParagraph(AGENTS[x.role].name+' — '+AGENTS[x.role].skill+
  (x.depends.length?' · bog‘liq: '+x.depends.map(r=>AGENTS[r].name).join(', '):' · mustaqil')));
 h('3. Bajarilgan ishlar');
 j.plan.forEach(x=>{
  const a=artifact(id,x.role);b.appendParagraph(AGENTS[x.role].name).setHeading(DocumentApp.ParagraphHeading.HEADING2);
  if(!a){b.appendParagraph('Bajarilmadi.');return}
  (a.tools||[]).forEach(t=>{b.appendParagraph('Vosita: '+t.name+' · '+((t.ms||0)/1000).toFixed(2)+' s · kirish: '+t.input);b.appendParagraph('Natija: '+t.output)});
  b.appendParagraph(a.answer||'Yakuniy natija olinmadi.');
 });
 h('4. Sarf va vaqt');
 b.appendParagraph('Gemini so‘rovlari: '+j.calls+' · token: '+j.tokens+' · kirish: '+j.input+' · chiqish va fikrlash: '+j.output+
  ' · hisoblanmagan so‘rovlar: '+j.unknown);
 b.appendParagraph('Umumiy vaqt: '+Math.round(((j.finished||Date.now())-j.created)/1000)+' soniya.');
 (j.log||[]).forEach((e,i)=>b.appendParagraph((i+1)+'. '+e.tag+' · '+Utilities.formatDate(new Date(e.at||j.created),'Asia/Tashkent','HH:mm:ss')+' · '+e.calls+' so‘rov · '+e.tokens+' token · '+(e.ms/1000).toFixed(1)+' s · xato '+e.errors));
 if(Number(p.INPUT_USD_PER_M)>0&&Number(p.OUTPUT_USD_PER_M)>0)
  b.appendParagraph('Sozlangan tarif bo‘yicha taxminiy sarf: $'+((j.input*Number(p.INPUT_USD_PER_M)+j.output*Number(p.OUTPUT_USD_PER_M))/1e6).toFixed(6));
 else b.appendParagraph('Narx hisoblanmadi. Tarif sozlanmagan.');
 doc.saveAndClose();return doc.getId();
}
function notifyJob(id,p){
 const lock=LockService.getScriptLock();lock.waitLock(10000);let j;
 try{j=meta(id);if(j.notified||!['done','failed'].includes(j.status)||j.notifyLease>Date.now())return;
  j.notifyLease=Date.now()+7*60*1000;put(id,j);
 }finally{lock.releaseLock()}
 try{
  if(!j.docId){j.docId=createReport(id,j,p);put(id,j)}
  if(!j.pdfSent){
   const pdf=DriveApp.getFileById(j.docId).getAs(MimeType.PDF).setName('Qishloq-malumotnoma-'+id.slice(0,8)+'.pdf');
   const r=UrlFetchApp.fetch('https://api.telegram.org/bot'+p.TELEGRAM_BOT_TOKEN+'/sendDocument',
    {method:'post',payload:{chat_id:p.OWNER_CHAT_ID,document:pdf,caption:'Qishloq 3D · Batafsil ma’lumotnoma'},muteHttpExceptions:true});
   if(!JSON.parse(r.getContentText()).ok)throw Error('PDF yuborilmadi.');j.pdfSent=true;put(id,j);
  }
  j.notified=true;j.notifyError='';
 }catch(e){j.notifyError=String(e.message||'PDF xatosi').slice(0,150)}
 finally{j.notifyLease=0;put(id,j)}
}
function pollBot(){
 const p=config(),lock=LockService.getScriptLock();
 if(lock.tryLock(1000)){
  try{
   const offset=Number(store().getProperty('OFFSET')||0);
   const updates=tg('getUpdates',{offset,limit:10,timeout:0,allowed_updates:['message']},p);
   updates.forEach(u=>{
    const m=u.message;
    if(m?.chat?.type==='private'&&String(m.chat.id)===String(p.OWNER_CHAT_ID))
     tg('sendMessage',{chat_id:m.chat.id,text:'Qishloq 3D ni oching.',reply_markup:{keyboard:[[{text:'🏡 Qishloq 3D',web_app:{url:p.APP_URL}}]],resize_keyboard:true}},p);
    store().setProperty('OFFSET',String(u.update_id+1));
   });
  }catch(_){}finally{lock.releaseLock()}
 }
 const id=store().getProperty('ACTIVE_JOB');if(!id)return;
 const j=meta(id);
 if(!j.plan)return;
 if(j.status==='queued'||(j.status==='running'&&j.lease<Date.now()))processCloudJob(id);
 else if(['done','failed'].includes(j.status)&&!j.notified)notifyJob(id,p);
}

