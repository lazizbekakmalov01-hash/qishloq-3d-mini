// Qishloq 3D cloud workflow. Configure Script Properties before running setup.
const STAGES = [
  ['Rejalash','Maqsadni aniqlang. Aniq ish rejasi va muvaffaqiyat mezonlarini yozing.'],
  ['Tadqiqot','Berilgan materialdagi dalillar va manbalarni ajrating. Yetishmagan ma’lumotlarni belgilang.'],
  ['Tahlil','Dalillar asosida sabablar, oqibatlar va amaliy yechimlarni tahlil qiling.'],
  ['Tanqid','Oldingi natijalarni tanqidiy baholang. Zaif joylar, noaniqliklar va yaxshilashlarni ko‘rsating.'],
  ['Tahrir','Natijalarni izchil va tushunarli shaklga keltiring. Tanqidni hisobga oling.'],
  ['Yakuniy xulosa','Umumiy hisobot yozing. Topshiriq maqsadi, bajarilgan ishlar, natija, qolgan cheklovlar va keyingi qadamlarni ko‘rsating.']
];
const PAGE = 'https://raw.githubusercontent.com/lazizbekakmalov01-hash/qishloq-3d-mini/main/qishloq-cloud.html';
function store(){return PropertiesService.getScriptProperties()}
function config(){
  const p=store().getProperties();
  if(!p.TELEGRAM_BOT_TOKEN||!p.GEMINI_API_KEY||!p.OWNER_CHAT_ID||!p.APP_URL) throw new Error('Bot, Gemini, OWNER_CHAT_ID va APP_URL sozlamalari kerak.');
  return p;
}
function doGet(){
  const r=UrlFetchApp.fetch(PAGE,{muteHttpExceptions:true});
  if(r.getResponseCode()!==200) return HtmlService.createHtmlOutput('Sahifa vaqtincha mavjud emas.');
  return HtmlService.createHtmlOutput(r.getContentText()).setTitle('Qishloq 3D').addMetaTag('viewport','width=device-width, initial-scale=1');
}
function tg(method,body,p){
  const r=UrlFetchApp.fetch('https://api.telegram.org/bot'+p.TELEGRAM_BOT_TOKEN+'/'+method,{
    method:'post',contentType:'application/json',payload:JSON.stringify(body),muteHttpExceptions:true
  });
  const d=JSON.parse(r.getContentText());
  if(!d.ok) throw new Error('Telegram kodi '+r.getResponseCode());
  return d.result;
}
function sendToOwner(text,p){
  const chars=Array.from(text);
  for(let i=0;i<chars.length;i+=1700) tg('sendMessage',{chat_id:p.OWNER_CHAT_ID,text:chars.slice(i,i+1700).join('')},p);
}
function createReport(id,j){
  const doc=DocumentApp.create('Qishloq hisobot '+id.slice(0,8));
  const body=doc.getBody();
  body.appendParagraph('Qishloq 3D — topshiriq hisoboti').setHeading(DocumentApp.ParagraphHeading.TITLE);
  body.appendParagraph('Sana: '+Utilities.formatDate(new Date(),'UTC','yyyy-MM-dd HH:mm')+' UTC');
  body.appendParagraph('Topshiriq').setHeading(DocumentApp.ParagraphHeading.HEADING1);
  body.appendParagraph(j.task);
  body.appendParagraph('Holat: '+(j.status==='done'?'Tayyor':'Xatolik')+' · '+j.count+'/6 bosqich');
  if(j.error) body.appendParagraph('Cheklov: '+j.error);
  for(let i=0;i<j.count;i++){
    body.appendParagraph((i+1)+'. '+STAGES[i][0]).setHeading(DocumentApp.ParagraphHeading.HEADING1);
    body.appendParagraph(result(id,i));
  }
  doc.saveAndClose();
  return doc.getId();
}
function sendReportPdf(docId,id,p){
  const pdf=DriveApp.getFileById(docId).getAs(MimeType.PDF).setName('Qishloq-hisobot-'+id.slice(0,8)+'.pdf');
  const r=UrlFetchApp.fetch('https://api.telegram.org/bot'+p.TELEGRAM_BOT_TOKEN+'/sendDocument',{
    method:'post',payload:{chat_id:p.OWNER_CHAT_ID,document:pdf,caption:'Qishloq 3D — topshiriq hisoboti'},muteHttpExceptions:true
  });
  if(!JSON.parse(r.getContentText()).ok) throw new Error('PDF yuborilmadi. Telegram kodi '+r.getResponseCode());
}
function setup(){
  const p=config();tg('getMe',{},p);
  if(!ScriptApp.getProjectTriggers().some(t=>t.getHandlerFunction()==='pollBot'))
    ScriptApp.newTrigger('pollBot').timeBased().everyMinutes(1).create();
}
function meta(id){
  const raw=store().getProperty('JOB_'+id);
  if(!raw) throw new Error('Topshiriq topilmadi.');
  return JSON.parse(raw);
}
function put(id,j){store().setProperty('JOB_'+id,JSON.stringify(j))}
function result(id,i){return store().getProperty('RESULT_'+id+'_'+i)||''}
function getCloudJob(id){
  const j=meta(id),results=[];
  for(let i=0;i<j.count;i++) results.push(result(id,i));
  return {task:j.task,status:j.status,active:j.count,results:results,error:j.error||'',notice:j.lastNotice||'',notified:!!j.notified,pdfSent:!!j.pdfSent,notifyError:j.notifyError||''};
}
function startCloudJob(text,focus){
  if(typeof text!=='string'||!text.trim()||Utilities.newBlob(text).getBytes().length>6000)
    throw new Error('Topshiriqni qisqaroq yozing.');
  if(!Number.isInteger(focus)||focus<0||focus>=6) focus=0;
  config();
  const lock=LockService.getScriptLock();lock.waitLock(10000);
  try{
    const active=store().getProperty('ACTIVE_JOB');
    if(active && !meta(active).notified) throw new Error('Avvalgi topshiriq yoki uning PDF hisoboti hali yakunlanmagan.');
    const id=Utilities.getUuid();
    put(id,{task:text.trim(),focus:focus,status:'queued',count:0,created:Date.now(),notified:false});
    store().setProperty('ACTIVE_JOB',id);
    return id;
  }finally{lock.releaseLock()}
}
function askGemini(stage,task,previous,p){
  const day=Utilities.formatDate(new Date(),'UTC','yyyy-MM-dd');
  const s=store(),count=s.getProperty('COUNT_DAY')===day?Number(s.getProperty('COUNT')||0):0;
  if(count>=(Number(p.DAILY_REQUEST_LIMIT)||30)) throw new Error('Kunlik Gemini chegarasi tugadi.');
  s.setProperties({COUNT_DAY:day,COUNT:String(count+1)});
  const model=p.GEMINI_MODEL||'gemini-3.5-flash-lite';
  const body={systemInstruction:{parts:[{text:STAGES[stage][1]+' Foydalanuvchi tilida javob bering. Fakt va manbalarni to‘qimang. Berilmagan ma’lumotni noaniq deb belgilang.'}]},
    contents:[{role:'user',parts:[{text:'Topshiriq: '+task+'\nOldingi bosqichlar:\n'+previous}]}],
    generationConfig:{maxOutputTokens:1200}};
  let r;
  try{
    r=UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/'+encodeURIComponent(model)+':generateContent',{
      method:'post',contentType:'application/json',headers:{'x-goog-api-key':p.GEMINI_API_KEY},
      payload:JSON.stringify(body),muteHttpExceptions:true
    });
  }catch(_){const e=new Error('Gemini bilan vaqtinchalik aloqa xatosi.');e.retryable=true;throw e}
  if(r.getResponseCode()!==200){
    const e=new Error('Gemini kodi '+r.getResponseCode());
    e.retryable=[429,500,502,503,504].includes(r.getResponseCode());throw e;
  }
  const d=JSON.parse(r.getContentText()),parts=d.candidates?.[0]?.content?.parts;
  const text=parts?.filter(x=>!x.thought).map(x=>x.text||'').join('').trim();
  if(!text) throw new Error('Gemini matnli javob qaytarmadi.');
  let out=text;
  while(Utilities.newBlob(out).getBytes().length>6500) out=out.slice(0,-100);
  return out;
}
function processCloudJob(id){
  const p=config(),lock=LockService.getScriptLock();lock.waitLock(10000);
  let j;
  try{
    j=meta(id);
    if(j.status==='done'||j.status==='failed'||j.nextAttempt>Date.now()||(j.status==='running'&&j.lease>Date.now())) return;
    j.status='running';j.lease=Date.now()+7*60*1000;put(id,j);
  }finally{lock.releaseLock()}
  try{
    for(let i=j.count;i<6;i++){
      const previous=Array.from({length:i},(_,k)=>STAGES[k][0]+': '+result(id,k)).join('\n\n');
      const answer=askGemini(i,j.task,previous,p);
      store().setProperty('RESULT_'+id+'_'+i,answer);
      j.count=i+1;j.retries=0;j.nextAttempt=0;j.lastNotice='';j.lease=Date.now()+7*60*1000;put(id,j);
    }
    j.status='done';put(id,j);
  }catch(e){
    if(e.retryable&&(j.retries||0)<3){
      j.retries=(j.retries||0)+1;j.status='queued';j.nextAttempt=Date.now()+15000*Math.pow(2,j.retries-1);
      j.lastNotice='Gemini vaqtincha band. Qayta urinish '+j.retries+'/3.';put(id,j);return;
    }
    j.status='failed';j.error=String(e.message||'Ish bajarilmadi.').slice(0,250);put(id,j);
  }
  notifyJob(id,p);
}
function notifyJob(id,p){
  const lock=LockService.getScriptLock();lock.waitLock(10000);
  let j;
  try{
    j=meta(id);
    if(j.notified||!['done','failed'].includes(j.status)||j.notifyLease>Date.now())return;
    j.notifyLease=Date.now()+7*60*1000;put(id,j);
  }finally{lock.releaseLock()}
  try{
    if(!j.docId){j.docId=createReport(id,j);put(id,j)}
    if(!j.pdfSent){sendReportPdf(j.docId,id,p);j.pdfSent=true;put(id,j)}
    j.notified=true;j.notifyError='';
  }catch(e){j.notifyError=String(e.message||'Hisobot yuborilmadi.').slice(0,200)}
  finally{j.notifyLease=0;put(id,j)}
}
function pollBot(){
  const settings=store().getProperties();
  if(!settings.TELEGRAM_BOT_TOKEN||!settings.GEMINI_API_KEY||!settings.OWNER_CHAT_ID||!settings.APP_URL)return;
  const p=config(),lock=LockService.getScriptLock();
  if(!lock.tryLock(1000))return;
  try{
    const offset=Number(store().getProperty('OFFSET')||0);
    const updates=tg('getUpdates',{offset:offset,limit:10,timeout:0,allowed_updates:['message']},p);
    updates.forEach(u=>{
      const m=u.message;
      if(m?.chat?.type==='private' && String(m.chat.id)===String(p.OWNER_CHAT_ID)){
        tg('sendMessage',{chat_id:m.chat.id,text:'Qishloq 3D ni oching. Olti bosqichni sahifada kuzating.',reply_markup:{
          keyboard:[[{text:'🏡 Qishloq 3D',web_app:{url:p.APP_URL}}]],resize_keyboard:true
        }},p);
      }
      store().setProperty('OFFSET',String(u.update_id+1));
    });
  }finally{lock.releaseLock()}
  const id=store().getProperty('ACTIVE_JOB');if(!id)return;
  const j=meta(id);
  if(j.status==='queued'||(j.status==='running'&&j.lease<Date.now()))processCloudJob(id);
  else if(['done','failed'].includes(j.status)&&!j.notified)notifyJob(id,p);
}
