'use strict';
/* Brauzer oynasi (confirm) o‘rniga sayt ichidagi tasdiqlash oynasi.
   confirm() sinxron bo‘lgani uchun: birinchi chaqiruvda oyna ochiladi va false qaytadi; «Ha» bosilsa
   javob eslab qolinadi va o‘sha tugma qayta bosiladi — ikkinchi chaqiruvda true qaytadi. */
(()=>{let last=null,okFor=null;const ok=new Set();
 document.addEventListener('click',e=>{if(!e.isTrusted)return;const t=e.target.closest('button,a,[data-act]');if(t!==okFor){ok.clear();okFor=null}last=t},true);
 const label=m=>/chiq/i.test(m)?['Chiqish',0]:/o‘chiril/i.test(m)?['O‘chirish',1]:/qaytarib/i.test(m)?['Qaytarib olish',1]:/tugatil/i.test(m)?['Tugatish',0]:['Ha',0];
 window.confirm=function(msg){msg=String(msg||'');if(ok.has(msg))return true;const target=last;
  let d=document.getElementById('cfdlg');if(!d){d=document.createElement('dialog');d.id='cfdlg';d.className='cfdlg';d.setAttribute('aria-labelledby','cfm');document.body.append(d)}
  const [lb,danger]=label(msg);
  d.innerHTML=`<p id="cfm" class="cfm"></p><div class="cfa"><button type="button" class="btn sec" data-cf="no">Bekor qilish</button><button type="button" class="btn${danger?' danger':''}" data-cf="ok">${lb}</button></div>`;
  d.querySelector('#cfm').textContent=msg;
  d.querySelector('[data-cf=no]').onclick=()=>d.close();
  d.querySelector('[data-cf=ok]').onclick=()=>{d.close();ok.add(msg);
   // sahifa qayta chizilgan bo‘lsa, o‘sha vazifadagi tugma (data-act / data-v) qaytadan topiladi
   let t=target;if(t&&!t.isConnected&&t.dataset?.act){const q=`[data-act="${CSS.escape(t.dataset.act)}"]`+(t.dataset.v!=null?`[data-v="${CSS.escape(t.dataset.v)}"]`:'');t=[...document.querySelectorAll(q)].find(x=>x.offsetParent)||document.querySelector(q)}
   okFor=t;if(t&&t.isConnected)t.click()};
  d.onclose=()=>{try{(target&&target.isConnected?target:document.body).focus()}catch(e){}};
  d.showModal();setTimeout(()=>d.querySelector(danger?'[data-cf=no]':'[data-cf=ok]')?.focus(),20);return false};
})();
/* INCLUSA: server, hisob va AI funksiyalari. index.html dagi global holatni (S, ACT, PAGES...) kengaytiradi. */
(()=>{
const api=async(path,o={})=>{
 const r=await fetch('/api/'+path,{method:o.method||(o.body!==undefined?'POST':'GET'),headers:o.body!==undefined&&!(o.body instanceof Blob)?{'Content-Type':'application/json'}:o.type?{'Content-Type':o.type}:{},
  body:o.body instanceof Blob?o.body:o.body!==undefined?JSON.stringify(o.body):undefined,credentials:'same-origin'});
 let d={};try{d=await r.json()}catch(e){}
 if(!r.ok)throw Object.assign(new Error(d.error||(r.status>=500?'Server javob bermadi. Birozdan keyin urining':'Xato')),{status:r.status,data:d});
 return d};
let GCID='',ME=null,AI=false,pushT=null,REAL=[],APPS={mine:[],incoming:[],jobs:[]},IMPACT=null,busy={},recOn=false,ready=false;
const lc=()=>({'Ruscha':'ru','Inglizcha':'en'})[S.lang]||'uz';
const live=document.createElement('div');live.id='say';live.className='sr';live.setAttribute('aria-live','polite');document.body.append(live);
const say=t=>{live.textContent='';setTimeout(()=>live.textContent=t,80)};
const fail=e=>{toast(e.message||'Xato',1);if(e.status===401){ME=null;location.hash='#/login'}};
const run=async(key,fn)=>{if(busy[key])return;busy[key]=1;const subm=[...window.__fdrop];window.__keepAll=true;try{update()}finally{window.__keepAll=false}
 try{await fn()}catch(e){subm.forEach(k=>window.__fdrop.delete(k));fail(e)}finally{delete busy[key];update()}};
const spin=(k,t,b)=>busy[k]?`<span class="spin" aria-hidden="true"></span>${b||'Tayyorlanmoqda…'}`:t;
const list=a=>a&&a.length?`<ul class="points">${a.map(x=>`<li>${esc(x)}</li>`).join('')}</ul>`:'';
const needAI=()=>AI?'':'<p class="small" style="color:var(--warn)">AI hozir ulanmagan. Keyinroq urinib ko‘ring.</p>';

window.CLOUD={
 push(){if(!ME||!ready)return;clearTimeout(pushT);const who=ME.id;pushT=setTimeout(()=>{pushT=null;if(ME&&ME.id===who)api('state',{method:'PUT',body:S}).catch(()=>{})},1200)},
 dbg(){return{REAL,APPS,IMPACT,ME}},
 track(k){if(ME)api('track',{body:{kind:k}}).catch(()=>{})},
 wipe(){if(ME&&confirm('Serverdagi hisobingiz ham butunlay o‘chirilsinmi?'))api('me',{method:'DELETE'}).then(()=>{ME=null;toast('Hisob o‘chirildi')}).catch(fail)},
 async afterOnb(d){
  return; // hisob endi faqat «Ro‘yxatdan o‘tish» (email yoki Google) orqali ochiladi
  try{const r=await api('register',{body:{phone:d.phone,name:d.name,password:d.password,state:S}});ME=r.user;notify('Hisob ochildi. Endi istalgan qurilmadan kirishingiz mumkin');toast('Hisob ochildi');loadApps()}
  catch(e){
   // raqam band bo‘lsa — o‘sha raqam va parol bilan kirib ko‘ramiz, yangi tanishuv ma’lumotini saqlab qolamiz
   if(e.status===409||/ro‘yxatdan o‘tgan/.test(e.message||'')){
    try{const r=await api('login',{body:{phone:d.phone,password:d.password}});ME=r.user;
     const keep={};for(const k of ['want','interests','level','lang','format','acc','needs','goal','skills','langs','headline','pub','prefs','cur'])if(S[k]!==undefined)keep[k]=S[k];
     S=mergeState({...(r.state||{}),...keep,user:S.user||r.user.name});ready=true;save();CLOUD.push();toast('Bu raqam bilan hisobingiz bor edi — kirildi');loadApps()}
    catch(e2){toast('Bu raqam ro‘yxatdan o‘tgan, parol mos kelmadi. «Kirish» orqali kiring',1)}}
   else toast(e.message,1)}
  delete draft.password;update()
 }
};

/* ---------- belgi va ikonalar ---------- */
Object.assign(ICON,{chart:'M4 20V10M10 20V4M16 20v-7M22 20H2',shield:'M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM8.5 12l2.5 2.5 4.5-5',spark:'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5L18 18M6 18l2.5-2.5M15.5 8.5L18 6',login:'M14 4h5v16h-5M10 8l4 4-4 4M14 12H3',team:'M8 11a3 3 0 100-6 3 3 0 000 6zM16 11a3 3 0 100-6 3 3 0 000 6zM2 20c.6-4 9.4-4 10 0M12 20c.6-4 9.4-4 10 0'});
NAV.splice(8,0,['impact','Natijalar','chart']);
Object.assign(TITLES,{impact:'Natijalar paneli',login:'Kirish',mentors:'Mentorlar va jamoa'});

/* ---------- kirish ---------- */
function loginPage(){
 if(ME)return `<div class="card onb"><h2>Siz tizimdasiz</h2><p class="muted">${esc(ME.name)} · ***${esc(ME.phone)}</p><div class="flex" style="margin-top:16px"><a class="btn" href="#/home">Kabinetga o‘tish</a><button class="btn sec" data-act="logout">Chiqish</button></div></div>`;
 return `<div class="card onb"><h2 style="margin-bottom:6px">Hisobingizga kiring</h2><p class="muted small" style="margin-bottom:18px">Jarayoningiz har qanday qurilmada saqlanib qoladi.</p>
 <form data-form="login" class="form"><div><label for="lp">Telefon raqam</label><input id="lp" name="phone" type="tel" inputmode="tel" autocomplete="tel" required placeholder="90 123 45 67"></div>
 <div><label for="lw">Parol</label><input id="lw" name="password" type="password" autocomplete="current-password"></div>
 <div class="flex between"><a href="#/start">Hisob ochish</a><button class="btn">${spin('login','Kirish','Kirilmoqda…')}</button></div></form></div>`;
}
PAGES.login=loginPage;

/* ---------- landing: kirish havolasi ---------- */
const _landing=landing;
window.landing=function(){return _landing().replace(/<a class="btn hide" href="#\/start">Kirish<\/a>/,'<a class="btn sec" href="#/login">Kirish</a><a class="btn hide" href="#/start">Boshlash</a>')};

/* ---------- onboarding: telefon, parol, ehtiyojlar ---------- */
const _onb=onboarding;
window.onboarding=function(){
 let h=_onb();
 if(step===0)h=h.replace('<p class="small muted">Demo versiyada parol va telefon so‘ralmaydi.</p>',
  `<fieldset><legend class="muted small">Hisob (ixtiyoriy, lekin tavsiya etiladi: jarayon boshqa qurilmada ham ochiladi)</legend><div class="row2"><div><label for="ph">Telefon raqam</label><input id="ph" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="90 123 45 67" value="${esc(draft.phone)}"></div><div><label for="pw">Parol (6+ belgi)</label><input id="pw" name="password" type="password" autocomplete="new-password" minlength="6"></div></div></fieldset><p class="small muted">Hisobingiz bormi? <a href="#/login">Kirish</a></p>`);
 if(step===5)h=h.replace('<div class="flex between">',`<div><label for="nd">Qo‘shimcha ehtiyojlar (ixtiyoriy)</label><textarea id="nd" name="needs" maxlength="300" rows="3" placeholder="Masalan: ekran o‘quvchi ishlataman, faqat yozma muloqot qulay, uzoq o‘tira olmayman">${esc(draft.needs)}</textarea><p class="small muted">AI kasb va ish tanlashda shuni hisobga oladi. Nogironlik turini yozish shart emas.</p></div><div class="flex between">`);
 return h};

/* ---------- AI tanishuv: anketa o‘rniga AI suhbat orqali o‘rganib chiqadi ---------- */
const IK_WANT=['Yangi kasb o‘rganish','Frilans topish','Doimiy ish topish','Ko‘nikmani oshirish'];
const ikNew=()=>({turns:[],q:`Salom, ${draft.name}! Men INCLUSA yordamchisiman. Sizga mos yo‘l tuzish uchun bir nechta qisqa savol beraman. Avval ayting: nimaga erishmoqchisiz?`,opts:IK_WANT,prof:null});
const bub=(t,me)=>`<div class="msg${me?' me':''}"><p>${esc(t)}</p></div>`;
const _onb2=window.onboarding;
window.onboarding=function(){
 if(draft.mode==='form'||!AI)return _onb2();
 if(step<1||step>5){const n=step?4:1;return _onb2().replace(/<div class="segs" aria-hidden="true">[\s\S]*?<\/div>/,`<div class="segs" aria-hidden="true">${[1,2,3,4].map(i=>`<i class="${i<=n?'on':''}"></i>`).join('')}</div>`).replace(/\d+-qadam \/ 7/,n+'-qadam / 4')}
 const k=draft.ik||(draft.ik=ikNew()),p=k.prof;
 const chat=k.turns.map(x=>bub(x.q)+bub(x.a,1)).join('')+(p?'':busy.ik?`<div class="msg"><p><span class="spin" aria-hidden="true"></span> O‘ylayapman…</p></div>`:bub(k.q));
 const body=p?`<section class="simp" role="region" aria-labelledby="ikh"><h3 id="ikh" tabindex="-1">Siz haqingizda shuni tushundim</h3><p>${esc(p.summary)}</p>
  <dl><dt>Maqsad</dt><dd>${esc(p.goal||p.want)}</dd><dt>Sohalar</dt><dd>${esc(p.interests.join(', '))}</dd><dt>Daraja</dt><dd>${esc(p.level)}</dd><dt>O‘rganish</dt><dd>${esc(p.format)} · ${esc(p.lang)}</dd>${p.acc.length?`<dt>Qulaylik</dt><dd>${esc(p.acc.join(', '))}</dd>`:''}${p.needs?`<dt>Ehtiyoj</dt><dd>${esc(p.needs)}</dd>`:''}${p.skills?.length?`<dt>Ko‘nikmalar</dt><dd>${esc(p.skills.join(', '))}</dd>`:''}${p.langs?.length?`<dt>Tillar</dt><dd>${esc(p.langs.map(l=>l.name+' — '+l.level).join(', '))}</dd>`:''}</dl>
  ${p.first?`<p class="small"><b>Birinchi qadam:</b> ${esc(p.first)}</p>`:''}</section>
  <label class="choice" style="margin-top:14px"><input type="checkbox" id="ikpub" checked><span>Profilim «Mutaxassislar» ro‘yxatida ochiq ko‘rinsin (ish beruvchilar topa oladi, istalgan payt yopish mumkin)</span></label>
  <div class="flex between" style="margin-top:16px"><button type="button" class="btn sec" data-act="inform">Anketada tuzatish</button><button type="button" class="btn" data-act="inok">To‘g‘ri, davom etish</button></div>`
 :`${k.opts?.length&&!busy.ik?`<div class="chips" style="margin-top:10px">${k.opts.map(o=>`<button type="button" class="btn sec sm" data-act="inans" data-v="${esc(o)}">${esc(o)}</button>`).join('')}</div>`:''}
  <form data-form="intake" class="console" style="margin-top:12px"><label class="sr" for="ika">Javobingiz</label><input id="ika" name="a" class="grow" required maxlength="800" autocomplete="off" placeholder="Javobingizni yozing yoki ayting" ${busy.ik?'disabled':''}>
  <button type="button" class="mic${recOn?' rec':''}" data-act="inmic" aria-pressed="${recOn}" aria-label="${recOn?'Yozishni to‘xtatish':'Javobni ovoz bilan aytish'}">${icon('mic')}</button><button class="btn" ${busy.ik?'disabled':''}>Yuborish</button></form>
  <div class="flex between" style="margin-top:12px"><button type="button" class="btn text sm" data-act="back">Orqaga</button>${k.turns.length>=3?`<button type="button" class="btn text sm" data-act="infin" ${busy.ik?'disabled':''}>Yetarli, xulosa qil</button>`:''}</div>`;
 return `<div class="card onb intake"><div class="segs" aria-hidden="true">${[0,1,2,3].map(i=>`<i class="${i<=(p?2:1)?'on':''}"></i>`).join('')}</div><p class="eyebrow" style="margin-top:14px">${p?3:2}-qadam / 4 · AI bilan tanishuv</p>
 <h2 style="margin:4px 0 6px;font-size:1.75rem" tabindex="-1" id="onbh">Keling, tanishamiz</h2>
 <p class="small muted">AI sizga mos kasb, dars va ishni tanlashi uchun bir nechta savol beradi. Nogironlik haqida so‘ralmaydi. <button type="button" class="linkb" data-act="inform">Anketa orqali to‘ldirish</button></p>
 <div class="ichat" aria-live="polite">${chat}</div>${body}</div>`};
const ikCall=async(finish)=>{const k=draft.ik;
 const r=await api('ai/intake',{body:{name:draft.name,areas:AREAS,turns:k.turns,finish:!!finish,lang:lc()}});
 if(r.done){k.prof=r.profile;say('Siz haqingizda: '+r.profile.summary);setTimeout(()=>$('#ikh')?.focus(),50)}
 else{k.q=r.reply;k.opts=r.options;say(r.reply);if(S.prefs.tts)speak(r.reply);setTimeout(()=>$('#ika')?.focus(),50)}};
const ikSend=a=>{a=(a||'').trim();const k=draft.ik;if(!a||!k||busy.ik)return;k.turns.push({q:k.q,a});k.opts=[];run('ik',()=>ikCall()).catch(()=>{})};
ACT.inans=d=>ikSend(d.v);
ACT.infin=()=>run('ik',()=>ikCall(1));
ACT.inmic=()=>voice(x=>ikSend(x));
ACT.inform=()=>{draft.mode='form';step=1;setTimeout(()=>$('#onbh')?.focus(),50)};
ACT.inok=()=>{const p=draft.ik.prof;S.skills=p.skills||[];S.langs=p.langs||[];S.headline=p.headline||'';S.pub=!!$('#ikpub')?.checked;Object.assign(draft,{want:p.want,interests:p.interests,level:p.level,lang:p.lang,format:p.format,acc:p.acc,needs:p.needs,goal:p.goal});
 const a=p.acc;S.prefs={...S.prefs,size:a.includes('Kattaroq matn')?Math.max(18,S.prefs.size):S.prefs.size,contrast:a.includes('Yuqori kontrast')||S.prefs.contrast,motion:a.includes('Kam harakat')||S.prefs.motion,tts:a.includes('Matnni ovozda o‘qish')||S.prefs.tts};apply();save();
 step=6;setTimeout(()=>$('#onbh')?.focus(),50)};
document.addEventListener('submit',e=>{const f=e.target;if(f.dataset.form!=='intake')return;e.preventDefault();e.stopImmediatePropagation();ikSend(f.elements.a.value)},true);

/* ---------- telefon: pastki menyuda 4 ta asosiy bo‘lim + «Yana» ---------- */
let navOpen=false;
ICON.more='M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z';
const PRIM=['home','jobs','portfolio','learn'];
const _shell=shell;
window.shell=function(r,b){
 const extra=!PRIM.includes(r);
 return _shell(r,b).replace(/<a href="#\/(\w+)"/g,(m,x)=>PRIM.includes(x)?m:`<a class="x" href="#/${x}"`)
  .replace('<aside class="side">',`<aside class="side${navOpen?' open':''}">`)
  .replace('</nav>',`<button type="button" class="navmore" data-act="more" aria-expanded="${navOpen}" ${extra&&!navOpen?'aria-current="page"':''}>${icon(navOpen?'close':'more')}<span>${navOpen?'Yopish':'Yana'}</span></button></nav>`)};
ICON.close=ICON.close||'M6 6l12 12M18 6L6 18';
ACT.more=()=>{navOpen=!navOpen};
addEventListener('hashchange',()=>{if(navOpen){navOpen=false;setTimeout(update)}});
// «Yana»: sahifani qayta chizmasdan ochiladi/yopiladi (iPhone’da tegish ostidagi kartochkaga o‘tib ketmasin)
const setNav=o=>{navOpen=o;document.documentElement.classList.toggle('nav-open',o);const sd=document.querySelector('.side'),b=document.querySelector('.navmore');if(sd)sd.classList.toggle('open',o);
 if(b){b.setAttribute('aria-expanded',o);b.innerHTML=icon(o?'close':'more')+`<span>${o?'Yopish':'Yana'}</span>`}
 let bk=document.querySelector('.navback');if(o&&!bk){bk=document.createElement('div');bk.className='navback';bk.setAttribute('aria-hidden','true');document.body.appendChild(bk)}if(!o&&bk)bk.remove()};
document.addEventListener('click',e=>{
 if(e.target.closest('.navmore')){e.preventDefault();e.stopImmediatePropagation();setNav(!navOpen);return}
 if(e.target.closest('.navback')){e.preventDefault();e.stopImmediatePropagation();setNav(false);return}
 if(navOpen&&e.target.closest('.side .nav a'))setNav(false)},true);
addEventListener('hashchange',()=>setNav(false));

/* ---------- AI ustoz ---------- */
window.ask=function(q){
 chat.push({me:1,t:q});
 if(!AI){const r=answer(q);chat.push({t:r.a,src:r.src});say(r.a);return}
 const i=chat.push({t:'O‘ylayapman…',wait:1})-1,l=L();busy.tutor=1;
 api('ai/tutor',{body:{q,lesson:{title:l.title,area:l.area,s:l.s},history:chat.slice(0,i-1).slice(-6),level:S.level,lang:lc()}})
  .then(r=>{const sec=l.s[r.section-1];chat[i]={t:r.a,src:sec?`Manba: ${r.section}-bo‘lim “${sec.t}”`:'AI ustoz · umumiy bilim, tekshirib ko‘ring',fu:r.followup}})
  .catch(e=>{const r=answer(q);chat[i]={t:r.a,src:r.src+' · AI ulanmadi: '+e.message}})
  .finally(()=>{delete busy.tutor;update();say('Ustoz javobi: '+chat[i].t);if(S.prefs.tts)speak(chat[i].t)});
};
const _tutor=tutor;
window.tutor=function(){
 let h=_tutor();
 if(AI)h=h.replace('Javoblar faqat dars matnidan olinadi. Haqiqiy AI hali ulanmagan.','AI ustoz avval shu dars matniga tayanadi va manbani ko‘rsatadi. Muhim qarorlarni mentor bilan tekshiring.');
 const last=chat[chat.length-1];
 if(tab==='ai'&&last?.fu?.length)h=h.replace(/<div class="chips">[\s\S]*?<\/div><form data-form="ask"/,`<div class="chips">${last.fu.map(x=>`<button class="btn sec sm" data-act="ask" data-v="${esc(x)}">${esc(x)}</button>`).join('')}</div><form data-form="ask"`);
 h=h.replace('class="mic" data-act="mic" aria-label="Ovoz bilan so‘rash"',`class="mic${recOn?' rec':''}" data-act="mic" aria-pressed="${recOn}" aria-label="${recOn?'Yozishni to‘xtatish':'Ovoz bilan so‘rash'}"`);
 if(busy.tutor)h=h.replace('<button class="btn">So‘rash</button>','<button class="btn" disabled>Kuting…</button>');
 return h};

/* ovozli kiritish: Groq Whisper (o‘zbek tilini brauzer tanimaydi) */
let rec=null,recT=null;
const voice=async function(cb){
 if(recOn){rec?.stop();return}
 if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)return toast('Brauzeringiz ovoz yozishni qo‘llamaydi. Savolni yozing.',1);
 let st;try{st=await navigator.mediaDevices.getUserMedia({audio:true})}catch(e){return toast('Mikrofonga ruxsat berilmadi',1)}
 const parts=[];rec=new MediaRecorder(st);rec.ondataavailable=e=>e.data.size&&parts.push(e.data);
 rec.onstop=async()=>{st.getTracks().forEach(t=>t.stop());clearTimeout(recT);recOn=false;update();
  const b=new Blob(parts,{type:rec.mimeType||'audio/webm'});if(b.size<1500)return toast('Ovoz juda qisqa',1);
  toast('Ovoz matnga aylantirilmoqda…');
  try{const r=await api('stt?lang='+lc(),{body:b,method:'POST'});if(!r.text)return toast('Ovoz tanilmadi. Qayta urining',1);cb(r.text)}catch(e){fail(e)}};
 rec.start();recOn=true;recT=setTimeout(()=>rec?.state==='recording'&&rec.stop(),20000);update();say('Yozilmoqda. To‘xtatish uchun mikrofon tugmasini yana bosing');
};

window.listen=()=>voice(x=>{ask(x);update()});

/* ---------- AI ish suhbati trenajori ---------- */
NAV.splice(6,0,['interview','Suhbat mashqi','mic']);TITLES.interview='AI suhbat mashqi';
const IV=()=>S.iv||null;
const ring=n=>`<svg class="ring" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52"/><circle class="v" cx="60" cy="60" r="52" stroke-dasharray="${(n/100*326.7).toFixed(1)} 326.7"/></svg>`;
PAGES.interview=function(){
 const v=IV();
 if(!v)return head('AI ish beruvchi rolida savol beradi, har javobingizni tahlil qiladi va oxirida baho beradi.')+`<section class="card ai-card"><h2>${icon('mic')} Suhbatga tayyorlanish</h2>${needAI()}
 <form data-form="ivstart" class="form" style="margin-top:12px"><div class="row2"><div><label for="ivr">Lavozim</label><input id="ivr" name="role" required maxlength="120" list="ivl" value="${esc(S.goal?S.goal.replace(/ kasbini o‘rganish$/,'')+' (boshlang‘ich)':'')}" placeholder="Masalan: Kichik grafik dizayner"><datalist id="ivl">${AREAS.map(a=>`<option value="${esc(a)} (boshlang‘ich)">`).join('')}</datalist></div>
 <div><label for="ivn">Savollar soni</label><select id="ivn" name="total"><option value="3">3 ta (5 daqiqa)</option><option value="5" selected>5 ta (10 daqiqa)</option><option value="7">7 ta (15 daqiqa)</option></select></div></div>
 <p class="small muted">Javobni yozishingiz yoki mikrofon orqali aytishingiz mumkin. Nogironlik haqida savol berilmaydi.</p>
 <div><button class="btn" ${busy.iv?'disabled':''}>${spin('iv','Suhbatni boshlash','AI tayyorlanmoqda…')}</button></div></form></section>${ivHistory()}`;
 const n=v.turns.length,cur=v.q;
 if(v.result){const r=v.result;return head(`${esc(v.role)} · ${v.turns.length} ta savol`,`<button class="btn sm" data-act="ivnew">Yangi suhbat</button>`)+`<div class="stack"><section class="card ivres"><div class="ivscore">${ring(r.score)}<div><b>${+r.score}</b><span>/100</span></div></div><div><h2>${esc(r.verdict)}</h2><p class="small muted">Umumiy natija</p></div></section>
 <div class="grid ivm">${Object.entries(r.scores).map(([k,x])=>`<section class="card"><p class="muted small">${esc(k)}</p><p class="big">${+x}</p><div class="bar"><i style="width:${+x}%"></i></div></section>`).join('')}</div>
 <div class="grid"><section class="card"><h3 style="color:var(--green)">Kuchli tomonlar</h3>${list(r.good)}</section><section class="card"><h3 style="color:var(--warn)">Nimani yaxshilash kerak</h3>${list(r.improve)}</section></div>
 ${r.next?`<p class="hintbox">Keyingi qadam: ${esc(r.next)}</p>`:''}
 <section class="card"><h3>Suhbat yozuvi</h3><ol class="ivlog">${v.turns.map(x=>`<li><p><b>${esc(x.q)}</b></p><p class="small">${esc(x.a)}</p>${x.fb?`<p class="small muted">AI: ${esc(x.fb)}</p>`:''}</li>`).join('')}</ol></section></div>`}
 const last=v.turns[n-1];
 return head(`${esc(v.role)} · savol ${n+1} / ${v.total}`,`<button class="btn text sm" data-act="ivstop">Tugatish</button>`)+`<div class="stack">
 <div class="segs" aria-hidden="true">${Array.from({length:v.total},(x,i)=>`<i class="${i<n?'on':''}"></i>`).join('')}</div>
 ${last?.fb?`<section class="card ivfb"><p class="eyebrow">Oldingi javobingiz haqida</p><p>${esc(last.fb)}</p>${last.tip?`<p class="small muted">Maslahat: ${esc(last.tip)}</p>`:''}</section>`:''}
 <section class="card ai-card ivq"><p class="eyebrow">${icon('spark')} AI ish beruvchi</p><h2 id="ivqh" tabindex="-1">${esc(cur)}</h2><button class="btn sec sm" data-act="ivspeak">${icon('volume')}Savolni tinglash</button>
 <form data-form="ivans" class="form" style="margin-top:14px"><div><label for="iva">Javobingiz</label><textarea id="iva" name="a" rows="5" maxlength="1500" required placeholder="Fikringizni misol bilan ayting: vaziyat, vazifa, nima qildingiz, natija">${esc(v.draft)}</textarea></div>
 <div class="flex"><button type="button" class="mic${recOn?' rec':''}" data-act="ivmic" aria-pressed="${recOn}" aria-label="${recOn?'Yozishni to‘xtatish':'Javobni ovoz bilan aytish'}">${icon('mic')}</button><button class="btn" ${busy.iv?'disabled':''}>${spin('iv',n+1>=v.total?'Javob berish va natijani olish':'Javob berish','AI tahlil qilmoqda…')}</button></div></form></section></div>`};
const ivHistory=()=>{const h=S.ivh||[];return h.length?`<section class="card" style="margin-top:16px"><h2>Oldingi suhbatlar</h2><ul class="list" style="margin-top:10px">${h.slice(-5).reverse().map(x=>`<li class="flex between"><span>${esc(x.role)} <span class="small muted">· ${esc(x.date)}</span></span><span class="tag ${x.score>=70?'ok':''}">${+x.score}/100</span></li>`).join('')}</ul></section>`:''};
const ivCall=async()=>{const v=S.iv;const r=await api('ai/interview',{body:{role:v.role,total:v.total,about:[S.level,S.interests.join(', '),S.needs].filter(Boolean).join('; '),turns:v.turns.map(x=>({q:x.q,a:x.a})),lang:lc()}});
 if(r.final){v.result=r;v.q='';(S.ivh||(S.ivh=[])).push({role:v.role,score:r.score,date:today()});notify(`Suhbat mashqi: ${r.score}/100`);CLOUD.track('interview');say(`Suhbat tugadi. Natija ${r.score} ball. ${r.verdict}`)}
 else{const last=v.turns[v.turns.length-1];if(last){last.fb=r.feedback;last.tip=r.tip}v.q=r.question;say((r.feedback?'Fikr: '+r.feedback+'. ':'')+'Savol: '+r.question);if(S.prefs.tts)speak(r.question);setTimeout(()=>$('#ivqh')?.focus(),50)}};
ACT.ivnew=()=>{S.iv=null};
ACT.ivstop=()=>{if(confirm('Suhbat tugatilsinmi? Javob berilgan savollar bo‘yicha natija chiqariladi.')){const v=S.iv;if(!v.turns.length){S.iv=null;return}v.total=v.turns.length;run('iv',ivCall)}};
ACT.ivspeak=()=>S.iv?.q&&speak(S.iv.q);
ACT.ivmic=()=>voice(x=>{const ta=$('#iva');S.iv.draft=((ta?.value||'')+' '+x).trim();update()});
document.addEventListener('input',e=>{if(e.target.id==='iva'&&S.iv){S.iv.draft=e.target.value}});

/* dars bo‘limini soddalashtirish */
const _learn=learn;
window.learn=PAGES.learn=function(){
 let h=_learn();
 const lv=(window.LVIDEOS||{})[S.cur],own=(S.videos||{})[S.cur];
 // video ostidagi ortiqcha qismlar: havola qo‘yish formasi va uzun izoh olib tashlandi, faqat muallif qoldi
 h=h.replace(/<form data-form="video"[\s\S]*?<\/form>/,'').replace(/<p class="small muted">(<a href="https:\/\/www\.youtube\.com[^"]*"[^>]*>)YouTube’da ochish<\/a> · Video tahlil qilinmaydi\. Yordamchi va test quyidagi dars matniga tayanadi\.<\/p>/,(m,a)=>lv?`<p class="small muted vcred">Video: ${esc(lv.author)} · ${a}YouTube’da ko‘rish</a></p>`:'').replace(/<p class="small muted">Video tahlil qilinmaydi\. Yordamchi va test quyidagi dars matniga tayanadi\.<\/p>/,'');const key=S.cur+':'+open,sim=(S.simp||{})[key];
 h=h.replace(`${icon('volume')}Tinglash</button></div>`,`${icon('volume')}Tinglash</button><button class="btn sec sm" data-act="simp" data-v="${open}" ${busy.simp?'disabled':''}>${spin('simp','Soddaroq tushuntir','…')}</button></div>${sim?`<div class="simp" role="region" aria-label="Soddalashtirilgan matn"><p class="eyebrow">Sodda tilda · AI</p><p>${esc(sim.text).replace(/\n/g,'<br>')}</p>${sim.words?.length?`<dl>${sim.words.map(w=>`<dt>${esc(w.w)}</dt><dd>${esc(w.m)}</dd>`).join('')}</dl>`:''}<button class="btn sec sm" data-act="speaktext" data-v="${esc(key)}">${icon('volume')}Tinglash</button></div>`:''}`);
 return h};
/* ---------- yo‘nalish bo‘yicha dars: har kim o‘z yo‘nalishini tanlaydi, shunga mos video chiqadi ---------- */
const myDir=()=>S.dir||(S.interests||[]).find(a=>AREAS.includes(a))||'';
const dirLesson=a=>LESSONS.find(l=>l.area===a);
const DEMO=`<p class="demo-note" role="note"><span class="tag warnt">Demo video</span><span>Bu namunaviy video YouTube’dan olingan. Asosiy darsni AI ustoz o‘tadi.</span></p>`;
const dirBar=dir=>`<div class="dirbar"><label for="dsel">Yo‘nalishingiz</label><select id="dsel" data-dir>${['',...AREAS].map(a=>`<option value="${esc(a)}" ${a===dir?'selected':''}>${a?esc(a):'Yo‘nalishni tanlang'}</option>`).join('')}</select></div>`;
const _learnD=window.learn;
window.learn=PAGES.learn=function(){
 const dir=myDir(),les=dirLesson(dir);
 if(les&&S.cur!==les.id)pickLesson(les.id);
 if(dir&&!les){const v=(window.LVIDEOS?._areas||{})[dir],seen=(S.dirSeen||{})[dir];
  return dirBar(dir)+`<div class="lhead"><p class="area">${esc(dir)} · Boshlang‘ich</p><h2 class="ltitle">${esc(dir)}: birinchi video dars</h2></div>
  <div class="player">${v?`<iframe src="https://www.youtube-nocookie.com/embed/${v.id}" title="${esc(dir)} bo‘yicha demo video" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>`:`<div><p>Video yuklanmoqda…</p></div>`}</div>
  ${DEMO}${v?`<p class="small muted vcred">Video: ${esc(v.author)} · <a href="https://www.youtube.com/watch?v=${v.id}" target="_blank" rel="noopener">YouTube’da ko‘rish</a></p>`:''}
  <section class="card dircard"><p>Bu yo‘nalish bo‘yicha to‘liq darslarni AI ustoz o‘tadi. Videoni ko‘ring, tushunmagan joyingizni AI yordamchidan so‘rang.</p>
  <div class="flex"><button class="btn" data-act="dirseen" ${seen?'disabled':''}>${seen?'✓ Ko‘rildi':'Videoni ko‘rib bo‘ldim'}</button></div></section>`}
 let h=_learnD();
 // dars videosi ham demo — ostida ogohlantirish
 h=h.replace(/(<div class="player">[\s\S]*?<\/div>)/,'$1'+DEMO);
 return dirBar(dir)+(dir?'':`<p class="dirhint">Yo‘nalishingizni tanlang — shu yo‘nalish bo‘yicha dars va video chiqadi. Hozircha namuna sifatida «${esc(L().title)}» darsi ko‘rsatilmoqda.</p>`)+h};
document.addEventListener('change',e=>{if(!e.target.matches('[data-dir]'))return;S.dir=e.target.value;const l=dirLesson(S.dir);if(l)pickLesson(l.id);save();CLOUD.push();update();setTimeout(()=>$('#dsel')?.focus(),30)});
// darsi yo‘q yo‘nalishda: tepadagi dars tugmalari va o‘ngdagi dars yordamchisi o‘rniga sodda yo‘l-yo‘riq
const dirVid=()=>{const d=myDir();return !!d&&!dirLesson(d)};
const _cbar=consoleBar;consoleBar=function(r){return r==='learn'&&dirVid()?'':_cbar(r)};
const _tutorD=tutor;tutor=function(){if(!dirVid())return _tutorD();const d=esc(myDir());
 return `<section class="card dircard"><h3>Savolingiz bormi?</h3><p class="small">${d} bo‘yicha tushunmagan joyingizni AI yordamchidan so‘rang.</p><div class="flex"><button class="btn sm" data-act="openhelp">${icon('spark')}AI yordamchini ochish</button></div></section>`};
ACT.openhelp=()=>hOpen(true);
ACT.dirseen=()=>{const d=myDir();(S.dirSeen||(S.dirSeen={}))[d]=1;window.CLOUD?.track('lesson');notify(`${d}: birinchi video dars ko‘rildi`);toast('Ajoyib! Keyingi darslar mentorlardan keladi')};
ACT.simp=d=>run('simp',async()=>{const l=L(),p=l.s[+d.v];const r=await api('ai/simplify',{body:{text:p.t+'. '+p.x,mode:'easy',lang:lc()}});(S.simp||(S.simp={}))[S.cur+':'+d.v]=r;say(r.text)});
ACT.speaktext=d=>{const x=(S.simp||{})[d.v]||S.a11y;if(x)speak(x.text)};

/* ---------- AI kasb navigatori ---------- */
const _careers=careers;
PAGES.careers=function(){
 const c=S.career;
 return `<section class="card ai-card"><div class="flex between"><h2>${icon('spark')} AI kasb navigatori</h2><span class="tag acc">AI</span></div>
 <p class="muted small" style="margin:6px 0 12px">Qiziqishlaringiz, darajangiz va qulaylik ehtiyojlaringizga qarab 3 ta yo‘nalish va 4 haftalik reja tuzadi.</p>${needAI()}
 <form data-form="career" class="form"><div><label for="ab">O‘zingiz haqingizda (ixtiyoriy)</label><textarea id="ab" name="about" rows="2" maxlength="400" placeholder="Masalan: rasm chizishni yaxshi ko‘raman, kompyuterda kuniga 4 soat ishlay olaman">${esc(S.about)}</textarea></div>
 <div><button class="btn" ${busy.career?'disabled':''}>${spin('career',c?'Qayta tavsiya olish':'Menga mos kasbni top','AI tahlil qilmoqda…')}</button></div></form>
 ${c?`<div class="grid" style="margin-top:16px">${c.top.map(x=>`<article class="card"><div class="flex between"><h3>${esc(x.area)}</h3><span class="tag ok">${+x.fit||0}% mos</span></div><p class="small" style="margin:8px 0">${esc(x.why)}</p>${x.access?`<p class="small muted"><b>Qulaylik:</b> ${esc(x.access)}</p>`:''}${x.income?`<p class="small muted"><b>Boshlang‘ich daromad:</b> ${esc(x.income)} (taxminiy)</p>`:''}${x.plan?.length?`<details><summary class="small">4 haftalik reja</summary>${list(x.plan)}</details>`:''}<button class="btn sec sm" style="margin-top:10px" data-act="goal" data-v="${esc(x.area)}">Maqsad qilish</button></article>`).join('')}</div>${c.tip?`<p class="hintbox">${esc(c.tip)}</p>`:''}`:''}</section>`+_careers()};

/* ---------- AI ish simulyatori ---------- */
const _tasks=tasks;
const simArea=()=>S.simArea||S.interests[0]||AREAS[0];
PAGES.tasks=function(){
 const sims=S.sims||(S.sims=[]),cur=sims.find(x=>!x.review),done=sims.filter(x=>x.review);
 return `<section class="card ai-card"><div class="flex between"><h2>${icon('spark')} AI ish simulyatori</h2><span class="tag acc">AI</span></div>
 <p class="muted small" style="margin:6px 0 12px">AI haqiqiy buyurtmachi kabi topshiriq beradi, ishingizni mezonlar bo‘yicha baholaydi va nimani tuzatishni aytadi.</p>${needAI()}
 ${cur?`<article class="brief"><p class="eyebrow">${esc(cur.area)} · ${esc(cur.brief.client)}</p><h3>${esc(cur.brief.title)}</h3><p>${esc(cur.brief.brief)}</p>
  <p class="small"><b>Topshiriladi:</b> ${esc(cur.brief.deliver)}<br><b>Muddat:</b> ${esc(cur.brief.deadline)} · <b>Taxminiy narx:</b> ${esc(cur.brief.pay)}</p>
  <p class="small"><b>Baholash mezonlari:</b></p>${list(cur.brief.criteria)}
  <form data-form="simsub" class="form" style="margin-top:12px"><div><label for="stx">Ishingiz: matn yoki nima qilganingiz tavsifi</label><textarea id="stx" name="text" rows="5" maxlength="4000" required>${esc(cur.text)}</textarea></div>
  <div><label for="sur">Ish havolasi (ixtiyoriy: Google Drive, Behance, GitHub…)</label><input id="sur" name="url" type="url" pattern="https?://.+" value="${esc(cur.url)}"></div>
  <div class="flex"><button class="btn" ${busy.review?'disabled':''}>${spin('review','Topshirish va baholatish','AI baholamoqda…')}</button><button type="button" class="btn text sm" data-act="simdrop">Boshqa topshiriq</button></div></form></article>`
 :`<form data-form="simnew" class="flex" style="flex-wrap:wrap"><label for="sar" class="sr">Soha</label><select id="sar" name="area" style="width:auto">${AREAS.map(a=>`<option ${a===simArea()?'selected':''}>${esc(a)}</option>`).join('')}</select><button class="btn" ${busy.brief?'disabled':''}>${spin('brief','Buyurtma olish','AI buyurtma tayyorlamoqda…')}</button></form>`}
 ${done.length?`<h3 style="margin-top:18px">Baholangan ishlar</h3><ul class="list" style="margin-top:8px">${done.slice().reverse().map(x=>`<li><div class="flex between"><div><b>${esc(x.brief.title)}</b><p class="small muted">${esc(x.area)} · ${esc(x.date)}</p></div><span class="tag ${x.review.score>=70?'ok':''}">${+x.review.score||0}/100</span></div>
  <p class="small" style="margin-top:6px"><b>${esc(x.review.verdict)}</b></p>${x.review.good.length?`<p class="small" style="color:var(--green)">Yaxshi:</p>${list(x.review.good)}`:''}${x.review.fix.length?`<p class="small" style="color:var(--warn)">Tuzatish:</p>${list(x.review.fix)}`:''}${x.review.next?`<p class="small muted">Keyingi qadam: ${esc(x.review.next)}</p>`:''}
  ${S.projects.some(p=>p.sim===x.id)?'<span class="small muted">Portfolioda</span>':`<button class="btn sm" data-act="simport" data-v="${esc(x.id)}" style="margin-top:8px">Portfolioga qo‘shish</button>`}</li>`).join('')}</ul>`:''}</section>`+_tasks()};
ACT.simdrop=()=>{S.sims=(S.sims||[]).filter(x=>x.review)};
ACT.simport=d=>{const x=S.sims.find(s=>s.id===d.v);if(!x)return;S.projects.push({id:'p'+Date.now(),sim:x.id,title:x.brief.title,desc:`${x.area} · AI simulyator topshirig‘i`,url:safeUrl(x.url),date:today(),vis:'Yopiq',ai:{score:x.review.score}});CLOUD.track('project');notify('Portfolioga qo‘shildi: '+x.brief.title);toast('Portfolioga qo‘shildi')};

/* ---------- ishlar va AI moslash ---------- */
const isReal=id=>REAL.some(j=>j.id===id);

const allJobs=()=>{const d=typeof myDir==='function'?myDir():'';return d&&!filter.all&&ROLE()==='learner'?REAL.filter(j=>j.skill===d):REAL};
const appOf=j=>j.sample?S.apps.find(a=>a.job===j.id):APPS.mine.find(a=>a.job===j.id);
window.jobList=function(){
 const m=S.match||{};
 const all=allJobs().filter(j=>(!filter.type||j.type===filter.type)&&(j.title+' '+j.skill+' '+j.co).toLowerCase().includes(filter.q.toLowerCase()));
 all.sort((a,b)=>((m[b.id]?.score??-1)-(m[a.id]?.score??-1))||(S.interests.includes(b.skill)-S.interests.includes(a.skill))||(!!a.sample-!!b.sample));
 return all.length?all.map(j=>{const a=appOf(j),x=m[j.id];return `<article class="card"><div class="flex between"><span class="tag">${esc(j.type)}</span><b>${esc(j.pay)}</b></div>
 <h3 style="margin-top:12px">${esc(j.title)}</h3><p class="small muted">${esc(j.co)} · ${esc(j.fmt)} · ${esc(j.skill)}${j.sample?' · <i>namuna</i>':''}</p>
 ${j.emp?.co?`<div class="jemp">${icon('work')}<div><b>${esc(j.emp.co)}</b>${j.emp.ok?' <span class="tag ok">Tasdiqlangan ish beruvchi</span>':''}${j.emp.about?`<p class="small muted">${esc(j.emp.about)}</p>`:''}</div></div>`:''}
 ${j.desc?`<p class="small">${esc(j.desc)}</p>`:''}<p class="small"><b>Qulayliklar:</b> ${esc(j.acc)}</p>${j.safe?`<p class="small" style="color:var(--green)">${icon('shield')} Xavfsiz to‘lov: pul oldindan band qilinadi</p>`:''}
 ${x?`<div class="match"><span class="tag ${x.score>=70?'ok':''}">AI moslik: ${+x.score}%</span><p class="small">${esc(x.why)}</p>${x.gap?`<p class="small muted">O‘rganish kerak: ${esc(x.gap)}</p>`:''}</div>`:S.interests.includes(j.skill)?`<p class="small" style="color:var(--green)">Sizga mos: “${esc(j.skill)}” qiziqishingizda bor.</p>`:''}
 <div style="margin-top:12px">${a?`<span class="tag ok">Ariza: ${esc(a.status)}</span>`:`<button class="btn sm" data-act="apply" data-v="${esc(j.id)}">${j.sample?'Ariza (namuna)':'Ariza yuborish'}</button>`}</div></article>`}).join(''):'<p class="empty">Hech narsa topilmadi.</p>'};
const dealBox=(a,side)=>{
 if(!a.deal&&side==='me')return '';
 const st=a.deal?.stage,amt=a.deal?.amount?money(a.deal.amount):'';
 let btn='';
 if(side==='emp'){
  if(!st)btn=`<form data-form="deal" data-id="${a.id}" class="flex" style="flex-wrap:wrap"><label class="sr" for="da${a.id}">Kelishilgan summa</label><input id="da${a.id}" name="amount" type="number" min="1" required placeholder="Summa, so‘m" style="width:150px"><button class="btn sm">Kelishildi</button></form>`;
  else if(st==='Kelishildi')btn=`<button class="btn sm" data-act="deal" data-v="${a.id}" data-s="To‘lov band qilindi">To‘lovni band qilish</button>`;
  else if(st==='Ish topshirildi')btn=`<button class="btn sm" data-act="deal" data-v="${a.id}" data-s="Qabul qilindi va to‘landi">Qabul qilish va to‘lash</button>`;
 }else if(st==='To‘lov band qilindi')btn=`<button class="btn sm" data-act="deal" data-v="${a.id}" data-s="Ish topshirildi">Ishni topshirdim</button>`;
 if(st&&!['Qabul qilindi va to‘landi','Nizo ochildi'].includes(st))btn+=`<button class="btn text sm" data-act="deal" data-v="${a.id}" data-s="Nizo ochildi">Nizo ochish</button>`;
 const steps=['Kelishildi','To‘lov band qilindi','Ish topshirildi','Qabul qilindi va to‘landi'],k=steps.indexOf(st);
 return `<div class="deal"><p class="small"><b>${icon('shield')} Xavfsiz bitim</b>${amt?' · '+esc(amt):''}</p>${a.deal?.amount?`<p class="small muted">INCLUSA xizmat haqi 10% — ${esc(money(a.deal.amount*.1))}, faqat bitim muvaffaqiyatli yakunlansa olinadi. Beta: to‘lov tizimi hali ulanmagan, pul o‘tkazilmaydi.</p>`:''}<ol class="dsteps">${steps.map((x,i)=>`<li class="${i<=k?'on':''}">${esc(x)}</li>`).join('')}</ol>${st==='Nizo ochildi'?'<p class="small" style="color:var(--warn)">Nizo ochildi: pul hech kimga o‘tkazilmaydi, INCLUSA moderatori ko‘rib chiqadi (namuna jarayon).</p>':''}<div class="flex">${btn}</div></div>`};
PAGES.jobs=function(){
 const local=S.apps.map(a=>({...a,jobTitle:jobById(a.job)?.title||'',sample:true})),mine=[...APPS.mine,...local];
 const dj=typeof myDir==='function'?myDir():'';
 return head(`Ish beruvchilarning e’lonlari: ${allJobs().length}`,`<button class="btn sm" data-act="match" ${busy.match?'disabled':''}>${icon('spark')}${spin('match','AI bilan moslash','AI solishtirmoqda…')}</button>`)+`<div class="stack">
 ${mine.length?`<section class="card"><h2 style="margin-bottom:16px">Arizalarim</h2><ul class="list">${mine.map(a=>`<li><div class="flex between"><div><b>${esc(a.jobTitle)}</b><p class="small muted">${esc(a.date)}${a.projects?.length?' · biriktirildi: '+a.projects.map(p=>esc(p.title||p)).join(', '):''}${a.sample?' · namuna':''}</p></div><div class="flex"><span class="tag">${esc(a.status)}</span>${['Qaytarib olindi','Rad etildi','Qabul qilindi'].includes(a.status)?'':`<button class="btn text sm" data-act="withdraw" data-v="${esc(a.job)}">Qaytarib olish</button>`}</div></div>${a.sample?'':dealBox(a,'me')}</li>`).join('')}</ul></section>`:''}
 ${S.projects.length?`<fieldset><legend>Arizaga biriktiriladigan loyihalar</legend>${choices('attach',S.projects.map(p=>p.title),true)}</fieldset>`:''}
 ${dj&&ROLE()==='learner'?`<label class="jdirt"><input type="checkbox" data-jdir ${filter.all?'':'checked'}><span>Faqat mening yo‘nalishim — <b>${esc(dj)}</b> (${REAL.filter(j=>j.skill===dj).length} ta e’lon, jami ${REAL.length} ta)</span></label>${!filter.all&&REAL.length&&!REAL.some(j=>j.skill===dj)?`<p class="hintbox">«${esc(dj)}» bo‘yicha hozircha e’lon yo‘q. Belgini olib tashlasangiz, boshqa yo‘nalishlardagi ${REAL.length} ta e’lon ko‘rinadi.</p>`:''}`:''}
 <div class="grid" id="jobs" aria-live="polite">${jobList()}</div></div>`};
document.addEventListener('change',e=>{if(e.target.matches('[data-jdir]')){filter.all=!e.target.checked;update()}});
ACT.match=()=>{if(!AI)return toast('AI ulanmagan',1);run('match',async()=>{
 const jobs=allJobs().map(j=>({id:j.id,title:j.title,skill:j.skill,type:j.type,fmt:j.fmt,acc:j.acc}));
 const r=await api('ai/match',{body:{jobs,interests:S.interests,level:S.level,goal:S.goal,needs:S.needs,lessons:S.history.map(h=>LESSONS.find(l=>l.id===h.id)?.title),projects:S.projects.map(p=>({title:p.title,desc:p.desc,ai:p.ai?.score})),lang:lc()}});
 S.match={};r.items.forEach(x=>S.match[x.id]=x);say('AI moslash tayyor. Eng mos e’lon tepada');toast('Ishlar moslik bo‘yicha saralandi')})};
const _apply=ACT.apply,_withdraw=ACT.withdraw;
ACT.apply=d=>{
 if(!isReal(d.v))return _apply(d);
 if(!ME){toast('Ariza yuborish uchun hisobingizga kiring',1);location.hash='#/login';return}
 const t=[...document.querySelectorAll('[name=attach]:checked')].map(x=>x.value),projects=S.projects.filter(p=>t.includes(p.title)).map(p=>({title:p.title,url:safeUrl(p.url),desc:p.desc+(p.ai?` · AI bahosi ${p.ai.score}/100`:'')}));
 const j=REAL.find(x=>x.id===d.v),cv=cvData();
 consentAsk(j,cv,()=>run('apply',async()=>{const r=await api('apply',{body:{job:d.v,projects,consent:true,cv}});APPS.mine.unshift(r.app);notify('Ariza yuborildi: '+r.app.jobTitle);toast('Ariza va CV yuborildi')}))};
ACT.withdraw=d=>{
 const a=APPS.mine.find(x=>x.job===d.v);if(!a)return _withdraw(d);
 if(!confirm('Ariza qaytarib olinsinmi?'))return;
 run('wd',async()=>{const r=await api('apps/'+a.id,{method:'PATCH',body:{status:'Qaytarib olindi'}});Object.assign(a,r.app)})};
ACT.deal=d=>run('deal',async()=>{const r=await api('apps/'+d.v,{method:'PATCH',body:{deal:d.s}});upd(r.app);toast('Bitim: '+d.s)});
const upd=a=>['mine','incoming'].forEach(k=>{const i=APPS[k].findIndex(x=>x.id===a.id);if(i>=0)APPS[k][i]=a});

/* ---------- ish beruvchi ---------- */
const ACC=['Masofaviy ish','Moslashuvchan jadval','Yozma muloqot','Ekran o‘quvchiga mos vositalar','Subtitrli uchrashuvlar','Imo-ishora tarjimoni','Pandus va lift','Moslashtirilgan ish joyi'];
window.employer=function(){
 if(!ME)return `<div class="card onb"><h2>Ish beruvchi rejimi</h2><p class="muted" style="margin:8px 0 16px">E’lon joylash va arizalarni ko‘rish uchun hisobingizga kiring. E’lonlaringizni barcha nomzodlar ko‘radi.</p><div class="flex"><a class="btn" href="#/login">Kirish</a><a class="btn sec" href="#/start">Hisob ochish</a></div></div>`;
 return `<div class="stack"><p class="muted">E’lonlaringizni platformadagi barcha mutaxassislar ko‘radi. Qulayliklarni aniq yozing: ishonch shundan boshlanadi.</p>${PRICING}
 <section class="card"><h2 style="margin-bottom:16px">Yangi e’lon</h2><form data-form="job" class="form"><div class="row2"><div><label for="co">Kompaniya</label><input id="co" name="co" required maxlength="80"></div><div><label for="jti">Lavozim yoki buyurtma</label><input id="jti" name="title" required maxlength="120"></div></div>
 <div class="row2"><div><label for="jty">Turi</label><select id="jty" name="type"><option>Frilans</option><option>Doimiy ish</option></select></div><div><label for="jsk">Ko‘nikma</label><select id="jsk" name="skill">${AREAS.map(a=>`<option>${esc(a)}</option>`).join('')}</select></div></div>
 <div class="row2"><div><label for="jpay">To‘lov</label><input id="jpay" name="pay" required maxlength="60" placeholder="3–5 mln so‘m"></div><div><label for="jfm">Format</label><input id="jfm" name="fmt" maxlength="60" placeholder="Masofaviy"></div></div>
 <div><label for="jds">Tavsif</label><textarea id="jds" name="desc" rows="3" maxlength="1200"></textarea></div>
 <fieldset><legend>Qanday qulayliklar bor?</legend>${choices('accs',ACC,true)}</fieldset>
 <label class="choice"><input type="checkbox" name="safe" value="1" checked><span>${icon('shield')} Xavfsiz to‘lov: pulni oldindan band qilaman, ish qabul qilingach o‘tkaziladi</span></label>
 <div><button class="btn">${spin('job','E’lon joylash','Joylanmoqda…')}</button></div></form></section>
 <section class="card"><h2 style="margin-bottom:16px">Mening e’lonlarim</h2>${APPS.jobs.length?`<ul class="list">${APPS.jobs.map(j=>`<li class="flex between"><span>${esc(j.title)} · <span class="muted">${esc(j.co)}</span></span><button class="btn text sm" data-act="deljob" data-v="${esc(j.id)}">O‘chirish</button></li>`).join('')}</ul>`:'<p class="empty">Hali e’lon yo‘q.</p>'}</section>
 <section class="card"><h2 style="margin-bottom:16px">Kelgan arizalar</h2>${APPS.incoming.length?`<ul class="list">${APPS.incoming.map(a=>`<li><div class="flex between"><div><b>${esc(a.user)}</b><p class="small muted">${esc(a.jobTitle)} · ${esc(a.date)}</p>${candBox(a)}${a.projects.length?`<ul class="points">${a.projects.map(p=>`<li>${safeUrl(p.url)?`<a href="${esc(safeUrl(p.url))}" target="_blank" rel="noopener">${esc(p.title)}</a>`:esc(p.title)}${p.desc?` — <span class="muted">${esc(p.desc)}</span>`:''}</li>`).join('')}</ul>`:''}</div>
 ${a.status==='Qaytarib olindi'?'<span class="tag">Qaytarib olindi</span>':`<select aria-label="${esc(a.user)} arizasi holati" data-st="${a.id}" style="width:auto">${STATUSES.slice(0,-1).map(s=>`<option ${a.status===s?'selected':''}>${s}</option>`).join('')}</select>`}</div>${a.status==='Qaytarib olindi'?'':dealBox(a,'emp')}</li>`).join('')}</ul>`:'<p class="empty">E’loningizga ariza kelsa, shu yerda ko‘rinadi.</p>'}</section></div>`};
// Ish beruvchi: ariza → admin tasdiqlaydi → keyin e’lon joylaydi
let ADM=null;
const loadAdm=()=>api('admin/employers').then(r=>{ADM=r.items;if(['employer','admin','adminroles'].includes(route()))update()}).catch(()=>{ADM=[]});
const admCt=x=>{const t=x.contact||[x.phone&&'+'+x.phone,x.tg&&'@'+x.tg].filter(Boolean).join(', ');
 return `<p class="adm-ct small">${icon('phone')}<span>${t?linkCt(t):'Aloqa yozilmagan'} · hisob: <a href="mailto:${esc(x.email)}">${esc(x.email)}</a></span></p>${x.status==='pending'?'<p class="small muted">Bog‘lanib, hujjatlarni oling — keyin tasdiqlang.</p>':''}`};
const admCard=()=>{if(!ME?.admin)return '';if(!ADM){loadAdm();return ''}
 const ST={pending:'Kutilmoqda',ok:'Tasdiqlangan',no:'Rad etilgan'};
 return `<section class="card" style="border-color:var(--warn)"><div class="flex between"><h2>Ish beruvchi va mentor arizalari</h2><span class="tag">${ADM.filter(x=>x.status==='pending').length} ta yangi</span></div>
 ${ADM.length?`<ul class="list" style="margin-top:12px">${ADM.map(x=>`<li><div class="flex between"><div><span class="tag acc">${x.kind==='mentor'?'Mentor':'Ish beruvchi'}</span> <b>${esc(x.co)}</b> <span class="muted small">· ${esc(x.name)}</span><p class="small">${esc(x.about)}</p>${admCt(x)}</div>
 <div class="flex"><span class="tag${x.status==='ok'?' ok':''}">${ST[x.status]||x.status}</span>${x.status!=='ok'?`<button class="btn sm" data-act="admok" data-v="${x.id}">Tasdiqlash</button>`:''}${x.status!=='no'?`<button class="btn text sm" data-act="admno" data-v="${x.id}">Rad etish</button>`:''}</div></div></li>`).join('')}</ul>`:'<p class="empty">Hali ariza yo‘q.</p>'}</section>`};
ACT.admok=d=>run('adm',async()=>{ADM=(await api('admin/employers',{body:{id:+d.v,ok:true}})).items;AUS=null;toast('Tasdiqlandi')});
ACT.admno=d=>run('adm',async()=>{ADM=(await api('admin/employers',{body:{id:+d.v,ok:false}})).items;AUS=null;toast('Rad etildi')});
// Admin panel: alohida sahifa, menyuda faqat adminga ko‘rinadi
ICON.clock='M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0';
ICON.phone='M22 16.9v3a2 2 0 0 1-2.2 2 19.8 19.8 0 0 1-8.6-3.1 19.5 19.5 0 0 1-6-6A19.8 19.8 0 0 1 2.1 4.2 2 2 0 0 1 4.1 2h3a2 2 0 0 1 2 1.7c.1.9.4 1.8.7 2.7a2 2 0 0 1-.5 2.1L8 9.8a16 16 0 0 0 6 6l1.3-1.3a2 2 0 0 1 2.1-.4c.9.3 1.8.6 2.7.7a2 2 0 0 1 1.7 2z';
ICON.admin='M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6zM9 12l2 2 4-4';
TITLES.admin='Admin panel';
let AUS=null;
const loadAus=()=>api('admin/users').then(r=>{AUS=r.users;if(route()==='admin')update()}).catch(()=>{AUS=[]});
const dt=x=>x?new Date(x*1000).toLocaleDateString('ru-RU'):'—';
PAGES.admin=function(){
 if(!ME?.admin)return '<div class="card onb"><h2>Faqat admin uchun</h2><p class="muted">Bu sahifani faqat INCLUSA admini ko‘ra oladi.</p></div>';
 if(!AUS)loadAus();
 const u=AUS||[],pend=(ADM||[]).filter(x=>x.status==='pending').length;
 const st=[['Foydalanuvchilar',u.length],['Tasdiqlangan ish beruvchilar',u.filter(x=>x.emp==='ok').length],['Kutilayotgan arizalar',pend],['E’lonlar',u.reduce((a,x)=>a+x.jobs,0)],['Arizalar',u.reduce((a,x)=>a+x.apps,0)]];
 const EMP={ok:'Ish beruvchi ✓',pending:'Ariza kutilmoqda',no:'Rad etilgan'};
 return `<div class="stack"><div class="grid impact">${st.map(v=>`<section class="card"><p class="muted small">${v[0]}</p><p class="big">${v[1]}</p></section>`).join('')}</div>
 ${admCard()}
 <section class="card"><div class="flex between"><h2>Foydalanuvchilar</h2><button class="btn sec sm" data-act="admref">Yangilash</button></div>
 ${AUS?`<ul class="list" style="margin-top:12px">${u.map(x=>`<li class="flex between"><div><b>${esc(x.name)}</b>${x.admin?' <span class="tag acc">Admin</span>':''}<p class="small muted">#${x.id} · ro‘yxat: ${dt(x.created)} · oxirgi kirish: ${dt(x.seen)}${x.jobs?` · ${x.jobs} e’lon`:''}${x.apps?` · ${x.apps} ariza`:''}</p></div>${x.emp?`<span class="tag${x.emp==='ok'?' ok':''}">${EMP[x.emp]||x.emp}</span>`:''}</li>`).join('')}</ul>`:'<p class="muted">Yuklanmoqda…</p>'}</section></div>`};
ACT.admref=()=>{AUS=null;ADM=null;update()};
addEventListener('hashchange',()=>{if(route()==='admin'){AUS=null;ADM=null}});
const _shAdm=window.shell;
window.shell=function(...a){const h=_shAdm.apply(this,a);return h;
 const cur=route()==='admin'?' aria-current="page"':'';
 return h.replace(/(<a (?:class="x" )?href="#\/profile"[^>]*>[\s\S]*?<\/a>)/,`$1<a href="#/admin" class="x"${cur}>${icon('admin')}<span>Admin panel</span></a>`)};
const _emp2=window.employer;
window.employer=function(){
 if(!ME)return _emp2();
 if(ME.emp==='ok'||ME.admin)return (ME.admin?`<p class="small" style="margin-bottom:12px">Ish beruvchi arizalarini <a href="#/admin">Admin panel</a>da tasdiqlang.</p>`:'')+_emp2();
 if(ME.emp==='pending')return `<div class="card onb"><h2>Arizangiz ko‘rib chiqilmoqda</h2><p class="muted" style="margin-top:8px">Admin ish beruvchi arizangizni tasdiqlagach, shu yerda e’lon va buyurtma joylay olasiz. Odatda 1 ish kuni ichida.</p><button class="btn sec sm" data-act="empchk" style="margin-top:14px">Holatni tekshirish</button></div>`;
 return `<div class="stack">${PRICING}<section class="card"><h2>Ish beruvchi sifatida ariza</h2><p class="muted small" style="margin:6px 0 14px">${ME.emp==='no'?'Oldingi arizangiz rad etilgan. Ma’lumotni aniqlashtirib qayta yuboring. ':''}Mutaxassislarni himoya qilish uchun har bir ish beruvchini admin tekshiradi. Tasdiqlangach e’lon joylay olasiz.</p>
 <form data-form="empapply" class="form"><div><label for="eco">Kompaniya yoki tashkilot nomi</label><input id="eco" name="co" required maxlength="80"></div>
 <div><label for="eab">Faoliyatingiz va qanday mutaxassis kerak</label><textarea id="eab" name="about" rows="3" required maxlength="600"></textarea></div>
 <div><label for="ect">Aloqa (sayt, Telegram yoki telefon)</label><input id="ect" name="contact" maxlength="120"></div>
 <div><button class="btn">${spin('empapply','Ariza yuborish','Yuborilmoqda…')}</button></div></form></section></div>`};
ACT.empchk=()=>run('empchk',async()=>{const r=await api('me');if(r.user)ME=r.user;toast(ME.emp==='ok'?'Tasdiqlandi!':ME.emp==='no'?'Ariza rad etildi':'Hali ko‘rib chiqilmoqda')});
document.addEventListener('submit',e=>{const f=e.target;if(f.dataset.form!=='empapply')return;e.preventDefault();e.stopImmediatePropagation();
 const d=Object.fromEntries(new FormData(f));run('empapply',async()=>{const r=await api('employer/apply',{body:d});ME={...ME,emp:r.emp};toast('Ariza yuborildi')})},true);
addEventListener('hashchange',()=>{if(route()==='employer'&&ME?.admin)ADM=null});
ACT.deljob=d=>{if(!confirm('E’lon va unga kelgan arizalar o‘chirilsinmi?'))return;run('dj',async()=>{await api('jobs/'+d.v,{method:'DELETE'});await loadApps();await loadJobs()})};
document.addEventListener('change',e=>{const t=e.target;if(!t.dataset.st)return;
 api('apps/'+t.dataset.st,{method:'PATCH',body:{status:t.value}}).then(r=>{upd(r.app);toast('Holat yangilandi: '+t.value)}).catch(fail)});

/* ---------- mentorlar va AI jamoa ---------- */
const _mentors=mentors;
PAGES.mentors=function(){
 const t=S.team;
 return _mentors()+`<section class="card ai-card" style="margin-top:16px"><div class="flex between"><h2>${icon('team')} AI jamoa tuzuvchi</h2><span class="tag acc">AI</span></div>
 <p class="muted small" style="margin:6px 0 12px">G‘oyangizni yozing: AI kerakli rollarni, vazifalarni va hammaga qulay ishlash qoidalarini taklif qiladi.</p>${needAI()}
 <form data-form="team" class="form"><div><label for="ti">Loyiha g‘oyasi</label><textarea id="ti" name="idea" rows="3" maxlength="600" required placeholder="Masalan: mahalla do‘koni uchun Instagram sahifa va logotip">${esc(t?.idea)}</textarea></div><div><button class="btn" ${busy.team?'disabled':''}>${spin('team','Jamoa tuzish','AI o‘ylamoqda…')}</button></div></form>
 ${t?.roles?`<ul class="list" style="margin-top:14px">${t.roles.map(r=>`<li><b>${esc(r.role)}</b> <span class="tag">${esc(r.skill)}</span><p class="small muted">${esc(r.task)}</p></li>`).join('')}</ul>${t.rules.length?`<h3 style="margin-top:12px">Jamoa qoidalari</h3>${list(t.rules)}`:''}${t.first?`<p class="hintbox">Birinchi qadam: ${esc(t.first)}</p>`:''}`:''}</section>`};
const _mentor=ACT.mentor;
ACT.mentor=d=>{_mentor(d);if(ME)api('mentor',{body:{mentor:d.v}}).catch(()=>{})};

/* ---------- natijalar paneli ---------- */
PAGES.impact=function(){
 if(!IMPACT){loadImpact();return '<p class="muted">Yuklanmoqda…</p>'}
 const x=IMPACT,c=[['Ro‘yxatdan o‘tganlar',x.users],['Ta’lim olganlar',x.learned],['Amaliy ish bajarganlar',x.tasks],['Portfolio yaratganlar',x.portfolios],['Inklyuziv ish beruvchilar',x.employers],['Ish e’lonlari',x.jobs],['Yuborilgan arizalar',x.apps],['Ishga qabul qilinganlar',x.hired],['Xavfsiz to‘lovlar',x.paid],['Suhbat mashqi o‘tganlar',x.interview],['Mentorlik so‘rovlari',x.mentor],['AI yordam so‘rovlari',x.ai]];
 return head('Faqat haqiqiy foydalanuvchilar hisobga olinadi.',`<button class="btn sec sm" data-act="impact">Yangilash</button>`)+`<div class="grid impact">${c.map(v=>`<section class="card"><p class="muted small">${v[0]}</p><p class="big">${(+v[1]||0).toLocaleString('ru-RU')}</p></section>`).join('')}</div>
 <section class="card" style="margin-top:16px"><h2>Qanday hisoblanadi?</h2><p class="small muted" style="margin-top:8px">«Ta’lim olganlar» — kamida bitta dars bo‘limini o‘qigan hisoblar. «Amaliy ish» — AI simulyator topshirig‘ini topshirganlar. «Ishga qabul qilinganlar» — ish beruvchi arizani «Qabul qilindi» deb belgilagan holatlar. Mehmon rejimidagi foydalanuvchilar hisobga olinmaydi.</p></section>`};
ACT.impact=()=>{IMPACT=null;loadImpact()};
const loadImpact=()=>api('impact').then(r=>{IMPACT=r;if(route()==='impact')update()}).catch(()=>{});

/* ---------- profil: hisob va qulaylik yordamchisi ---------- */
const _profile=profile;
const _profCV=()=>ROLE()==='learner'&&S.user?`<section class="card cvcard" style="margin-bottom:16px"><div><h2>Onlayn CV</h2><p class="small muted">INCLUSA’da o‘rgangan darslaringiz, test natijalari, portfolio va profilingizdan avtomatik tuziladi. Ariza berganingizda (ruxsatingiz bilan) ish beruvchiga yuboriladi.</p></div><button class="btn" data-act="mycv">CV ni ko‘rish va yuklab olish</button></section>`:'';
PAGES.profile=function(){
 return _profCV()+`<section class="card" style="margin-bottom:16px"><h2 style="margin-bottom:8px">Hisob</h2>${ME?`<p class="small">${esc(ME.name)} · telefon ***${esc(ME.phone)} · jarayon serverda saqlanmoqda</p><button class="btn sec sm" data-act="logout" style="margin-top:12px">Chiqish</button>`:`<p class="small muted">Hozir mehmon rejimidasiz: ma’lumot faqat shu brauzerda. Hisob ochsangiz, ish beruvchilarga ariza yubora olasiz.</p><div class="flex" style="margin-top:12px"><a class="btn sm" href="#/login">Kirish</a><button class="btn sec sm" data-act="signup">Hisob ochish</button></div>`}</section>`
 +_profile().replace('<a class="btn sec" href="#/mentors">Mentorlar</a><a class="btn sec" href="#/employer">Ish beruvchi rejimi</a>','')};
ACT.logout=()=>{if(!confirm('Hisobdan chiqmoqchimisiz?'))return;doLogout()};
const doLogout=()=>run('logout',async()=>{clearTimeout(pushT);try{await api('state',{method:'PUT',body:S})}catch(e){}await api('logout',{body:{}});clearTimeout(pushT);ME=null;APPS={mine:[],incoming:[],jobs:[]};S=fresh();save();location.hash='#/'});
ACT.signup=()=>{draft={name:S.user,goal:S.goal,interests:S.interests};S.user=null;step=0;location.hash='#/start'};

/* ---------- formalar ---------- */
document.addEventListener('submit',e=>{
 const f=e.target,k=f.dataset.form,d=Object.fromEntries(new FormData(f));
 if(k==='login')run('login',async()=>{const r=await api('login',{body:d});ME=r.user;if(r.state)S=mergeState(r.state);ready=true;save();await loadApps();toast('Xush kelibsiz, '+ME.name);location.hash='#/home'});
 if(k==='career')run('career',async()=>{S.about=d.about||'';S.career=await api('ai/career',{body:{areas:AREAS,interests:S.interests,level:S.level,goal:S.goal,want:S.want,needs:S.needs,about:S.about,lang:lc()}});say('Tavsiyalar tayyor: '+S.career.top.map(x=>x.area).join(', '))});
 if(k==='simnew'){S.simArea=d.area;run('brief',async()=>{const b=await api('ai/brief',{body:{area:d.area,level:S.level,prev:(S.sims||[]).slice(-1)[0]?.brief?.title,lang:lc()}});(S.sims||(S.sims=[])).push({id:'s'+Date.now(),area:d.area,brief:b,date:today()});say('Yangi buyurtma: '+b.title)})}
 if(k==='simsub'){const x=(S.sims||[]).find(s=>!s.review);if(!x)return;x.text=d.text;x.url=safeUrl(d.url);
  run('review',async()=>{x.review=await api('ai/review',{body:{...x.brief,text:x.text,url:x.url,lang:lc()}});x.date=today();if(!S.subs.some(s=>s.id===x.id))S.subs.push({id:x.id,url:x.url||'#'});CLOUD.track('task');notify(`AI baho: ${x.review.score}/100 — ${x.brief.title}`);say(`Baho ${x.review.score} ball. ${x.review.verdict}`)})}
 if(k==='ivstart'){S.iv={role:d.role,total:+d.total||5,turns:[],q:'',draft:''};run('iv',ivCall)}
 if(k==='ivans'){const v=S.iv;v.turns.push({q:v.q,a:d.a});v.draft='';run('iv',ivCall)}
 if(k==='team')run('team',async()=>{S.team={idea:d.idea,...await api('ai/team',{body:{idea:d.idea,lang:lc()}})}});
 if(k==='a11y')run('a11y',async()=>{S.a11y={src:d.text,...await api('ai/simplify',{body:{text:d.text,mode:d.mode,lang:lc()}})};say(S.a11y.text)});
 if(k==='deal')run('deal',async()=>{const r=await api('apps/'+f.dataset.id,{method:'PATCH',body:{deal:'Kelishildi',amount:+d.amount}});upd(r.app)});
},true);
/* ish beruvchi e’loni serverga (asl local handler o‘rniga) */
document.addEventListener('submit',e=>{
 const f=e.target;if(f.dataset.form!=='job')return;e.stopImmediatePropagation();e.preventDefault();
 const fd=new FormData(f),d=Object.fromEntries(fd);d.acc=fd.getAll('accs').join(', ')||'Qulaylik ko‘rsatilmagan';d.safe=!!d.safe;
 run('job',async()=>{await api('jobs',{body:d});await loadJobs();await loadApps();toast('E’lon joylandi. Uni barcha nomzodlar ko‘radi')});
},true);
/* login va boshqa yangi formalar asl handlerga tushmasin */
const MINE=['intake','ivstart','ivans','login','career','simnew','simsub','team','a11y','deal'];
document.addEventListener('submit',e=>{if(MINE.includes(e.target.dataset.form)){e.preventDefault();e.stopImmediatePropagation()}},true);
/* onboarding tugagach hisob ochish */
document.addEventListener('submit',()=>{if(S.user&&draft.phone&&draft.password&&!ME)setTimeout(()=>CLOUD.afterOnb(draft))});

/* ---------- jamoa Business Model Canvas'iga moslash ---------- */
// Menyu: asosiy yo‘l — buyurtma/ish, portfolio, o‘rganish. Moliya va mentorlar menyudan olindi.
const ORDER=['home','jobs','portfolio','learn','careers','tasks','interview','impact','profile'];
{const keep=ORDER.map(k=>NAV.find(n=>n[0]===k)).filter(Boolean);NAV.length=0;NAV.push(...keep)}
const rename=(k,label,title)=>{const n=NAV.find(x=>x[0]===k);if(n)n[1]=label;if(title)TITLES[k]=title};
rename('jobs','Buyurtmalar','Buyurtmalar va ishlar');rename('careers','Kasblar','Kasblar katalogi');rename('tasks','Amaliyot','Amaliy topshiriqlar');rename('employer','',"Buyurtmachi va ish beruvchi");
TITLES.employer='Buyurtmachi va ish beruvchi';
// Canvas’dagi ustuvor masofaviy yo‘nalishlar qiziqishlar ro‘yxatiga qo‘shiladi
for(const a of ['Texnik yordam','Tarjimonlik','UI/UX dizayn','QA testlash','Virtual assistent','Online o‘qitish'])if(!AREAS.includes(a))AREAS.push(a);

// Kasblar katalogi (jamoaning Business Model Canvas hujjatidan)
const CATALOG=[
 ['Dizayn va kreativ','pen',['Grafik dizayner','UI/UX dizayner','Web dizayner','Motion dizayner','Video montajchi','Illustrator','Prezentatsiya dizayneri','3D dizayner']],
 ['IT va dasturlash','code',['Frontend dasturchi','Backend dasturchi','Full-stack dasturchi','Python dasturchi','Mobil ilova dasturchisi','QA tester','WordPress dasturchi','Texnik yordam mutaxassisi']],
 ['Marketing va media','chart',['SMM menejer','Targetolog','SEO mutaxassisi','Digital marketing mutaxassisi','Kontent menejer','Copywriter','Blog va maqola muallifi','Email marketing mutaxassisi']],
 ['Ma’lumotlar va sun’iy intellekt','spark',['Data Analyst','BI Analyst','Data Entry mutaxassisi','AI Data Annotator','AI Trainer','Research Assistant','Business Analyst']],
 ['Masofaviy biznes xizmatlari','work',['Virtual assistant','Online operator','Call-center operatori','Customer Support Specialist','Online konsultant','HR / Recruiter','Loyiha koordinatori','Online moderator']],
 ['Ta’lim va tillar','book',['Online o‘qituvchi','Repetitor','Tarjimon','Matn muharriri','Transkriptor','Online mentor','Til o‘rgatish bo‘yicha konsultant']]];
// hh.uz 2025 masofaviy vakansiyalar o‘sishi (jamoa hujjatidagi dastlabki tahlil; 2024 = 100)
const DEMAND=[['Dasturchilar',100.9],['Dizaynerlar',78],['Texnik yordam',46.7],['Tarjimonlar',23.3],['Digital marketing',20.5],['SMM / kontent',8.2]];
const demandBars=()=>`<ul class="dbars">${DEMAND.map(([k,v])=>`<li><span>${esc(k)}</span><i style="--w:${Math.round(v)}%" aria-hidden="true"></i><b>+${String(v).replace('.',',')}%</b></li>`).join('')}</ul><p class="small muted">2025-yilda masofaviy vakansiyalar o‘sishi, hh.uz ma’lumoti asosida jamoaning dastlabki tahlili. Vakansiyalar soni emas, o‘sish sur’ati.</p>`;
const catalog=()=>{if(!REAL.length&&!catalog.l){catalog.l=1;loadJobs()}return `<div class="grid cat">${CATALOG.map(([g,ic,list])=>`<section class="card"><h3>${icon(ic)} ${esc(g)}</h3><ul class="pchips">${list.map(x=>{const n=pickJobs(x).length;return `<li><button class="pchip" data-act="goalp" data-v="${esc(x)}" aria-pressed="${S.cpick===x}" aria-label="${esc(x)} — ${n?n+' ta e’lon':'e’lon yo‘q'}">${esc(x)}${n?` <span class="pcount">${n}</span>`:''}</button></li>`}).join('')}</ul></section>`).join('')}</div>`};
ACT.goalp=d=>{S.goal=d.v+' bo‘lish';S.cpick=d.v;save();toast('Maqsad: '+d.v);notify('Maqsad yangilandi: '+d.v);cJump()};
// kasb → e’lonlardagi ko‘nikma (yo‘nalish) bog‘lanishi
const PROF_AREA=[[/grafik|illustrator|prezentatsiya/i,'Grafik dizayn'],[/ui\/ux|web dizayn/i,'UI/UX dizayn'],[/motion|video/i,'Video montaj'],[/3d/i,'3D dizayn'],
 [/frontend|wordpress|web|full-stack/i,'Veb-ishlab chiqish'],[/backend|python|mobil|dasturchi/i,'Dasturlash'],[/qa/i,'QA testlash'],[/texnik yordam|support|operator|call-center/i,'Texnik yordam'],
 [/smm|kontent|targetolog/i,'SMM'],[/seo|digital|email marketing/i,'Raqamli marketing'],[/copywriter|blog|maqola|muharrir/i,'Kopiraytlik'],
 [/data|bi analyst|business analyst|research/i,'Ma’lumotlar tahlili'],[/ai /i,'AI vositalari'],[/virtual|konsultant|recruiter|koordinator|moderator/i,'Virtual assistent'],
 [/tarjimon|transkriptor/i,'Tarjimonlik'],[/o‘qituvchi|repetitor|mentor|til o‘rgatish/i,'Online o‘qitish']];
const pickAreas=p=>{const a=new Set();if(AREAS.includes(p))a.add(p);for(const [re,ar] of PROF_AREA)if(re.test(p+' '))a.add(ar);return [...a]};
// mos e’lon: kasbning yo‘nalishi (ko‘nikma) bir xil yoki kasb nomi e’lon sarlavhasida aynan bor («bo‘yicha» kabi umumiy so‘zlar hisobga olinmaydi)
const pickJobs=p=>{const ar=pickAreas(p),pl=p.toLowerCase();return REAL.filter(j=>ar.includes(j.skill)||(j.title||'').toLowerCase().includes(pl))};
const GROUP_AREAS={'Dizayn va kreativ':['Grafik dizayn','UI/UX dizayn','Video montaj','3D dizayn'],'IT va dasturlash':['Dasturlash','Veb-ishlab chiqish','QA testlash','Texnik yordam'],
 'Marketing va media':['SMM','Raqamli marketing','Kopiraytlik'],'Ma’lumotlar va sun’iy intellekt':['Ma’lumotlar tahlili','AI vositalari'],'Masofaviy biznes xizmatlari':['Virtual assistent','Texnik yordam'],'Ta’lim va tillar':['Online o‘qitish','Tarjimonlik','Kopiraytlik']};
const groupOf=p=>(CATALOG.find(g=>g[2].includes(p))||[])[0];
const relJobs=p=>{const g=GROUP_AREAS[groupOf(p)]||[],ex=new Set(pickJobs(p).map(j=>j.id));return REAL.filter(j=>g.includes(j.skill)&&!ex.has(j.id))};
const jTitle=j=>(j.title||'').replace(/[^\p{L}\p{N}]/gu,'').length>=3?j.title:`${j.skill} bo‘yicha ish`;
const cJump=()=>setTimeout(()=>{const e=$('#cjobs');if(e){e.scrollIntoView({block:'start',behavior:'smooth'});e.querySelector('h2')?.focus()}},80);
const pickBox=()=>{const p=S.cpick;if(!p)return '';if(!REAL.length&&!pickBox.l){pickBox.l=1;loadJobs()}const ex=pickJobs(p),rel=ex.length?[]:relJobs(p),js=ex.length?ex:rel,ar=pickAreas(p);
 return `<section class="card" id="cjobs" aria-live="polite"><div class="flex between"><h2 tabindex="-1">«${esc(p)}» bo‘yicha ish e’lonlari</h2><span class="tag">${ex.length} ta</span></div>${!ex.length&&rel.length?`<p class="small muted" style="margin-top:6px">Aynan bu kasb bo‘yicha e’lon hozircha yo‘q. «${esc(groupOf(p))}» guruhidagi o‘xshash e’lonlar:</p>`:''}
 ${js.length?`<div class="grid" style="margin-top:12px">${js.map(j=>{const a=appOf(j);return `<article class="card"><div class="flex between"><span class="tag">${esc(j.type)}</span><b>${esc(j.pay)}</b></div><h3 style="margin-top:10px">${esc(jTitle(j))}</h3><p class="small muted">${esc(j.co)} · ${esc(j.fmt||'')} · ${esc(j.skill)}</p>
  ${j.emp?.co?`<div class="jemp">${icon('work')}<div><b>${esc(j.emp.co)}</b>${j.emp.ok?' <span class="tag ok">Tasdiqlangan ish beruvchi</span>':''}${j.emp.about?`<p class="small muted">${esc(j.emp.about)}</p>`:''}</div></div>`:''}${j.desc?`<p class="small">${esc(j.desc)}</p>`:''}${j.acc?`<p class="small"><b>Qulayliklar:</b> ${esc(j.acc)}</p>`:''}
  <div style="margin-top:10px">${a?`<span class="tag ok">Ariza: ${esc(a.status)}</span>`:ME?`<button class="btn sm" data-act="apply" data-v="${esc(j.id)}">Ariza yuborish</button>`:`<a class="btn sm" href="#/login">Ariza uchun kiring</a>`}</div></article>`}).join('')}</div>`
 :`<p class="muted" style="margin-top:8px">Hozircha bu kasb bo‘yicha e’lon yo‘q. Ish beruvchi e’lon joylasa, shu yerda va «Buyurtmalar» bo‘limida chiqadi.</p>`}
 <div class="flex" style="margin-top:12px">${ar[0]&&ROLE()==='learner'?`<button class="btn sec sm" data-act="cstudy" data-v="${esc(ar[0])}">${icon('book')} AI ustoz bilan o‘rganish: ${esc(ar[0])}</button>`:''}<a class="btn text sm" href="#/jobs">Barcha e’lonlar</a></div></section>`};
ACT.cstudy=d=>{S.dir=d.v;save();CLOUD.push();location.hash='#/learn'};
const _goalAI=ACT.goal;ACT.goal=d=>{_goalAI(d);S.cpick=d.v;save();cJump()};
Object.assign(ICON,{code:'M8 7l-5 5 5 5M16 7l5 5-5 5'});
const _careersAI=PAGES.careers;
PAGES.careers=function(){
 const ai=_careersAI().split('</section>')[0]+'</section>';
 return head('Masofadan, kompyuter yoki telefon orqali bajariladigan kasblar. Kasbni bosing — u maqsadingiz bo‘ladi va shu kasb bo‘yicha ish e’lonlari chiqadi.')+`<div class="stack">${ai}${pickBox()}
 <section class="card"><h2>Talab eng tez o‘sayotgan yo‘nalishlar</h2>${demandBars()}</section>${catalog()}</div>`};

const PRICING=`<section class="card price"><h2>Narxlar</h2><div class="grid">
 <div><p class="eyebrow">Mutaxassis</p><p class="big">Bepul</p><p class="small muted">Profil, portfolio, o‘rganish va arizalar.</p></div>
 <div><p class="eyebrow">Buyurtma</p><p class="big">10%</p><p class="small muted">Xizmat haqi faqat muvaffaqiyatli bitimdan olinadi.</p></div>
 <div><p class="eyebrow">Doimiy ishga olish</p><p class="big">Bir martalik</p><p class="small muted">Xizmat haqi miqdori pilotdan keyin belgilanadi.</p></div></div>
 <p class="small muted" style="margin-top:10px">Beta davrida to‘lov tizimi ulanmagan: hech qanday pul olinmaydi va o‘tkazilmaydi.</p></section>`;

/* yangi bosh sahifa: ish va buyurtmaga urg‘u, manbali raqamlar */
window.landing=function(){
 const flow=[['Buyurtmachi','Xizmatga buyurtma yoki ish e’loni joylaydi, kerakli qulayliklarni ko‘rsatadi.','work'],['INCLUSA','Ko‘nikma va ish sharoitiga qarab mos mutaxassisni topadi, bitimni kuzatadi.','spark'],['Mutaxassis','Portfolio bilan ariza beradi va ishni masofadan bajaradi.','user'],['Natija va to‘lov','Ish qabul qilingach to‘lov o‘tadi, natija portfolioga qo‘shiladi.','shield']];
 return `<div class="land2"><header class="top">${brand()}<div class="flex" style="flex-wrap:nowrap;gap:8px">${tools()}<a class="btn sec" href="#/login">Kirish</a></div></header>
 <main id="main" tabindex="-1">
 <section class="l2hero"><p class="tag acc">Inklyuziv ish va buyurtmalar platformasi</p><h1>Ko‘nikmangiz —<br><span class="grad">daromadingiz.</span></h1>
 <p class="lead">INCLUSA nogironligi bo‘lgan mutaxassislarni zamonaviy kasblar, masofaviy buyurtmalar va doimiy ish bilan bog‘laydi.</p>
 <div class="chips"><a class="btn lg" href="#/start">Mutaxassis sifatida boshlash</a><a class="btn sec lg" href="#/employer">Buyurtma berish</a></div>
 <p class="small muted">Biz nogironlik turini so‘ramaymiz. Ish ko‘nikma, bajara oladigan vazifalar va kerakli ish sharoitiga qarab taklif qilinadi.</p></section>
 <section class="sect"><h2>Qanday ishlaydi</h2><ol class="flow">${flow.map((x,i)=>`<li class="card"><span class="num" aria-hidden="true">${icon(x[2])}</span><h3>${i+1}. ${x[0]}</h3><p class="muted small">${x[1]}</p></li>`).join('')}</ol></section>
 <section class="sect"><div class="grid two">
  <div class="card"><h2>Mutaxassislar uchun</h2><ul class="points"><li>AI bilan tanishuv: sizga mos kasb va ish sharoiti</li><li>Portfolio va AI baholaydigan amaliy topshiriqlar</li><li>Masofaviy buyurtmalar va doimiy ish e’lonlari</li><li>Xavfsiz bitim: kelishuvdan to‘lovgacha har bosqich ko‘rinadi</li><li>Ish suhbatiga AI bilan tayyorlanish</li></ul><a class="btn" href="#/start">Profil ochish</a></div>
  <div class="card"><h2>Buyurtmachilar uchun</h2><ul class="points"><li>Dizayn, SMM, dasturlash, tarjima, texnik yordam</li><li>Portfolio va bajarilgan ishlar orqali tanlash</li><li>AI nomzod va buyurtma mosligini tushuntiradi</li><li>Buyurtma yoki doimiy xodim — bitta joyda</li></ul><a class="btn sec" href="#/employer">E’lon joylash</a></div></div></section>
 <section class="sect"><h2>Qaysi kasblarga talab o‘smoqda</h2><div class="card">${demandBars()}</div><p class="small" style="margin-top:12px"><a href="#/careers">Barcha kasblar katalogi (46 ta) →</a></p></section>
 <section class="sect">${PRICING}</section>
 <section class="sect"><h2>Boshidan qulay</h2><div class="grid">
  <div class="card"><h3>Siz tanlaysiz</h3><p class="muted small">Katta matn, yuqori kontrast, kam harakat, ovozda o‘qish, ovoz bilan yozish.</p></div>
  <div class="card"><h3>Maxfiylik</h3><p class="muted small">Tashxis so‘ralmaydi. Faqat qanday sharoit qulay ekani.</p></div>
  <div class="card"><h3>Halollik</h3><p class="muted small">E’lonlarni faqat admin tasdiqlagan ish beruvchilar joylaydi. Natijalar paneli faqat haqiqiy foydalanishni sanaydi.</p></div></div></section>
 <section class="cta"><h2>Bugun birinchi qadamni qo‘ying.</h2><div class="chips"><a class="btn lg" href="#/start">Boshlash</a><a class="btn sec lg" href="#/employer">Buyurtma berish</a></div></section>
 </main><footer>INCLUSA — beta versiya.</footer></div>`};

/* ---------- ASISTA uslubidagi suyuq dock (telefon pastki menyusi) ---------- */
let dockX=0;
const reduceMotion=()=>matchMedia('(prefers-reduced-motion: reduce)').matches||S.prefs.motion;
function initDock(bar){
 if(!bar||bar._dock)return;bar._dock=1;
 const mq=matchMedia('(max-width:640px)');
 if(!mq.matches||bar.classList.contains('open'))return;
 const nav=bar.querySelector('.nav');if(!nav)return;
 bar.classList.add('dock-on');
 const skin=document.createElementNS('http://www.w3.org/2000/svg','svg');skin.setAttribute('class','dock-skin');skin.setAttribute('aria-hidden','true');
 const path=document.createElementNS('http://www.w3.org/2000/svg','path');skin.appendChild(path);bar.prepend(skin);
 const bead=document.createElement('span');bead.className='dock-bead';bead.setAttribute('aria-hidden','true');bar.appendChild(bead);
 const OY=22,R=30,RAD=22;let W=0,H=0,x=dockX,tx=0,raf=0,last=performance.now();
 const active=()=>[...nav.querySelectorAll('a,button')].find(a=>a.hasAttribute('aria-current')&&a.offsetParent);
 function target(){const a=active();if(!a)return null;a.classList.add('on');const br=bar.getBoundingClientRect(),r=a.getBoundingClientRect();bead.innerHTML='';const ic=a.querySelector('svg');if(ic)bead.appendChild(ic.cloneNode(true));return r.left-br.left+r.width/2}
 function draw(cx,v){const base=26,fL=base*(1+.8*v),fR=base*(1-.5*v),cy=OY+4,th=Math.PI/6,jx=R*Math.cos(th),jy=R*Math.sin(th);
  const L={x:cx-jx,y:cy-jy},Rr={x:cx+jx,y:cy-jy},rL=Math.max(1,Math.min(RAD,L.x-5)),rR=Math.max(1,Math.min(RAD,W-Rr.x-5)),sL=Math.max(rL,L.x-fL),sR=Math.min(W-rR,Rr.x+fR),dx=.5,dy=.866,k=10;
  path.setAttribute('d',[`M ${rL} ${OY}`,`L ${sL} ${OY}`,`C ${sL+(L.x-sL)*.55} ${OY} ${L.x-dx*k} ${L.y+dy*k} ${L.x} ${L.y}`,`A ${R} ${R} 0 0 1 ${Rr.x} ${Rr.y}`,
   `C ${Rr.x+dx*k} ${Rr.y+dy*k} ${sR-(sR-Rr.x)*.55} ${OY} ${sR} ${OY}`,`L ${W-rR} ${OY}`,`A ${rR} ${RAD} 0 0 1 ${W} ${OY+RAD}`,`L ${W} ${OY+H+80}`,`L 0 ${OY+H+80}`,`L 0 ${OY+RAD}`,`A ${rL} ${RAD} 0 0 1 ${rL} ${OY} Z`].join(' '));
  bead.style.transform=`translateX(${cx}px)`;dockX=cx}
 function frame(now){const dt=Math.min(40,now-last);last=now;const diff=tx-x;x+=diff*(1-Math.pow(1-.34,dt/16.7));draw(x,Math.max(-1,Math.min(1,diff/120)));raf=Math.abs(diff)>.3?requestAnimationFrame(frame):0}
 function start(){W=bar.clientWidth;H=bar.clientHeight;skin.setAttribute('viewBox',`0 0 ${W} ${H+OY}`);const t=target();if(t==null){bar.classList.remove('dock-on');skin.remove();bead.remove();return}
  tx=t;if(!x||reduceMotion())x=t;draw(x,0);if(Math.abs(tx-x)>.3){last=performance.now()-16.7;raf=requestAnimationFrame(frame)}}
 // barmoq tegishi bilan tomchi siljiydi, sahifa chizilishini kutmaydi
 bar.addEventListener('pointerdown',e=>{const b=e.target.closest('.nav a,.navmore');if(!b||reduceMotion())return;const br=bar.getBoundingClientRect(),r=b.getBoundingClientRect();tx=r.left-br.left+r.width/2;if(!raf){last=performance.now()-16.7;raf=requestAnimationFrame(frame)}});
 requestAnimationFrame(start)}
new MutationObserver(()=>initDock(document.querySelector('.side'))).observe(document.body,{childList:true,subtree:true});
addEventListener('resize',()=>{const b=document.querySelector('.side');if(b&&b._dock){b._dock=0;b.querySelector('.dock-skin')?.remove();b.querySelector('.dock-bead')?.remove();b.classList.remove('dock-on');initDock(b)}});

/* ---------- AI yordamchi: har sahifada ochiladigan chat, sayt bo‘yicha yo‘l ko‘rsatadi ---------- */
const HSTART=['Qanday boshlayman?','Buyurtmani qanday olaman?','Xizmat haqi qancha?','Saytni qanday qulay qilaman?'];
const hfab=document.createElement('button');hfab.type='button';hfab.className='helpfab';hfab.id='helpfab';
hfab.setAttribute('aria-controls','helppanel');hfab.setAttribute('aria-expanded','false');hfab.setAttribute('aria-label','AI yordamchi');hfab.title='AI yordamchi (surib joyini o‘zgartirish mumkin)';hfab.innerHTML=icon('spark');
const hpanel=document.createElement('section');hpanel.id='helppanel';hpanel.className='helppanel';hpanel.setAttribute('role','dialog');hpanel.setAttribute('aria-labelledby','helph');hpanel.hidden=true;
document.body.append(hfab,hpanel);
let hBusy=false,hMode='chat',sBusy=false,sDraft=null;
const hLog=()=>{if(!Array.isArray(S.helper)||(S.helper.length&&!S.helperUz)){S.helper=[];S.helperUz=1}return S.helper};
const hTabs=()=>`<div class="tabs2 htabs" role="tablist" aria-label="Yordamchi rejimi"><button type="button" role="tab" aria-selected="${hMode==='chat'}" data-h="mode" data-v="chat">Suhbat</button><button type="button" role="tab" aria-selected="${hMode==='simp'}" data-h="mode" data-v="simp">Matnni soddalashtirish</button></div>`;
function hSimpView(){const a=S.a11y,src=sDraft??a?.src??'';
 hpanel.innerHTML=`<header class="flex between"><h2 id="helph">${icon('spark')} AI yordamchi</h2><button type="button" class="ib bx" data-h="close" aria-label="Yordamchini yopish" title="Yopish">✕</button></header>${hTabs()}
 <div class="hlog"><p class="muted small">Murakkab matnni (shartnoma, e’lon, xat) joylang — AI uni sodda tilga, qadamlarga yoki imo-ishora tarjimoniga qulay ko‘rinishga keltiradi.</p>
 ${AI?'':'<p class="small" style="color:var(--warn)">AI hozir ulanmagan. Keyinroq urinib ko‘ring.</p>'}
 <form data-form="hsimp" class="form"><div><label for="htx">Matn</label><textarea id="htx" name="text" rows="5" maxlength="5000" required>${esc(src)}</textarea></div>
 <div class="flex" style="flex-wrap:wrap;gap:8px"><label class="sr" for="hmd">Ko‘rinish</label><select id="hmd" name="mode" style="width:auto"><option value="easy">Sodda tilda</option><option value="steps">Qadamlarga ajratib</option><option value="sign">Imo-ishora tarjimoniga</option></select>
 <button class="btn" ${sBusy?'disabled':''}>${sBusy?'<span class="spin" aria-hidden="true"></span> AI ishlamoqda…':'Soddalashtirish'}</button></div></form>
 <div aria-live="polite">${a?.text&&!sBusy?`<div class="simp" role="region" aria-label="Natija"><p>${esc(a.text).replace(/\n/g,'<br>')}</p>${a.words?.length?`<dl>${a.words.map(w=>`<dt>${esc(w.w)}</dt><dd>${esc(w.m)}</dd>`).join('')}</dl>`:''}<button type="button" class="btn sec sm" data-act="speaktext" data-v="a11y">${icon('volume')}Tinglash</button></div>`:''}</div></div>`;
 if(a?.mode)hpanel.querySelector('#hmd').value=a.mode}
async function hSimp(d){if(sBusy||!String(d.text||'').trim())return;sBusy=true;sDraft=d.text;hSimpView();
 try{if(!AI)throw new Error('AI ulanmagan');S.a11y={src:d.text,mode:d.mode,...await api('ai/simplify',{body:{text:d.text,mode:d.mode,lang:lc()}})};sDraft=null;save();say(S.a11y.text)}
 catch(e){toast('Soddalashtirib bo‘lmadi: '+(e.message||'xato'),1)}
 sBusy=false;if(hMode==='simp')hSimpView()}
function hRender(){
 if(hMode==='simp')return hSimpView();
 const log=hLog(),last=log[log.length-1],chips=hBusy?[]:last&&!last.me?(last.fu||[]):log.length?[]:HSTART;
 hpanel.innerHTML=`<header class="flex between"><h2 id="helph">${icon('spark')} AI yordamchi</h2><div class="flex" style="gap:4px">${log.length?'<button type="button" class="ib bx" data-h="clear" aria-label="Suhbatni tozalash" title="Tozalash">↺</button>':''}<button type="button" class="ib bx" data-h="close" aria-label="Yordamchini yopish" title="Yopish">✕</button></div></header>${hTabs()}
 <div class="hlog" aria-live="polite">${log.length?'':`<div class="msg"><p>Salom${S.user?', '+esc(S.user):''}! Men INCLUSA yordamchisiman. Sayt, buyurtmalar, portfolio yoki qulaylik sozlamalari haqida so‘rang — yo‘l ko‘rsataman. Murakkab matnni tushunish qiyin bo‘lsa, yuqoridagi «Matnni soddalashtirish» bo‘limini oching.</p></div>`}
 ${log.map(m=>`<div class="msg${m.me?' me':''}"><p>${esc(m.t).replace(/\n/g,'<br>')}</p>${m.acts?.length?`<div class="hacts">${m.acts.map(a=>`<a class="btn sm" href="#/${esc(a.route)}" data-h="go">${esc(a.label)} →</a>`).join('')}</div>`:''}</div>`).join('')}
 ${hBusy?'<div class="msg"><p><span class="spin" aria-hidden="true"></span> O‘ylayapman…</p></div>':''}</div>
 ${AI?'':'<p class="small" style="color:var(--warn)">AI hozir ulanmagan. Keyinroq urinib ko‘ring.</p>'}
 ${chips.length?`<div class="chips hchips">${chips.map(c=>`<button type="button" class="btn sec sm" data-h="ask" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>`:''}
 <form class="console hform"><label class="sr" for="hq">Savolingiz</label><input id="hq" name="q" class="grow" maxlength="800" autocomplete="off" required placeholder="Savolingizni yozing yoki ayting" ${hBusy?'disabled':''}>
 <button type="button" class="mic${recOn?' rec':''}" data-h="mic" aria-pressed="${recOn}" aria-label="${recOn?'Yozishni to‘xtatish':'Ovoz bilan so‘rash'}">${icon('mic')}</button><button class="btn" ${hBusy?'disabled':''}>Yuborish</button></form>`;
 const lg=hpanel.querySelector('.hlog');lg.scrollTop=lg.scrollHeight}
/* telefonda klaviatura ochilganda oyna ko‘rinib turgan qismga sig‘diriladi (iOS klaviaturasi sahifani qisqartirmaydi) */
function hFit(){const vv=window.visualViewport;if(hpanel.hidden||!vv||innerWidth>640){hpanel.style.top=hpanel.style.height=hpanel.style.bottom='';return}
 const kb=innerHeight-vv.height-vv.offsetTop;
 if(kb>80){hpanel.style.top=(vv.offsetTop+8)+'px';hpanel.style.bottom='auto';hpanel.style.height=(vv.height-16)+'px'}
 else hpanel.style.top=hpanel.style.height=hpanel.style.bottom='';
 const lg=hpanel.querySelector('.hlog');if(lg)lg.scrollTop=lg.scrollHeight}
window.visualViewport?.addEventListener('resize',hFit);window.visualViewport?.addEventListener('scroll',hFit);
function hOpen(on){hpanel.hidden=!on;document.documentElement.classList.toggle('help-open',on);hfab.setAttribute('aria-expanded',String(on));hfab.classList.toggle('on',on);if(on){hRender();hFit();if(innerWidth>640)setTimeout(()=>$('#hq')?.focus(),30)}else hfab.focus()}
async function hAsk(q){
 q=(q||'').trim();if(!q||hBusy)return;const log=hLog();log.push({me:1,t:q});hBusy=true;hRender();
 try{
  if(!AI)throw new Error('AI ulanmagan');
  const r=await api('ai/helper',{body:{q,route:route()||'home',history:log.slice(-9,-1),me:{name:S.user,goal:S.goal,interests:(S.interests||[]).join(', '),level:S.level,needs:S.needs,account:!!ME},lang:'uz'}});
  log.push({t:r.reply,acts:r.actions,fu:r.followups});say('Yordamchi: '+r.reply);if(S.prefs.tts)speak(r.reply)
 }catch(e){log.push({t:'Javob olib bo‘lmadi: '+(e.message||'xato')+'. Birozdan keyin qayta urining.'})}
 S.helper=log.slice(-20);hBusy=false;save();hRender();hFit();if(innerWidth>640)setTimeout(()=>$('#hq')?.focus(),30)}
/* suzuvchi tugma: barmoq yoki sichqoncha bilan suriladi, qo‘yib yuborilganda yaqin chetga yopishadi; joyi eslab qolinadi */
const FKEY='inclusa_fab',FS=56,FM=12;let fDrag=null,fMoved=false,fPeek=0;
const fBottomMin=()=>matchMedia('(max-width:640px)').matches?96:FM;
function fPlace(x,y,anim){const W=innerWidth,H=innerHeight;x=Math.min(Math.max(FM,x),W-FS-FM);y=Math.min(Math.max(FM+56,y),H-FS-fBottomMin());
 hfab.style.transition=anim?'':'none';hfab.style.left=x+'px';hfab.style.top=y+'px';hfab.style.right='auto';hfab.style.bottom='auto';return{x,y}}
function fSnap(){const r=hfab.getBoundingClientRect(),x=r.left+FS/2<innerWidth/2?FM:innerWidth-FS-FM,p=fPlace(x,r.top,true);
 hfab.classList.toggle('left',p.x<innerWidth/2);try{localStorage.setItem(FKEY,JSON.stringify({side:p.x<innerWidth/2?'l':'r',y:p.y/innerHeight}))}catch(e){}}
function fRestore(){let s=null;try{s=JSON.parse(localStorage.getItem(FKEY)||'null')}catch(e){}
 if(!s){hfab.removeAttribute('style');hfab.classList.remove('left');return}
 fPlace(s.side==='l'?FM:innerWidth-FS-FM,s.y*innerHeight,false);hfab.classList.toggle('left',s.side==='l')}
hfab.addEventListener('pointerdown',e=>{if(e.button>0)return;const r=hfab.getBoundingClientRect();fDrag={dx:e.clientX-r.left,dy:e.clientY-r.top,sx:e.clientX,sy:e.clientY};fMoved=false;hfab.setPointerCapture(e.pointerId)});
hfab.addEventListener('pointermove',e=>{if(!fDrag)return;if(!fMoved&&Math.hypot(e.clientX-fDrag.sx,e.clientY-fDrag.sy)<6)return;
 fMoved=true;hfab.classList.add('drag');fPlace(e.clientX-fDrag.dx,e.clientY-fDrag.dy,false)});
const fEnd=()=>{if(!fDrag)return;fDrag=null;hfab.classList.remove('drag');if(fMoved)fSnap()};
hfab.addEventListener('pointerup',fEnd);hfab.addEventListener('pointercancel',fEnd);
hfab.addEventListener('click',e=>{if(fMoved){e.preventDefault();fMoved=false;return}hOpen(hpanel.hidden)});
// klaviatura: Alt + strelkalar bilan ham surish mumkin
hfab.addEventListener('keydown',e=>{if(!e.altKey||!e.key.startsWith('Arrow'))return;e.preventDefault();const r=hfab.getBoundingClientRect();
 if(e.key==='ArrowLeft'||e.key==='ArrowRight'){fPlace(e.key==='ArrowLeft'?FM:innerWidth-FS-FM,r.top,true);fSnap()}else{fPlace(r.left,r.top+(e.key==='ArrowUp'?-60:60),true);fSnap()}});
// sahifa aylantirilganda tugma chetga yarim yashirinadi va matnni to‘smaydi, to‘xtaganda qaytadi
addEventListener('scroll',()=>{if(fDrag)return;hfab.classList.add('peek');clearTimeout(fPeek);fPeek=setTimeout(()=>hfab.classList.remove('peek'),700)},{passive:true});
addEventListener('resize',fRestore);fRestore();
hpanel.addEventListener('click',e=>{const b=e.target.closest('[data-h]');if(!b)return;const k=b.dataset.h;
 if(k==='close')hOpen(false);
 if(k==='clear'){S.helper=[];save();hRender()}
 if(k==='mode'){hMode=b.dataset.v;hRender();setTimeout(()=>$(hMode==='simp'?'#htx':'#hq')?.focus(),30)}
 if(k==='ask')hAsk(b.dataset.v);
 if(k==='mic')voice(x=>hAsk(x));
 if(k==='go'&&matchMedia('(max-width:640px)').matches)setTimeout(()=>hOpen(false),50)});
hpanel.addEventListener('submit',e=>{e.preventDefault();e.stopImmediatePropagation();if(e.target.dataset.form==='hsimp')hSimp(Object.fromEntries(new FormData(e.target)));else hAsk(e.target.elements.q.value)},true);
hpanel.addEventListener('input',e=>{if(e.target.id==='htx')sDraft=e.target.value});
hpanel.addEventListener('keydown',e=>{if(e.key==='Escape')hOpen(false)});
// ovoz yozish holati o‘zgarganda faqat mikrofon tugmasi yangilanadi (yozilgan matn o‘chmasin)
const _upd=window.update;
window.update=function(){_upd();const m=hpanel.querySelector('[data-h=mic]');if(m){m.classList.toggle('rec',recOn);m.setAttribute('aria-pressed',String(recOn));m.setAttribute('aria-label',recOn?'Yozishni to‘xtatish':'Ovoz bilan so‘rash')}};

/* ---------- yuklash ---------- */
const loadJobs=()=>api('jobs').then(r=>{REAL=r.jobs;if(['jobs','employer','careers'].includes(route()))update()}).catch(()=>{});
const loadApps=()=>ME?api('apps').then(r=>{APPS=r;if(['jobs','employer'].includes(route()))update()}).catch(()=>{}):Promise.resolve();
const unboot=()=>document.getElementById('app')?.classList.remove('boot');
api('me').then(r=>{AI=!!r.ai;GCID=r.google||'';if(r.user){ME=r.user;if(r.state)S=mergeState(r.state);else{ready=true;CLOUD.push()}}ready=true;render();unboot();loadApps()}).catch(()=>{ready=true;render();unboot()});
api('videos').then(v=>{window.LVIDEOS=v;if(route()==='learn')update()}).catch(()=>{});
loadJobs();
addEventListener('hashchange',()=>{if(route()==='impact'){IMPACT=null}});
/* ---------- ochiq profil (LinkedIn uslubida) va mutaxassislar ro‘yxati ---------- */
ICON.follow='M9 11a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM2.5 20c.8-5 12.2-5 13 0M19 8v6M16 11h6';
ICON.search=ICON.search||'M11 18a7 7 0 100-14 7 7 0 000 14zM20 20l-4-4';
NAV.splice(NAV.findIndex(n=>n[0]==='portfolio')+1,0,['people','Mutaxassislar','people']);
TITLES.people='Mutaxassislar';
let PEOPLE=null,pSel=null,pQ='',pEdit=false;
const LV=['Ona tili','Erkin','O‘rta','Boshlang‘ich'];
const initials=n=>esc(([...(n||'?')][0]||'?').toUpperCase());
// AI simulyatorda 60+ ball olingan yo‘nalishlar — tasdiqlangan ko‘nikma
const verified=()=>[...new Set((S.sims||[]).filter(x=>x.review&&+x.review.score>=60).map(x=>x.area))];
const meCard=()=>({name:S.user,headline:S.headline,about:S.bio,skills:S.skills||[],langs:S.langs||[],interests:S.interests,level:S.level,
 projects:S.projects.filter(p=>p.vis==='Ochiq').map(p=>({title:p.title,desc:p.desc,url:p.url,score:p.ai?.score})),lessons:S.history.length,
 verified:verified(),...(PEOPLE?.find(p=>p.me)||{followers:0,following:0}),avatar:S.avatar||'',me:true});
const loadPeople=()=>api('people'+(pQ?'?q='+encodeURIComponent(pQ):'')).then(r=>{PEOPLE=r.people;if(['people','profile'].includes(route()))update()}).catch(()=>{PEOPLE=PEOPLE||[]});
// profil rasmi fon sifatida chiziladi (img emas) — bosib ushlaganda «saqlash» menyusi chiqmaydi
const pav=p=>p.avatar?`<span class="pav img" role="img" aria-label="${esc(p.name)} rasmi" style="background-image:url('${esc(p.avatar)}')"></span>`:`<span class="pav" aria-hidden="true">${initials(p.name)}</span>`;
const shrink=f=>new Promise((ok,no)=>{if(!/^image\//.test(f.type))return no(new Error('Faqat rasm fayl tanlang'));if(f.size>15e6)return no(new Error('Rasm juda katta (15 MB gacha)'));
 const u=URL.createObjectURL(f),im=new Image();im.onload=()=>{const n=320,c=document.createElement('canvas');c.width=c.height=n;const s=Math.min(im.width,im.height);
  c.getContext('2d').drawImage(im,(im.width-s)/2,(im.height-s)/2,s,s,0,0,n,n);URL.revokeObjectURL(u);ok(c.toDataURL('image/jpeg',.85))};im.onerror=()=>no(new Error('Rasmni ochib bo‘lmadi'));im.src=u});
document.addEventListener('change',e=>{const t=e.target;if(t.id!=='pava'||!t.files[0])return;
 shrink(t.files[0]).then(d=>{pAva=d;toast('Rasm tanlandi — «Saqlash»ni bosing');update()}).catch(er=>toast(er.message,1))});
ACT.avadel=()=>{pAva='';update()};
let pAva;
document.addEventListener('contextmenu',e=>{if(e.target.closest('.pav.img,.av.img'))e.preventDefault()});
document.addEventListener('dragstart',e=>{if(e.target.closest?.('.pav.img,.av.img'))e.preventDefault()});
function pcard(p,full){
 const fb=p.me?'':ME?`<button class="btn sm${p.followed?' sec':''}" data-act="follow" data-v="${p.id}" aria-pressed="${!!p.followed}">${icon('follow')}${p.followed?'Kuzatilmoqda':'Kuzatish'}</button>`:`<a class="btn sm sec" href="#/login">Kuzatish uchun kiring</a>`;
 const sk=[...(p.verified||[]).map(v=>`<span class="tag ok" title="AI simulyatorda tasdiqlangan">✓ ${esc(v)}</span>`),...p.skills.map(x=>`<span class="tag">${esc(x)}</span>`)].join('');
 return `<article class="card pcard${full?' full':''}"><div class="phead">${pav(p)}
 <div class="pid"><h3>${esc(p.name)}</h3><p class="small">${esc(p.headline||p.interests?.slice(0,2).join(' · ')||'INCLUSA mutaxassisi')}</p>
 <p class="small muted"><b>${p.followers||0}</b> kuzatuvchi · <b>${p.following||0}</b> kuzatmoqda${p.projects?.length?` · ${p.projects.length} loyiha`:''}</p></div></div>
 ${sk?`<div class="chips pskills">${sk}</div>`:''}
 ${full&&p.about?`<p class="small" style="margin-top:12px">${esc(p.about)}</p>`:''}
 ${full&&p.langs?.length?`<p class="small" style="margin-top:12px"><b>Tillar:</b> ${p.langs.map(l=>esc(l.name)+' <span class="muted">('+esc(l.level)+')</span>').join(', ')}</p>`:''}
 ${full&&p.projects?.length?`<h4 style="margin-top:14px">Portfolio</h4><ul class="list">${p.projects.map(x=>`<li><b>${esc(x.title)}</b>${x.score!=null?` <span class="tag ok">AI ${+x.score}/100</span>`:''}<p class="small muted">${esc(x.desc||'')}</p>${safeUrl(x.url)?`<a class="small" href="${esc(safeUrl(x.url))}" target="_blank" rel="noopener">Ishni ko‘rish</a>`:''}</li>`).join('')}</ul>`:''}
 <div class="flex" style="margin-top:14px">${fb}${full?(pSel?`<button class="btn text sm" data-act="pback">← Ro‘yxatga</button>`:''):`<button class="btn text sm" data-act="psel" data-v="${p.id}">Profilni ko‘rish</button>`}</div></article>`}
PAGES.people=function(){
 if(!PEOPLE){loadPeople();return '<p class="muted">Yuklanmoqda…</p>'}
 const sel=pSel&&PEOPLE.find(p=>p.id===pSel);
 if(sel)return pcard(sel.me?meCard():sel,1);
 const list=PEOPLE.filter(p=>!p.me);
 return head('Ochiq profilli mutaxassislar. Ko‘nikma bo‘yicha qidiring va kuzating.')+`<form data-form="psearch" class="console" style="margin-bottom:16px"><label class="sr" for="pq">Qidirish</label><input id="pq" name="q" class="grow" maxlength="60" value="${esc(pQ)}" placeholder="Ko‘nikma, kasb yoki ism: Figma, Python, tarjima…"><button class="btn">${icon('search')}Qidirish</button></form>
 ${S.user?`<section class="card" style="margin-bottom:16px"><div class="flex between"><p class="small">${S.pub?'Profilingiz ochiq — boshqalar sizni topa oladi.':'Profilingiz hozir yopiq.'}</p><a class="btn sec sm" href="#/profile">Profilni tahrirlash</a></div></section>`:''}
 <div class="grid">${list.length?list.map(p=>pcard(p)).join(''):`<p class="empty">${pQ?'Hech kim topilmadi.':'Hali ochiq profillar yo‘q. Birinchi bo‘lib profilingizni oching!'}</p>`}</div>`};
addEventListener('hashchange',()=>{if(['people','profile'].includes(route())){pSel=null;if(ME)loadPeople()}});
ACT.psel=d=>{pSel=+d.v;update();scrollTo(0,0)};
ACT.pback=()=>{pSel=null;update()};
ACT.follow=d=>run('fol'+d.v,async()=>{const p=PEOPLE.find(x=>x.id===+d.v);const r=await api('follow',{body:{id:+d.v,on:!p.followed}});Object.assign(p,r);const m=PEOPLE.find(x=>x.me);if(m)m.following+=r.followed?1:-1;say(r.followed?r.name+' kuzatilmoqda':'Kuzatish bekor qilindi')});
document.addEventListener('submit',e=>{const f=e.target,k=f.dataset.form;if(k!=='psearch'&&k!=='pro')return;e.preventDefault();e.stopImmediatePropagation();
 if(k==='psearch'){pQ=f.elements.q.value.trim();pSel=null;PEOPLE=null;update()}
 if(k==='pro'){const d=Object.fromEntries(new FormData(f));S.headline=(d.headline||'').trim();S.bio=(d.bio||'').trim();
  S.skills=[...new Set(d.skills.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean))].slice(0,12);
  S.langs=d.langs.split(/[,;\n]/).map(x=>x.trim()).filter(Boolean).slice(0,6).map(x=>{const m=x.split(/\s*[—–-]\s*|\s*\(/);const lv=LV.find(l=>x.toLowerCase().includes(l.toLowerCase().replace('‘','')))||LV.find(l=>x.includes(l))||'O‘rta';return {name:m[0].replace(/\)$/,'').trim(),level:lv}});
  S.pub=!!f.elements.pub.checked;if(pAva!==undefined){S.avatar=pAva;pAva=undefined}pEdit=false;save();setTimeout(()=>{PEOPLE=null;loadPeople()},1500);toast('Profil saqlandi');update()}},true);
ACT.pedit=()=>{pEdit=!pEdit;pAva=undefined;update();setTimeout(()=>$('#phl')?.focus(),50)};
const _pprof=PAGES.profile;
PAGES.profile=function(){
 if(S.user&&ME&&!PEOPLE){PEOPLE=[];loadPeople()}
 const ed=pEdit?`<section class="card" style="margin-bottom:16px"><h2 style="margin-bottom:12px">Profilni tahrirlash</h2><form data-form="pro" class="form">
 <div><span class="lbl">Profil rasmi</span><div class="flex" style="margin-top:6px;align-items:center">${pav({...meCard(),avatar:pAva??S.avatar})}<label class="btn sec sm" for="pava">${(pAva??S.avatar)?'Rasmni almashtirish':'Rasm yuklash'}</label><input id="pava" type="file" accept="image/*" class="sr">${(pAva??S.avatar)?'<button type="button" class="btn text sm" data-act="avadel">Olib tashlash</button>':''}${pAva!==undefined?'<span class="small muted">saqlanmagan</span>':''}</div></div>
 <div><label for="phl">Sarlavha</label><input id="phl" name="headline" maxlength="80" value="${esc(S.headline)}" placeholder="Masalan: Boshlovchi grafik dizayner"></div>
 <div><label for="pbi">O‘zim haqimda</label><textarea id="pbi" name="bio" rows="3" maxlength="600">${esc(S.bio)}</textarea></div>
 <div><label for="psk">Ko‘nikmalar (vergul bilan)</label><input id="psk" name="skills" maxlength="400" value="${esc((S.skills||[]).join(', '))}" placeholder="Figma, Canva, Excel"></div>
 <div><label for="pla">Tillar (vergul bilan, daraja bilan)</label><input id="pla" name="langs" maxlength="300" value="${esc((S.langs||[]).map(l=>l.name+' — '+l.level).join(', '))}" placeholder="O‘zbek tili — Ona tili, Ingliz tili — O‘rta"><p class="small muted">Darajalar: ${LV.join(', ')}</p></div>
 <label class="choice"><input type="checkbox" name="pub" ${S.pub?'checked':''}><span>Profilim «Mutaxassislar» ro‘yxatida ochiq ko‘rinsin</span></label>
 <div class="flex"><button class="btn">Saqlash</button><button type="button" class="btn text" data-act="pedit">Bekor qilish</button></div></form></section>`:'';
 const top=S.user?`<div style="margin-bottom:16px">${pcard(meCard(),1).replace('<div class="flex" style="margin-top:14px">',`<div class="flex" style="margin-top:14px"><button class="btn sm" data-act="pedit">${pEdit?'Yopish':'Profilni tahrirlash'}</button>${!ME?'<span class="small muted">Boshqalar ko‘rishi uchun hisobga kiring (pastda)</span>':S.pub?'<span class="tag ok">Ochiq profil</span>':'<span class="tag">Yopiq profil</span>'}`)}</div>${ed}`:'';
 return top+_pprof()};
const _shAva=window.shell;
window.shell=function(...a){const h=_shAva.apply(this,a);return S.avatar?h.replace(/<span class="av" aria-hidden="true">[^<]*<\/span>/,`<span class="av img" aria-hidden="true" style="background-image:url('${esc(S.avatar)}')"></span>`):h};
// sahifa yopilsa yoki yangilansa: kutilayotgan saqlashni darhol yuboramiz (keepalive)
const flushState=()=>{if(!pushT||!ME||!ready)return;clearTimeout(pushT);pushT=null;try{fetch('/api/state',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(S),keepalive:true,credentials:'same-origin'})}catch(e){}};
addEventListener('pagehide',flushState);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flushState()});
// suyuq shisha linza foni: barcha sahifalarda doimiy (kam harakat / yuqori kontrast rejimida o‘chadi)
const lensSync=()=>{const L=window.InclusaLens;if(!L)return;L.start()};
new MutationObserver(lensSync).observe(document.getElementById('app'),{childList:true});addEventListener('hashchange',()=>setTimeout(lensSync));setTimeout(lensSync,300);
for(const k of ['skills','langs','pub','headline','bio'])if(!S[k]&&S[k]!==false)S[k]=k==='skills'||k==='langs'?[]:k==='pub'?false:'';

/* ---------- rollar: har bir akkaunt o‘z sahifalarini ko‘radi ---------- */
// learner — mutaxassis; employer — ish beruvchi; mentor; admin; applicant — ariza tasdiqlanishini kutayotgan
const ROLE=()=>!ME?'guest':ME.admin?'admin':ME.role==='employer'?'employer':ME.role==='mentor'?'mentor':(['pending','no'].includes(ME.emp)&&ME.kind)?'applicant':'learner';
const BASE_NAV=NAV.slice(),BASE_PRIM=PRIM.slice();
ICON.logout='M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10';
ICON.inbox='M3 13l3-8h12l3 8v6H3zM3 13h5l1 3h6l1-3h5';
const nv=id=>BASE_NAV.find(n=>n[0]===id);
const ROLE_NAV={
 employer:[['employer','E’lonlar va arizalar','work'],nv('people'),['profile','Profil','user']],
 mentor:[['mentor','Mentorlik so‘rovlari','inbox'],nv('people'),['profile','Profil','user']],
 admin:[['admin','Admin panel','admin'],['adminroles','Arizalar','inbox'],nv('impact'),nv('people'),nv('jobs'),['profile','Profil','user']],
 applicant:[['apply','Ariza holati','inbox'],['profile','Profil','user']]};
const ALLOW={employer:['employer','people','profile','login'],mentor:['mentor','people','profile','login'],admin:['admin','adminroles','impact','people','jobs','profile','login','employer'],applicant:['apply','profile','login']};
const HOME={employer:'employer',mentor:'mentor',admin:'admin',applicant:'apply'};
TITLES.mentor='Mentorlik so‘rovlari';TITLES.apply='Ariza holati';TITLES.register='Ro‘yxatdan o‘tish';TITLES.login='Kirish';TITLES.adminroles='Arizalar';
// hisobga kirgan, lekin holatda ism yo‘q bo‘lsa (masalan, tanishuvdan o‘tmagan admin) — hisobdagi ismni olamiz
const fixName=()=>{if(ME&&!S.user&&ME.name&&route()!=='start'){S.user=ME.name;if(!S.goal)S.goal='';save()}};
const applyRoleNav=()=>{const r=ROLE(),n=ROLE_NAV[r]||[...BASE_NAV,['mentors','Mentorlar','people']].filter((x,i,a)=>x&&a.findIndex(y=>y[0]===x[0])===i);
 NAV.length=0;NAV.push(...n.filter(Boolean));PRIM.length=0;PRIM.push(...(ROLE_NAV[r]?NAV.slice(0,4).map(x=>x[0]):BASE_PRIM))};
const _shRole=window.shell;
window.shell=function(...a){fixName();applyRoleNav();let h=_shRole.apply(this,a);
 h=h.replace('<a class="brand" href="#/">','<a class="brand" href="#/home">');
 // pastdagi «Ish beruvchi rejimi» havolasi o‘rniga: hisobdan chiqish yoki kirish
 h=h.replace(/<a class="emp" href="#\/employer">[^<]*<\/a>/,ME?`<button type="button" class="emp linkb" data-act="logout">${icon('logout')} Chiqish</button>`:`<a class="emp" href="#/login">Kirish / Ro‘yxatdan o‘tish</a>`);
 if(ME)h=h.replace('<button type="button" class="navmore"','<button type="button" class="navout" data-act="logout">'+icon('logout')+'<span>Chiqish</span></button><button type="button" class="navmore"');
 if(ME)h=h.replace('<button class="ib" data-act="bell"',`<button class="ib" data-act="logout" aria-label="Hisobdan chiqish" title="Chiqish">${icon('logout')}</button><button class="ib" data-act="bell"`);
 return h};
// rolga tegishli bo‘lmagan sahifalar o‘z bosh sahifasiga yo‘naltiriladi
const guard=()=>{const r=ROLE(),al=ALLOW[r];if(!al)return;const cur=route();if(!al.includes(cur)){location.hash='#/'+HOME[r]}};
addEventListener('hashchange',guard);
const _home=PAGES.home;
PAGES.home=function(){const r=ROLE();if(HOME[r]){setTimeout(guard);return '<p class="muted">Yuklanmoqda…</p>'}return _home()};
// «Birinchi darsni boshlang» katta yozuvi olib tashlandi
// Bosh sahifa (kirgan mutaxassis): salom → bitta aniq keyingi qadam → tez havolalar → yutuqlar. Bezaksiz, o‘qish oson.
const _home2=PAGES.home;
PAGES.home=function(){const out=_home2();if(!S.user||!out.includes('class="hc"'))return out.replace(/<h2 class="big-h">[\s\S]*?<\/h2>/,'');
 const dir=myDir(),les=dirLesson(dir);if(les&&S.cur!==les.id&&!doneOf(L()))S.cur=les.id;
 const cs=dir?cst(dir):null,cp=cs?.plan,cn=cs?cDone(cs):0;
 const f=!dir?['Birinchi qadam','Yo‘nalishingizni tanlang','O‘zingizga qiziq sohani tanlang — AI ustoz shu bo‘yicha to‘liq kurs o‘tadi','learn','Yo‘nalish tanlash']:cs.cert?['Siz tayyorsiz',`${esc(dir)} bo‘yicha sertifikat olindi`,'Endi mos ish e’lonlariga ariza bering — CV’ingiz tayyor','jobs','Ishlarni ko‘rish']:cp&&cn>=cp.lessons.length?['Oxirgi qadam','Yakuniy imtihon','Imtihondan o‘tsangiz, sertifikat CV’ingizga qo‘shiladi','learn','Imtihonga o‘tish']:[cn?'Davom eting':'Birinchi qadam',cp?`${cn+1}-dars: ${esc(cp.lessons[cn]||'')}`:`${esc(dir)}: AI ustoz kursi`,`AI ustoz bilan ${cn}/${cp?.lessons.length||6} dars tugatildi`,'learn',cn?'Darsni davom ettirish':'Darsni boshlash'],done=S.notif.slice(0,3),first=esc(String(S.user).split(' ')[0]);
 const tile=(r,ic,t,d)=>`<a class="hm-tile" href="#/${r}">${icon(ic)}<span><b>${t}</b><small>${d}</small></span></a>`;
 return `<div class="hm">
 <div class="hm-hi"><h2>Salom, ${first}!</h2><p>${S.goal?`Maqsadingiz: <b>${esc(S.goal)}</b>`:'Bu yerda keyingi qadamingiz va asosiy bo‘limlar turadi.'}</p></div>
 <section class="hm-next" aria-labelledby="hmn"><span class="tag acc">${f[0]}</span><h3 id="hmn">${f[1]}</h3><p>${f[2]}</p><a class="btn lg" href="#/${f[3]}">${f[4]}</a></section>
 ${S.goal?'':`<section class="hm-goal"><p><b>Maqsadingiz hali belgilanmagan.</b> AI bilan 2 daqiqalik suhbatda sizga mos kasb va darslarni tanlaymiz.</p><button type="button" class="btn sec" data-act="goalset">Maqsadni belgilash</button></section>`}
 <h3 class="hm-h">Bo‘limlar</h3>
 <div class="hm-grid">${tile('learn','book','O‘rganish','Qisqa darslar va testlar')}${tile('jobs','work','Buyurtmalar','Ish va buyurtmalar ro‘yxati')}${tile('portfolio','folder','Portfolio','Bajargan ishlaringiz')}${tile('careers','compass','Kasblar','Sizga mos kasblar')}</div>
 <section class="hm-done"><h3>${icon('bookmark')} So‘nggi yutuqlar</h3>${done.length?`<ul>${done.map(n=>`<li>${esc(n.t)}</li>`).join('')}</ul>`:'<p class="muted">Hali yo‘q. Birinchi darsni tugatsangiz, shu yerda ko‘rinadi.</p>'}</section>
 <p class="small muted">Savol bo‘lsa, pastdagi ${icon('spark')} tugma — AI yordamchi.</p></div>`};
// «Maqsadni belgilash»: AI tanishuvni qayta ochadi (ism saqlanadi)
ACT.goalset=()=>{draft={name:S.user,goal:'',interests:S.interests||[],acc:S.acc||[]};step=1;S.user=null;location.hash='#/start'};

// ish beruvchi / mentor: admin bog‘lanishi uchun aloqa — har biri alohida maydonda
const ctFields=(v={})=>`<div><label for="cct">Siz bilan qanday bog‘lanamiz? <span aria-hidden="true">*</span></label><textarea id="cct" name="contact" rows="2" required maxlength="300" placeholder="Masalan: +998 90 123 45 67, Telegram @ism, ism@gmail.com">${esc(v.contact||(v.phone?'+'+v.phone:''))}</textarea><p class="small muted" style="margin-top:4px">Telefon, Telegram yoki email — qaysi biri qulay bo‘lsa, shu yerga yozing. Admin hujjatlarni so‘rash uchun shu orqali bog‘lanadi.</p></div>`;
// aloqa matnidagi telefon, @username va emailni bosiladigan havolaga aylantirish
const linkCt=t=>esc(t).replace(/[\w.+-]+@[\w-]+\.[\w.]+|(?<![\w@])@[A-Za-z0-9_]{4,32}|\+?\d[\d\s()-]{7,}\d/g,m=>m.includes('@')&&!m.startsWith('@')?`<a href="mailto:${m}">${m}</a>`:m.startsWith('@')?`<a href="https://t.me/${m.slice(1)}" target="_blank" rel="noopener">${m}</a>`:`<a href="tel:+${m.replace(/\D/g,'').replace(/^(?=\d{9}$)/,'998')}">${m}</a>`);
/* ---------- yagona kirish / ro‘yxatdan o‘tish ---------- */
let authTab='in',regKind='learner';
const KINDS=[['learner','Mutaxassis','Kasb o‘rganaman, ish va buyurtma qidiraman'],['employer','Ish beruvchi','Mutaxassis qidiraman, e’lon joylayman'],['mentor','Mentor','Tajribam bilan yordam beraman']];
let authEmail='',authMsg='';
const gbox=t=>GCID?`<div class="gsign"><div class="gor small muted"><span>yoki</span></div><div id="gbtn" data-text="${t}"></div></div>`:'';
function authPage(){
 if(ME)return `<div class="card onb"><h2>Siz tizimdasiz</h2><p class="muted">${esc(ME.name)}${ME.email?' · '+esc(ME.email):ME.phone?' · ***'+esc(ME.phone):''}</p><div class="flex" style="margin-top:16px"><a class="btn" href="#/home">Davom etish</a><button class="btn sec" data-act="logout">Chiqish</button></div></div>`;
 const tabs=t=>`<div class="tabs2" role="tablist"><button type="button" role="tab" aria-selected="${t==='in'}" data-act="atab" data-v="in">Kirish</button><button type="button" role="tab" aria-selected="${t==='up'}" data-act="atab" data-v="up">Ro‘yxatdan o‘tish</button></div>`;
 if(authTab==='code')return `<div class="card onb auth"><h2>Emailni tasdiqlang</h2><p class="muted small" style="margin:6px 0 14px"><b>${esc(authEmail)}</b> manziliga 6 xonali kod yubordik. Xat 1–2 daqiqada kelmasa, «Spam» papkasini tekshiring yoki email to‘g‘ri yozilganini qarang.</p>
  <form data-form="vcode" class="form"><div><label for="vc">Tasdiqlash kodi</label><input id="vc" name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="12" placeholder="123456"></div>
  <button class="btn lg">${spin('vcode','Tasdiqlash','Tekshirilmoqda…')}</button><div class="flex between"><button type="button" class="linkb small" data-act="resend" data-v="verify">${spin('resend','Kodni qayta yuborish','Yuborilmoqda…')}</button><button type="button" class="linkb small" data-act="chemail">Email xato? O‘zgartirish</button></div></form></div>`;
 if(authTab==='pending')return `<div class="card onb"><h2>Arizangiz qabul qilindi</h2><p class="muted" style="margin-top:8px">${authMsg||'Hisobingizni admin tekshiradi.'} Tasdiqlangach, <b>${esc(authEmail)}</b> manziliga xat keladi va hisobingiz faollashadi.</p><div class="flex" style="margin-top:14px"><button type="button" class="btn sec" data-act="atab" data-v="in">Kirish sahifasi</button></div></div>`;
 if(authTab==='forgot')return `<div class="card onb auth"><h2>Parolni tiklash</h2><p class="muted small" style="margin:6px 0 14px">Emailingizga tiklash kodi yuboramiz.</p>
  <form data-form="forgot" class="form"><div><label for="fe">Email</label><input id="fe" name="email" type="email" autocomplete="email" required value="${esc(authEmail)}"></div>
  <button class="btn lg">${spin('forgot','Kod yuborish','Yuborilmoqda…')}</button><button type="button" class="linkb small" data-act="atab" data-v="in">Orqaga</button></form></div>`;
 if(authTab==='reset')return `<div class="card onb auth"><h2>Yangi parol</h2><p class="muted small" style="margin:6px 0 14px"><b>${esc(authEmail)}</b> manziliga kod yuborildi (agar bu email ro‘yxatdan o‘tgan bo‘lsa).</p>
  <form data-form="reset" class="form"><div><label for="rc">Kod</label><input id="rc" name="code" inputmode="numeric" autocomplete="one-time-code" required maxlength="12" placeholder="123456"></div>
  <div><label for="rnp">Yangi parol (kamida 6 belgi)</label><input id="rnp" name="password" type="password" autocomplete="new-password" required minlength="6"></div>
  <button class="btn lg">${spin('reset','Parolni saqlash','Saqlanmoqda…')}</button><div class="flex between"><button type="button" class="linkb small" data-act="resend" data-v="reset">${spin('resend','Kodni qayta yuborish','Yuborilmoqda…')}</button><button type="button" class="linkb small" data-act="atab" data-v="in">Orqaga</button></div></form></div>`;
 const up=authTab==='up';
 return `<div class="card onb auth">${tabs(up?'up':'in')}
 ${up?`<form data-form="reg" class="form"><fieldset><legend>Men —</legend><div class="kinds">${KINDS.map(k=>`<label class="kind"><input type="radio" name="kind" value="${k[0]}" ${regKind===k[0]?'checked':''}><span><b>${k[1]}</b><small>${k[2]}</small></span></label>`).join('')}</div></fieldset>
  ${regKind==='employer'?`<div><label for="rco">Kompaniya yoki tashkilot</label><input id="rco" name="co" required maxlength="80"></div>`:''}
  ${regKind!=='learner'?`<div><label for="rab">${regKind==='employer'?'Faoliyatingiz va qanday mutaxassis kerak':'Tajribangiz va qaysi sohada yordam bera olasiz'}</label><textarea id="rab" name="about" rows="3" required maxlength="600"></textarea></div>${ctFields()}<p class="small muted">${regKind==='employer'?'Ish beruvchi':'Mentor'} hisobi admin siz bilan bog‘lanib, hujjatlarni ko‘rgandan keyin tasdiqlanadi. Shu vaqtgacha saytga kirib, ariza holatini kuzatishingiz mumkin.</p>`:'<p class="small muted">Keyin AI siz bilan qisqa suhbat qilib, profilingizni to‘ldiradi. Telefon raqamini keyinroq profilda qo‘shasiz.</p>'}
  <div><label for="rn">Ism va familiya</label><input id="rn" name="name" required maxlength="60" autocomplete="name"></div>
  <div><label for="re">Email</label><input id="re" name="email" type="email" autocomplete="email" required placeholder="ism@gmail.com"></div><div><label for="rw">Parol (kamida 6 belgi)</label><input id="rw" name="password" type="password" autocomplete="new-password" required minlength="6"></div>
  <button class="btn lg">${spin('reg','Ro‘yxatdan o‘tish','Yuborilmoqda…')}</button>${gbox('signup_with')}</form>`
 :`<form data-form="signin" class="form"><div><label for="lp">Email yoki telefon</label><input id="lp" name="login" autocomplete="username" required placeholder="ism@gmail.com"></div>
  <div><label for="lw">Parol</label><input id="lw" name="password" type="password" autocomplete="current-password"></div>
  <button class="btn lg">${spin('signin','Kirish','Kirilmoqda…')}</button>${gbox('signin_with')}
  <div class="flex between"><button type="button" class="linkb small" data-act="atab" data-v="forgot">Parolni unutdingizmi?</button><p class="small muted">Hisobingiz yo‘qmi? <button type="button" class="linkb" data-act="atab" data-v="up">Ro‘yxatdan o‘ting</button></p></div></form>`}</div>`}
PAGES.login=()=>{if(!['in','code','pending','forgot','reset'].includes(authTab))authTab='in';return authPage()};
PAGES.register=()=>{if(!['up','code','pending'].includes(authTab))authTab='up';return authPage()};
ACT.atab=d=>{authTab=d.v;if(d.v==='up'&&route()!=='register')location.hash='#/register';else if(d.v==='in'&&route()!=='login')location.hash='#/login';else update();setTimeout(()=>$({up:'#rn',in:'#lp',forgot:'#fe'}[authTab]||'#vc')?.focus(),40)};
ACT.signup=()=>{authTab='up';location.hash='#/register'};
document.addEventListener('change',e=>{if(e.target.name==='kind'&&e.target.closest('form[data-form=reg]')){const f=e.target.form,keep=Object.fromEntries(new FormData(f));regKind=e.target.value;update();
 for(const k of ['name','email','password','co','about','contact'])if(keep[k]&&document.querySelector(`form[data-form=reg] [name=${k}]`))document.querySelector(`form[data-form=reg] [name=${k}]`).value=keep[k]}});
// kirgandan keyin: holatni olish va o‘z sahifasiga o‘tish
const signedIn=async r=>{ME=r.user;if(r.state)S=mergeState(r.state);else if(S.user){ready=true;CLOUD.push()}ready=true;authTab='in';save();await loadApps();toast('Xush kelibsiz, '+ME.name);
 if(ROLE()==='learner'&&(!S.user||r.new&&!S.goal&&!(S.interests||[]).length)){draft={name:ME.name,goal:'',interests:[],acc:[]};S.user=null;step=1;location.hash='#/start';return}
 location.hash='#/home';setTimeout(guard,50)};
// server javobi: kod kerak / admin tasdig‘i kutilmoqda / kirildi
const authReply=async r=>{if(r.verify){authEmail=r.email;authTab='code';update();setTimeout(()=>$('#vc')?.focus(),40);return}
 if(r.pending){authTab='pending';authMsg=(r.kind==='mentor'?'Mentor':'Ish beruvchi')+' hisobingizni admin tekshiradi.';update();return}
 if(r.user)await signedIn(r)};
const authErr=e=>{if(e.data?.verify){authReply(e.data);toast('Avval emailni tasdiqlang: kod yuborildi');return true}return false};
document.addEventListener('submit',e=>{const f=e.target,k=f.dataset.form;if(!['reg','signin','vcode','forgot','reset'].includes(k))return;e.preventDefault();e.stopImmediatePropagation();const d=Object.fromEntries(new FormData(f));
 if(k==='reg'){const bad=emailTypo(d.email);if(bad){toast(bad,1);$('#re')?.focus();return}lastReg=d}
 if(k==='reg')run('reg',async()=>{const kind=d.kind||'learner';authEmail=(d.email||'').trim().toLowerCase();
  try{await authReply(await api('register',{body:{...d,kind,state:kind==='learner'&&S.user?S:{user:d.name}}}));regKind=kind;toast('Kod emailingizga yuborildi')}
  catch(er){if(er.status===409&&/«Kirish»/.test(er.message||'')){authTab='in';location.hash='#/login';update();setTimeout(()=>{const l=$('#lp'),w=$('#lw');if(l)l.value=authEmail;w?.focus()},60)}throw er}}).then(()=>{
  // xato bo‘lsa yozilgan ma’lumot o‘chmasin
  const f2=$('form[data-form=reg]');if(f2&&lastReg)for(const n of ['name','email','password','co','about','contact']){const el=f2.querySelector(`[name=${n}]`);if(el&&!el.value&&lastReg[n])el.value=lastReg[n]}});
 if(k==='signin')run('signin',async()=>{try{await authReply(await api('login',{body:d}))}catch(er){if(!authErr(er))throw er}});
 if(k==='vcode')run('vcode',async()=>{await authReply(await api('verify',{body:{email:authEmail,code:d.code}}))});
 if(k==='forgot')run('forgot',async()=>{authEmail=(d.email||'').trim().toLowerCase();await api('code',{body:{email:authEmail,kind:'reset'}});authTab='reset';update();setTimeout(()=>$('#rc')?.focus(),40)});
 if(k==='reset')run('reset',async()=>{const r=await api('reset',{body:{email:authEmail,code:d.code,password:d.password}});if(r.user){toast('Parol yangilandi');await signedIn(r)}else{toast(r.error||'Parol yangilandi',1);authTab='in';update()}})},true);
// email domenidagi keng tarqalgan xatolar (gmial.com, gmail.con…)
const MAILFIX={'gmial.com':'gmail.com','gmai.com':'gmail.com','gmal.com':'gmail.com','gamil.com':'gmail.com','gmail.co':'gmail.com','gmail.con':'gmail.com','gmail.cm':'gmail.com','gmail.om':'gmail.com','gmail.ru':'gmail.com','gmail.uz':'gmail.com','gmaill.com':'gmail.com','gnail.com':'gmail.com','gmail.comm':'gmail.com','mail.ry':'mail.ru','mail.r':'mail.ru','yandex.r':'yandex.ru','yandex.ry':'yandex.ru','yahoo.con':'yahoo.com','outlook.con':'outlook.com','hotmail.con':'hotmail.com','icloud.con':'icloud.com'};
const emailTypo=v=>{v=String(v||'').trim().toLowerCase();const m=v.match(/^([^@\s]+)@([^@\s]+)$/);if(!m)return 'Email manzilini to‘g‘ri kiriting (masalan, ism@gmail.com)';
 const fix=MAILFIX[m[2]];if(fix)return `Email xato yozilganga o‘xshaydi: ${m[1]}@${fix} demoqchimisiz?`;if(!/\.[a-z]{2,}$/.test(m[2]))return 'Email oxiri to‘liq emas (masalan, @gmail.com)';return ''};
let lastReg=null;
ACT.chemail=()=>{authTab='up';regKind=lastReg?.kind||regKind;location.hash='#/register';update();setTimeout(()=>{const f=$('form[data-form=reg]');if(f&&lastReg)for(const k of ['name','email','co','about','contact']){const el=f.querySelector(`[name=${k}]`);if(el&&lastReg[k])el.value=lastReg[k]}const e=$('#re');if(e){e.focus();e.select()}},60)};
// kod nusxalanganda bo‘sh joy / tire tushib qolsa — faqat raqamlar qoladi
document.addEventListener('input',e=>{const t=e.target;if(t.id==='vc'||t.id==='rc'){const v=t.value.replace(/\D/g,'').slice(0,6);if(v!==t.value)t.value=v}},true);
ACT.resend=d=>run('resend',async()=>{await api('code',{body:{email:authEmail,kind:d.v}});toast('Kod qayta yuborildi')});
// Google orqali kirish / ro‘yxatdan o‘tish (Google Identity Services)
let gsiP=null;
const gsi=()=>gsiP||(gsiP=new Promise((ok,no)=>{const x=document.createElement('script');x.src='https://accounts.google.com/gsi/client';x.async=true;x.onload=ok;x.onerror=()=>{gsiP=null;no()};document.head.append(x)}));
const gCallback=resp=>run('google',async()=>{const f=$('form[data-form=reg]'),d=f?Object.fromEntries(new FormData(f)):{};
 const kind=f?(d.kind||'learner'):'learner';
 if(kind!=='learner'&&(!d.about||kind==='employer'&&!d.co||!d.contact)){toast('Avval kompaniya, faoliyat va aloqa maydonlarini to‘ldiring, keyin Google tugmasini bosing',1);return}
 try{await authReply(await api('auth/google',{body:{credential:resp.credential,kind,co:d.co||'',about:d.about||'',contact:d.contact||'',state:S.user?S:undefined}}))}
 catch(er){if(er.status===403){authMsg='';toast(er.message,1);return}throw er}});
const gRender=()=>{const el=$('#gbtn');if(!el||el.dataset.done||!GCID)return;el.dataset.done=1;
 gsi().then(()=>{if(!el.isConnected)return;google.accounts.id.initialize({client_id:GCID,callback:gCallback,ux_mode:'popup',auto_select:false});
  google.accounts.id.renderButton(el,{theme:'outline',size:'large',text:el.dataset.text||'continue_with',shape:'pill',width:Math.min(360,el.clientWidth||320),locale:'uz'})}).catch(()=>{el.innerHTML='<p class="small muted">Google tugmasini yuklab bo‘lmadi</p>'})};
new MutationObserver(gRender).observe(document.getElementById('app'),{childList:true,subtree:true});
// parolni ko‘rsatish / yashirish tugmasi (barcha parol maydonlari uchun)
const EYE='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg>';
const pwEnhance=()=>document.querySelectorAll('#app input[type=password]:not([data-pw]),#app input[data-pwshown]:not([data-pw])').forEach(i=>{i.dataset.pw=1;const w=document.createElement('div');w.className='pwrap';i.parentNode.insertBefore(w,i);w.append(i);
 const b=document.createElement('button');b.type='button';b.className='pwbtn';b.setAttribute('aria-label','Parolni ko‘rsatish');b.setAttribute('aria-pressed','false');b.innerHTML=EYE;
 b.onclick=()=>{const on=i.type==='password';i.type=on?'text':'password';b.setAttribute('aria-pressed',String(on));b.setAttribute('aria-label',on?'Parolni yashirish':'Parolni ko‘rsatish');b.classList.toggle('on',on);i.focus()};w.append(b)});
new MutationObserver(pwEnhance).observe(document.getElementById('app'),{childList:true,subtree:true});
// eski «boshlash» sahifasi: hisobsiz bo‘lsa — ro‘yxatdan o‘tish
const _onbR=window.onboarding;
window.onboarding=function(){if(!ME&&step===0){authTab='up';return authPage()}return _onbR()};

/* ---------- ariza holati (ish beruvchi / mentor bo‘lish) ---------- */
PAGES.apply=function(){
 const kind=ME?.kind||'employer',nm=kind==='mentor'?'Mentor':'Ish beruvchi',a=ME?.app||{};
 if(!ME)return authPage();
 if(ME.emp==='pending'&&!apEdit){apPoll();
  const docs=kind==='mentor'?['Diplom yoki sertifikat (bor bo‘lsa)','Ish tajribangizni ko‘rsatuvchi namuna yoki portfolio','Shaxsni tasdiqlovchi hujjat']:['Korxona guvohnomasi yoki STIR','Rahbar yoki vakilning shaxsini tasdiqlovchi hujjat','Qanday mutaxassis kerakligi haqida qisqa ma’lumot'];
    return `<div class="wait">
  <section class="wait-hero" aria-labelledby="wth"><div class="wait-ring" aria-hidden="true"><span></span><span></span>${icon('clock')}</div>
   <h2 id="wth">Arizangiz admin ko‘rib chiqishini kutmoqda</h2>
   <p class="wait-lead">${nm} sifatidagi arizangiz qabul qilindi. Admin siz bilan bog‘lanib, kerakli hujjatlarni so‘raydi va shundan keyin hisobingizni faollashtiradi.</p>
   <p class="wait-note" role="status">Bu sahifani yopsangiz ham bo‘ladi. Tasdiqlansa, emailingizga xat keladi va shu hisobga kirganingizda ${kind==='mentor'?'mentor':'ish beruvchi'} sahifasi ochiladi.</p></section>
  <ol class="wait-steps" aria-label="Ariza bosqichlari">
   <li class="done"><b>Ariza yuborildi</b><small>${a.at?new Date(a.at*1000).toLocaleDateString('uz-UZ'):'Qabul qilindi'}</small></li>
   <li class="now" aria-current="step"><b>Admin siz bilan bog‘lanadi</b><small>Odatda 1–2 ish kuni ichida</small></li>
   <li><b>Hisob tasdiqlanadi</b><small>Emailingizga xabar keladi</small></li></ol>
  <div class="wait-grid">
   <section class="card"><h3>Tayyorlab qo‘ying</h3><ul class="points">${docs.map(x=>`<li>${x}</li>`).join('')}</ul></section>
   <section class="card"><h3>Admin shu aloqalar orqali bog‘lanadi</h3><p class="wait-ct">${a.contact?linkCt(a.contact):(a.phone?linkCt('+'+a.phone):'—')}</p>
    <button class="btn text sm" data-act="apedit">Aloqani o‘zgartirish</button></section></div>
  <div class="flex"><button class="btn sec" data-act="empchk">${spin('empchk','Holatni tekshirish','Tekshirilmoqda…')}</button><button class="btn text" data-act="logout">Chiqish</button></div></div>`}
 const v=ME.emp==='no'||apEdit?a:{};
 return `<div class="card onb"><h2>${ME.emp==='no'?'Arizangiz rad etildi':apEdit?'Arizani yangilash':'Ish beruvchi yoki mentor bo‘lish'}</h2><p class="muted small" style="margin:6px 0 14px">${ME.emp==='no'?'Ma’lumotni aniqlashtirib qayta yuboring. Savol bo‘lsa, admin xatiga javob yozing.':'Admin siz bilan bog‘lanib, hujjatlarni ko‘rgach tasdiqlaydi.'}</p>
 <form data-form="empapply" class="form"><div><label for="ek">Kim sifatida</label><select id="ek" name="kind"><option value="employer" ${kind==='employer'?'selected':''}>Ish beruvchi</option><option value="mentor" ${kind==='mentor'?'selected':''}>Mentor</option></select></div>
 <div><label for="eco">Kompaniya (ish beruvchi uchun)</label><input id="eco" name="co" maxlength="80" value="${esc(v.co&&v.co!=='Mentor'?v.co:'')}"></div><div><label for="eab">Faoliyat yoki tajriba</label><textarea id="eab" name="about" rows="3" required maxlength="600">${esc(v.about||'')}</textarea></div>
 ${ctFields(v)}
 <div class="flex"><button class="btn">${spin('empapply','Ariza yuborish','Yuborilmoqda…')}</button>${apEdit?'<button type="button" class="btn text" data-act="apcancel">Bekor qilish</button>':''}</div></form></div>`};
let apEdit=false,apT=0;
ACT.apedit=()=>{apEdit=true};
ACT.apcancel=()=>{apEdit=false;api('me').then(r=>{if(r.user){ME=r.user;update()}})};
// kutish sahifasida holat har 30 soniyada o‘zi tekshiriladi
function apPoll(){if(apT)return;apT=setInterval(async()=>{if(route()!=='apply'||!ME||ME.emp!=='pending'){clearInterval(apT);apT=0;return}
 try{const r=await api('me');if(r.user&&r.user.emp!=='pending'){ME=r.user;clearInterval(apT);apT=0;toast(ME.emp==='ok'?'Hisobingiz tasdiqlandi!':'Arizangiz bo‘yicha qaror chiqdi');location.hash='#/home';setTimeout(guard,50)}}catch(e){}},30000)}
document.addEventListener('submit',e=>{const f=e.target;if(f.dataset.form!=='empapply'||!f.elements.kind)return;e.preventDefault();e.stopImmediatePropagation();
 const d=Object.fromEntries(new FormData(f));run('empapply',async()=>{const r=await api('employer/apply',{body:d});ME=r.user||{...ME,emp:r.emp,kind:r.kind};apEdit=false;toast('Ariza yuborildi');location.hash='#/apply';update()})},true);
const _empR=window.employer;
window.employer=function(){const r=ROLE();if(r==='employer'||r==='admin')return _empR();if(!ME)return authPage();return PAGES.apply()};
ACT.empchk=()=>run('empchk',async()=>{const r=await api('me');if(r.user)ME=r.user;toast(ROLE()==='applicant'?(ME.emp==='no'?'Ariza rad etildi':'Hali ko‘rib chiqilmoqda'):'Tasdiqlandi!');location.hash='#/home';setTimeout(guard,50)});

/* ---------- mentor sahifasi va o‘quvchi uchun mentorlar ---------- */
let INBOX=null,MENT=null;
const loadInbox=()=>api('mentor/inbox').then(r=>{INBOX=r.items;if(['mentor','mentors'].includes(route()))update()}).catch(()=>{INBOX=[]});
PAGES.mentor=function(){
 if(ROLE()!=='mentor')return '<div class="card onb"><h2>Faqat mentorlar uchun</h2></div>';
 if(!INBOX){loadInbox();return '<p class="muted">Yuklanmoqda…</p>'}
 return head(`${INBOX.filter(x=>!x.reply).length} ta javobsiz so‘rov`,`<button class="btn sec sm" data-act="inboxref">Yangilash</button>`)+`<div class="stack">${INBOX.length?INBOX.map(x=>`<section class="card"><div class="flex between"><b>${esc(x.who)}</b><span class="small muted">${dt(x.created)}</span></div><p style="margin-top:8px">${esc(x.msg||'(xabarsiz so‘rov)')}</p>
  ${x.reply?`<div class="simp"><p class="eyebrow">Sizning javobingiz</p><p>${esc(x.reply)}</p></div>`:`<form data-form="mreply" data-id="${x.id}" class="form" style="margin-top:10px"><label class="sr" for="mr${x.id}">Javob</label><textarea id="mr${x.id}" name="reply" rows="3" required maxlength="1200" placeholder="Javobingiz yoki uchrashuv taklifi"></textarea><div><button class="btn sm">${spin('mr'+x.id,'Javob yuborish','…')}</button></div></form>`}</section>`).join(''):'<p class="empty">Hali so‘rov yo‘q. O‘quvchilar «Mentorlar» bo‘limidan sizga yozadi.</p>'}</div>`};
ACT.inboxref=()=>{INBOX=null;update()};
document.addEventListener('submit',e=>{const f=e.target;if(f.dataset.form!=='mreply')return;e.preventDefault();e.stopImmediatePropagation();
 run('mr'+f.dataset.id,async()=>{await api('mentor/reply',{body:{id:+f.dataset.id,reply:f.elements.reply.value}});INBOX=null;toast('Javob yuborildi')})},true);
const _mentPage=PAGES.mentors;
PAGES.mentors=function(){
 if(!MENT){api('mentors').then(r=>{MENT=r.mentors;if(route()==='mentors')update()}).catch(()=>{MENT=[]});}
 if(ME&&!INBOX)loadInbox();
 const rest=_mentPage().replace(_mentors(),'');
 const list=MENT?MENT.length?`<div class="grid">${MENT.map(m=>`<article class="card"><h3>${esc(m.name)}</h3><p class="small muted">${esc(m.headline||'INCLUSA mentori')}</p>${m.skills.length?`<div class="chips pskills">${m.skills.map(s=>`<span class="tag">${esc(s)}</span>`).join('')}</div>`:''}
  ${ME?`<form data-form="mreq" data-m="${m.id}" class="form" style="margin-top:10px"><label class="sr" for="mq${m.id}">Xabar</label><textarea id="mq${m.id}" name="msg" rows="2" maxlength="600" required placeholder="Qaysi mavzuda yordam kerak?"></textarea><div><button class="btn sm">${spin('mq'+m.id,'So‘rov yuborish','…')}</button></div></form>`:`<a class="btn sm sec" href="#/login" style="margin-top:10px">So‘rov uchun kiring</a>`}</article>`).join('')}</div>`:'<p class="empty">Hali tasdiqlangan mentor yo‘q.</p>':'<p class="muted">Yuklanmoqda…</p>';
 const mine=INBOX&&INBOX.length?`<section class="card" style="margin-top:16px"><h2>Mening so‘rovlarim</h2><ul class="list" style="margin-top:10px">${INBOX.map(x=>`<li><b>${esc(x.who)}</b> <span class="small muted">${dt(x.created)}</span><p class="small">${esc(x.msg)}</p>${x.reply?`<div class="simp"><p class="eyebrow">Mentor javobi</p><p>${esc(x.reply)}</p></div>`:'<span class="tag">Javob kutilmoqda</span>'}</li>`).join('')}</ul></section>`:'';
 return head('Tasdiqlangan mentorlar — tajribali mutaxassislar.')+list+mine+rest};
document.addEventListener('submit',e=>{const f=e.target;if(f.dataset.form!=='mreq')return;e.preventDefault();e.stopImmediatePropagation();
 run('mq'+f.dataset.m,async()=>{await api('mentor',{body:{mentor:f.dataset.m,msg:f.elements.msg.value}});INBOX=null;toast('So‘rov yuborildi')})},true);

/* ---------- admin: arizalar va rollar ---------- */
const RL={learner:'Mutaxassis',employer:'Ish beruvchi',mentor:'Mentor'};
// yon paneldagi kartochka: admin / ish beruvchi / mentor uchun daraja emas, rol ko‘rinadi
window.roleLabel=()=>!ME?'':ME.admin?'Admin':ME.emp==='pending'?'Tasdiq kutilmoqda':ME.role==='employer'?'Ish beruvchi':ME.role==='mentor'?'Mentor':'';
PAGES.adminroles=function(){if(!ME?.admin)return PAGES.admin();if(!ADM)loadAdm();return admCard()};
const _admP=PAGES.admin;
PAGES.admin=function(){let h=_admP();if(!ME?.admin||!AUS)return h;
 // har bir foydalanuvchi uchun rol tanlash
 for(const x of AUS){if(x.admin)continue;
  h=h.replace(new RegExp(`(<p class="small muted">#${x.id} ·[^<]*</p></div>)`),`$1<label class="sr" for="rl${x.id}">${esc(x.name)} roli</label><select id="rl${x.id}" data-role="${x.id}" style="width:auto">${Object.entries(RL).map(([k,v])=>`<option value="${k}" ${x.role===k?'selected':''}>${v}</option>`).join('')}</select>`)}
 return h.replace(/<span class="tag(?: ok)?">(Ish beruvchi ✓|Ariza kutilmoqda|Rad etilgan)<\/span>/g,'')};
document.addEventListener('change',e=>{const t=e.target;if(!t.dataset.role)return;
 api('admin/role',{body:{id:+t.dataset.role,role:t.value}}).then(()=>{toast('Rol o‘zgartirildi: '+RL[t.value]);AUS=null;ADM=null;update()}).catch(fail)});
// bosh sahifadagi tugmalar yagona ro‘yxatdan o‘tishga olib boradi
const _land3=window.landing;
window.landing=function(){return _land3().replaceAll('href="#/start"','href="#/register"').replace(/<a class="btn sec lg" href="#\/employer">Buyurtma berish<\/a>/g,'<button type="button" class="btn sec lg" data-act="regas" data-v="employer">Buyurtma berish</button>')};
ACT.regas=d=>{regKind=d.v;authTab='up';location.hash='#/register'};
// profil: ish beruvchi yoki mentor bo‘lish uchun ariza
const _profR=PAGES.profile;
PAGES.profile=function(){const h=_profR();return ROLE()==='learner'?h.replace('<button class="btn sec sm" data-act="logout" style="margin-top:12px">Chiqish</button>','<div class="flex" style="margin-top:12px"><a class="btn sec sm" href="#/apply">Ish beruvchi yoki mentor bo‘lish</a><button class="btn sec sm" data-act="logout">Chiqish</button></div>'):h};
// profil: telefon raqami (ro‘yxatdan o‘tishda so‘ralmaydi, shu yerda qo‘shiladi)
const _profPh=PAGES.profile;
PAGES.profile=function(){const h=_profPh();if(!ME)return h;
 const card=`<section class="card" style="margin-bottom:16px"><h2 style="margin-bottom:8px">Aloqa ma’lumotlari</h2>${ME.email?`<p class="small">Email: <b>${esc(ME.email)}</b></p>`:''}
 <form data-form="phone" class="form" style="margin-top:10px"><div><label for="pph">Telefon raqam</label><input id="pph" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="90 123 45 67" value="${ME.phone?'***'+esc(ME.phone):''}"></div>
 <p class="small muted">${ME.phone?'Raqam saqlangan. Almashtirish uchun yangisini kiriting.':'Raqam ish beruvchilar va mentorlar siz bilan bog‘lanishi uchun kerak bo‘ladi.'}</p><div><button class="btn sm">${spin('phone','Saqlash','Saqlanmoqda…')}</button></div></form></section>`;
 return card+h};
document.addEventListener('submit',e=>{const f=e.target;if(f.dataset.form!=='phone')return;e.preventDefault();e.stopImmediatePropagation();
 const v=f.elements.phone.value.trim();if(v.startsWith('***')){toast('Yangi raqamni kiriting',1);return}
 run('phone',async()=>{const r=await api('profile/phone',{body:{phone:v}});ME=r.user;toast(v?'Telefon raqam saqlandi':'Telefon raqam o‘chirildi')})},true);
/* ---------- AI USTOZ: yo‘nalish bo‘yicha to‘liq kurs (mentorlar o‘rniga) ---------- */
// Holat: S.course[yo‘nalish] = {plan:{title,lessons}, cur, read:{i:[bo‘lim]}, quiz:{i:%}, task:{i:baho}, done:{i:1}, exam:%, cert:vaqt}
const CPLAN={},CLES={},CEXAM={},CLOAD={},CERR={},CRES={};
const cst=a=>{S.course=S.course&&typeof S.course==='object'?S.course:{};return S.course[a]||(S.course[a]={cur:0,read:{},quiz:{},task:{},done:{}})};
const cLoad=(key,fn)=>{if(CLOAD[key])return;CLOAD[key]=1;delete CERR[key];fn().catch(e=>{CERR[key]=e.message||'Xato'}).finally(()=>{delete CLOAD[key];if(['learn','home'].includes(route()))update()})};
const needPlan=a=>cLoad('p:'+a,async()=>{const p=await api('course/plan',{body:{area:a}});CPLAN[a]=p;const st=cst(a);st.plan={title:p.title,lessons:p.lessons.map(l=>l.title)};save()});
const needLes=(a,i)=>cLoad(`l:${a}:${i}`,async()=>{CLES[a+':'+i]=await api('course/lesson',{body:{area:a,i}})});
const needExam=a=>cLoad('e:'+a,async()=>{CEXAM[a]=await api('course/exam',{body:{area:a}})});
const cDone=st=>Object.keys(st.done||{}).length;
const cUnlocked=(st,i)=>i===0||!!st.done[i-1]||!!st.done[i];
const cWait=t=>`<div class="cwait" role="status"><span class="spin" aria-hidden="true"></span><p>${t}</p><p class="small muted">Birinchi marta bir necha soniya oladi, keyin dars darhol ochiladi.</p></div>`;
const cErr=(k,retry)=>CERR[k]?`<div class="card"><p style="color:var(--warn)">${esc(CERR[k])}</p><button class="btn sm" data-act="cretry" data-v="${esc(retry)}">Qayta urinish</button></div>`:'';
const para=t=>esc(t).split(/\n+/).map(x=>`<p>${x}</p>`).join('');
// o‘zbekcha ovoz: serverdagi edge-tts (brauzerlarda o‘zbek ovozi yo‘q)
let cAudio=null,cAudioBtn=null;
async function ttsPlay(text,btn){
 if(cAudio){cAudio.pause();const was=cAudioBtn;cAudio=null;cAudioBtn&&(cAudioBtn.textContent='Tinglash');if(was===btn)return}
 try{btn&&(btn.textContent='Yuklanmoqda…');const r=await fetch('/api/tts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({text})});
  if(!r.ok)throw 0;const a=new Audio(URL.createObjectURL(await r.blob()));cAudio=a;cAudioBtn=btn;btn&&(btn.textContent='To‘xtatish');
  a.onended=()=>{if(cAudio===a){cAudio=null;btn&&(btn.textContent='Tinglash')}};await a.play()}
 catch(e){btn&&(btn.textContent='Tinglash');speak(text)}}
function courseView(){
 const dir=myDir();
 if(!dir)return dirBar('')+`<section class="card onb"><h2>Yo‘nalishingizni tanlang</h2><p class="muted" style="margin-top:8px">Tanlagan yo‘nalishingiz bo‘yicha AI ustoz sizga noldan boshlab 6 ta darslik to‘liq kurs o‘tadi: tushuntirish, misollar, amaliy topshiriq, test va yakuniy imtihon. Oxirida sertifikat CV’ingizga qo‘shiladi.</p></section>`;
 const st=cst(dir),P=CPLAN[dir];
 if(!P){needPlan(dir);return dirBar(dir)+(cErr('p:'+dir,'p')||cWait('AI ustoz kurs rejasini tayyorlamoqda…'))}
 const n=P.lessons.length,dn=cDone(st),allDone=dn>=n;
 if(st.cur==null||(st.cur!=='exam'&&!cUnlocked(st,st.cur)))st.cur=0;
 const list=`<ol class="clist" aria-label="Kurs darslari">${P.lessons.map((l,i)=>{const ok=st.done[i],open=cUnlocked(st,i),cur=st.cur===i;
  return `<li><button type="button" class="${cur?'cur':''} ${ok?'ok':''}" data-act="cles" data-v="${i}" ${open?'':'disabled'} aria-current="${cur?'step':'false'}"><span class="n" aria-hidden="true">${ok?'✓':open?i+1:'🔒'}</span><span>${esc(l.title)}${open?'':'<small>Oldingi darsni tugating</small>'}</span></button></li>`}).join('')}
  <li><button type="button" class="${st.cur==='exam'?'cur':''} ${st.cert?'ok':''}" data-act="cles" data-v="exam" ${allDone?'':'disabled'}><span class="n" aria-hidden="true">${st.cert?'✓':'★'}</span><span>Yakuniy imtihon${allDone?'':'<small>Hamma darslardan keyin</small>'}</span></button></li></ol>`;
 const head=`<header class="chead"><p class="area">${esc(dir)} · AI ustoz kursi</p><h2 class="ltitle">${esc(P.title)}</h2><p class="muted">${esc(P.intro)}</p>
  <div class="cprog" role="progressbar" aria-label="Kurs jarayoni" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${dn}"><i style="width:${Math.round(dn/n*100)}%"></i></div><p class="small muted">${dn} / ${n} dars tugatildi${st.cert?' · sertifikat olindi':''}</p></header>`;
 return dirBar(dir)+head+list+(st.cert&&st.cur==='exam'?certView(dir,P,st):st.cur==='exam'?examView(dir,st):lessonView(dir,st,st.cur))}
function lessonView(a,st,i){
 const L=CLES[a+':'+i];
 if(!L){needLes(a,i);return cErr(`l:${a}:${i}`,'l')||cWait(`AI ustoz ${i+1}-darsni tayyorlamoqda…`)}
 const rd=st.read[i]||[],allRead=L.sections.every((x,k)=>rd.includes(k)),res=CRES[a+':'+i],tk=st.task[i],v=(window.LVIDEOS?._areas||{})[a]||null;
 return `<article class="lesson" aria-labelledby="clt">
 <div class="cimg"><img src="${esc(L.img)}" alt="${esc(L.title)} — dars uchun rasm" loading="lazy" onerror="this.parentNode.remove()"></div>
 <h3 id="clt" class="ctitle">${i+1}-dars. ${esc(L.title)}</h3><p class="cgoal"><b>Maqsad:</b> ${esc(L.goal)}</p>${para(L.intro)}
 ${v?`<details class="card cvid" ${i===0?'open':''}><summary>${icon('play')} Video dars (YouTube’dan demo): ${esc(v.title||'')}</summary><div class="player"><iframe src="https://www.youtube-nocookie.com/embed/${v.id}" title="${esc(a)} bo‘yicha demo video" allow="encrypted-media; picture-in-picture; fullscreen" allowfullscreen loading="lazy" referrerpolicy="strict-origin-when-cross-origin"></iframe></div>${DEMO}<p class="small muted">Muallif: ${esc(v.author||'')} · <a href="https://www.youtube.com/watch?v=${v.id}" target="_blank" rel="noopener">YouTube’da ochish</a></p></details>`:''}
 <ol class="secs csecs">${L.sections.map((x,k)=>{const r=rd.includes(k),sk=a+':'+i+':'+k,sim=(S.simp||{})[sk];return `<li class="${r?'read':''}"><h4><span class="n" aria-hidden="true">${r?'✓':k+1}</span>${esc(x.t)}</h4>${para(x.x)}
  ${x.ex?`<div class="cex"><b>Misol:</b> ${esc(x.ex)}</div>`:''}${x.key?`<p class="ckey">${icon('check')} ${esc(x.key)}</p>`:''}
  ${sim?`<div class="simp" role="region" aria-label="Soddalashtirilgan"><p class="eyebrow">Sodda tilda · AI</p><p>${esc(sim.text).replace(/\n/g,'<br>')}</p></div>`:''}
  <div class="flex"><button class="btn sm" data-act="cread" data-v="${k}" ${r?'disabled':''}>${r?'✓ O‘qildi':'O‘qib bo‘ldim'}</button><button type="button" class="btn sec sm" data-act="ctts" data-v="${k}">Tinglash</button><button class="btn sec sm" data-act="csimp" data-v="${k}" ${busy['cs'+sk]?'disabled':''}>${busy['cs'+sk]?'…':'Soddaroq tushuntir'}</button><button class="btn text sm" data-act="cask" data-v="${k}">AI ustozdan so‘rash</button></div></li>`}).join('')}</ol>
 ${L.terms?.length?`<section class="card cterms"><h4>Atamalar lug‘ati</h4><dl>${L.terms.map(t=>`<div><dt>${esc(t.w)}</dt><dd>${esc(t.m)}</dd></div>`).join('')}</dl></section>`:''}
 ${L.task?.title?`<section class="card ctask"><h4>${icon('pen')} Amaliy topshiriq: ${esc(L.task.title)}</h4>${para(L.task.brief)}${L.task.steps?.length?`<ol>${L.task.steps.map(x=>`<li>${esc(x)}</li>`).join('')}</ol>`:''}${L.task.criteria?.length?`<p class="small"><b>Baholash mezonlari:</b> ${L.task.criteria.map(esc).join('; ')}</p>`:''}
  <form data-form="ctask" class="form"><div><label for="ctx">Ishingiz haqida yozing (nima qildingiz, qanday natija)</label><textarea id="ctx" name="text" rows="4" maxlength="4000" required>${esc(tk?.text||'')}</textarea></div><div><label for="cturl">Havola (ixtiyoriy: Canva, Google Drive va h.k.)</label><input id="cturl" name="url" type="url" placeholder="https://" value="${esc(tk?.url||'')}"></div><div><button class="btn sec">${spin('ctask','AI ustozga tekshirtirish','AI tekshirmoqda…')}</button></div></form>
  ${tk?.score!=null?`<div class="match"><span class="tag ${tk.score>=70?'ok':''}">AI baho: ${+tk.score}/100 · ${esc(tk.verdict||'')}</span>${tk.good?.length?`<p class="small"><b>Yaxshi:</b> ${tk.good.map(esc).join('; ')}</p>`:''}${tk.fix?.length?`<p class="small"><b>Tuzating:</b> ${tk.fix.map(esc).join('; ')}</p>`:''}${tk.next?`<p class="small muted">${esc(tk.next)}</p>`:''}</div>`:''}</section>`:''}
 <section class="card cquiz" aria-labelledby="cqh"><h4 id="cqh">Dars testi</h4>${allRead||st.done[i]?quizForm('cquiz',L.quiz,res,st.done[i]?`Dars tugatilgan · natija ${st.quiz[i]}%`:''):`<p class="muted">Test barcha bo‘limlarni o‘qib bo‘lgach ochiladi (${rd.length}/${L.sections.length}).</p>`}
  ${st.done[i]&&i<CPLAN[a].lessons.length-1?`<button class="btn" data-act="cles" data-v="${i+1}">Keyingi dars ${icon('play')}</button>`:st.done[i]?`<button class="btn" data-act="cles" data-v="exam">Yakuniy imtihonga o‘tish</button>`:''}</section>

 </article>`}
const quizForm=(kind,qs,res,doneMsg)=>`<form data-form="${kind}" class="form">${qs.map((q,k)=>{const r=res?.res?.[k];return `<fieldset class="cq ${r?(r.ok?'right':'wrong'):''}"><legend>${k+1}. ${esc(q.q)}</legend>${q.o.map((o,j)=>`<label class="choice"><input type="radio" name="q${k}" value="${j}" required ${res?.ans?.[k]===j?'checked':''}><span>${esc(o)}</span></label>`).join('')}${r?`<p class="small">${r.ok?'✓ To‘g‘ri.':`✗ To‘g‘ri javob: <b>${esc(q.o[r.a]||'')}</b>.`} ${esc(r.why||'')}</p>`:''}</fieldset>`}).join('')}
 ${res?`<p class="cscore ${res.pass?'ok':''}" role="status">Natija: ${res.pct}% — ${res.pass?'o‘tdingiz!':'o‘tish uchun kamida 70% kerak. Xatolarni o‘qib, qayta urinib ko‘ring.'}</p>`:doneMsg?`<p class="small muted">${doneMsg}</p>`:''}
 <div><button class="btn">${spin(kind,res&&!res.pass?'Qayta topshirish':'Javoblarni tekshirish','Tekshirilmoqda…')}</button></div></form>`;
function examView(a,st){
 const E=CEXAM[a];if(!E){needExam(a);return cErr('e:'+a,'e')||cWait('AI ustoz yakuniy imtihonni tayyorlamoqda…')}
 return `<section class="card cexam"><h3>Yakuniy imtihon</h3><p class="muted">Butun kurs bo‘yicha 10 ta savol. 70% va undan yuqori natija bilan sertifikat olasiz — u avtomatik CV’ingizga qo‘shiladi.</p>${quizForm('cexam',E.quiz,CRES[a+':exam'],'')}</section>`}
function certView(a,P,st){
 return `<section class="cert" aria-label="Sertifikat"><p class="cert-k">INCLUSA · AI ustoz</p><h3>Sertifikat</h3><p class="cert-n">${esc(S.user||ME?.name||'')}</p><p>«${esc(P.title)}» kursini muvaffaqiyatli tugatdi</p><p class="cert-s">Yakuniy imtihon: <b>${+st.exam}%</b> · ${new Date(st.cert).toLocaleDateString('uz-UZ')}</p></section>
 <div class="flex" style="margin-top:14px"><a class="btn" href="#/jobs">Ish e’lonlarini ko‘rish</a><button class="btn sec" data-act="mycv">CV’ni ko‘rish</button></div>`}
ACT.cles=d=>{const a=myDir(),st=cst(a);if(d.v==='exam'){if(cDone(st)>=(CPLAN[a]?.lessons.length||6))st.cur='exam'}else if(cUnlocked(st,+d.v))st.cur=+d.v;save();CLOUD.push();setTimeout(()=>{$('#clt')?.focus();$('.chead')?.scrollIntoView({block:'start'})},60)};
ACT.cretry=d=>{update()};
ACT.cread=d=>{const a=myDir(),st=cst(a),i=st.cur,r=st.read[i]||(st.read[i]=[]);if(!r.includes(+d.v))r.push(+d.v);window.CLOUD?.track('lesson');save();CLOUD.push();
 const L=CLES[a+':'+i];if(L&&L.sections.every((x,k)=>r.includes(k)))setTimeout(()=>{$('#cqh')?.scrollIntoView({block:'start',behavior:'smooth'});toast('Barcha bo‘limlar o‘qildi — endi testni ishlang')},80)};
ACT.ctts=d=>{const a=myDir(),st=cst(a),L=CLES[a+':'+st.cur],x=L?.sections[+d.v];if(!x)return;const btn=document.querySelector(`[data-act=ctts][data-v="${d.v}"]`);ttsPlay(`${x.t}. ${x.x} Misol: ${x.ex||''}`,btn)};
ACT.csimp=d=>{const a=myDir(),st=cst(a),L=CLES[a+':'+st.cur],x=L?.sections[+d.v];if(!x)return;const sk=a+':'+st.cur+':'+d.v;
 run('cs'+sk,async()=>{const r=await api('ai/simplify',{body:{text:x.t+'. '+x.x,mode:'easy',lang:lc()}});(S.simp||(S.simp={}))[sk]=r;say(r.text)})};
ACT.cask=d=>{const a=myDir(),st=cst(a),x=CLES[a+':'+st.cur]?.sections[+d.v];const q=$('#coq');if(q&&x){q.value=`«${x.t}» bo‘limini yana tushuntirib bering`;q.focus();q.scrollIntoView({block:'center'})}};
const ansOf=(f,n)=>Array.from({length:n},(x,k)=>{const v=f.querySelector(`input[name=q${k}]:checked`);return v?+v.value:null});
document.addEventListener('submit',e=>{const f=e.target,k=f.dataset.form;if(!['cquiz','cexam','ctask','coach'].includes(k))return;e.preventDefault();e.stopImmediatePropagation();
 const a=myDir(),st=cst(a),i=st.cur;
 if(k==='cquiz'){const L=CLES[a+':'+i];if(!L)return;const ans=ansOf(f,L.quiz.length);
  run('cquiz',async()=>{const r=await api('course/check',{body:{area:a,i,answers:ans}});CRES[a+':'+i]={...r,ans};
   if(r.pass&&!st.done[i]){st.done[i]=1;st.quiz[i]=r.pct;notify(`${i+1}-dars tugatildi: ${L.title} (${r.pct}%)`);toast('Tabriklaymiz! Dars tugatildi')}else if(r.pass){st.quiz[i]=Math.max(st.quiz[i]||0,r.pct)}
   save();CLOUD.push();say(`Natija ${r.pct} foiz`)})}
 if(k==='cexam'){const E=CEXAM[a];if(!E)return;const ans=ansOf(f,E.quiz.length);
  run('cexam',async()=>{const r=await api('course/check',{body:{area:a,exam:true,answers:ans}});CRES[a+':exam']={...r,ans};
   if(r.pass){st.exam=r.pct;st.cert=Date.now();notify(`Sertifikat: ${CPLAN[a]?.title||a} (${r.pct}%)`);toast('Tabriklaymiz! Sertifikat olindi va CV’ga qo‘shildi')}
   save();CLOUD.push();say(`Imtihon natijasi ${r.pct} foiz`)})}
 if(k==='ctask'){const L=CLES[a+':'+i];if(!L)return;const dd=Object.fromEntries(new FormData(f));
  run('ctask',async()=>{const r=await api('ai/review',{body:{title:L.task.title,brief:L.task.brief,criteria:L.task.criteria,text:dd.text,url:safeUrl(dd.url)||'',lang:lc()}});
   st.task[i]={...r,text:dd.text,url:safeUrl(dd.url)||''};save();CLOUD.push();say(`AI baho ${r.score}`)})}
 if(k==='coach'){const q=(f.elements.q.value||'').trim();if(q)coachAsk(q)}},true);
// o‘ng ustun: AI ustoz bilan suhbat (dars bo‘yicha)
const coachKey=()=>{const a=myDir(),st=cst(a);return a+':'+(st.cur==='exam'?'exam':st.cur)};
const coachLog=()=>{S.coach=S.coach&&typeof S.coach==='object'?S.coach:{};return S.coach[coachKey()]||(S.coach[coachKey()]=[])};
async function coachAsk(q){const a=myDir(),st=cst(a),log=coachLog();if(busy.coach)return;log.push({me:1,t:q});
 await run('coach',async()=>{const r=await api('ai/coach',{body:{area:a,i:st.cur==='exam'?0:st.cur,q,history:log.slice(-9,-1),lang:lc()}});log.push({t:r.a+(r.check?`\n\nTekshirib ko‘ramiz: ${r.check}`:''),fu:r.followup});say('AI ustoz: '+r.a);if(S.prefs.tts)ttsPlay(r.a)});
 S.coach[coachKey()]=log.slice(-16);save();setTimeout(()=>{const l=$('.clog');if(l)l.scrollTop=l.scrollHeight;$('#coq')?.focus()},40)}
ACT.coachq=d=>coachAsk(d.v);
ACT.coachmic=()=>voice(x=>coachAsk(x));
ACT.coachtts=d=>{const m=coachLog()[+d.v];if(m)ttsPlay(m.t,document.querySelector(`[data-act=coachtts][data-v="${d.v}"]`))};
function coachView(){const a=myDir();if(!a)return '';const log=coachLog(),last=log[log.length-1],chips=busy.coach?[]:last&&!last.me?(last.fu||[]):['Bu darsni qisqacha tushuntiring','Amaliy misol keltiring','Topshiriqni qanday bajaraman?'];
 return `<section class="card coach" aria-labelledby="coh"><h2 id="coh" class="flex" style="gap:8px">${icon('spark')} AI ustoz</h2><p class="small muted">Dars bo‘yicha istalgan savolni bering — tushuntiradi, misol keltiradi va tushunganingizni tekshiradi.</p>
 <div class="clog" aria-live="polite">${log.length?'':`<div class="msg"><p>Salom${S.user?', '+esc(String(S.user).split(' ')[0]):''}! Men sizning AI ustozingizman. Tushunmagan joyingizni so‘rang.</p></div>`}${log.map((m,k)=>`<div class="msg${m.me?' me':''}">${para(m.t)}${m.me?'':`<button type="button" class="btn text sm" data-act="coachtts" data-v="${k}">Tinglash</button>`}</div>`).join('')}${busy.coach?'<div class="msg"><p><span class="spin" aria-hidden="true"></span> O‘ylayapman…</p></div>':''}</div>
 ${chips.length?`<div class="chips">${chips.map(c=>`<button type="button" class="btn sec sm" data-act="coachq" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>`:''}
 <form data-form="coach" class="console"><label class="sr" for="coq">Savolingiz</label><input id="coq" name="q" class="grow" maxlength="800" autocomplete="off" placeholder="Savolingizni yozing yoki ayting" ${busy.coach?'disabled':''}><button type="button" class="mic${recOn?' rec':''}" data-act="coachmic" aria-label="Ovoz bilan so‘rash">${icon('mic')}</button><button class="btn" ${busy.coach?'disabled':''}>So‘rash</button></form><p class="small muted" style="margin-top:10px">Jonli maslahat kerakmi? <a href="#/mentors">Mentor toping</a></p></section>`}
window.learn=PAGES.learn=courseView;
consoleBar=function(r){return r==='learn'?'':_cbar(r)};
tutor=function(){return coachView()};
TITLES.learn='AI ustoz bilan o‘rganish';
// yo‘nalish almashsa — o‘sha kurs ochiladi
document.addEventListener('change',e=>{if(e.target.matches('[data-dir]'))setTimeout(()=>{const a=myDir();if(a)needPlan(a)},0)},true);
// ball (SkillScore) va CV uchun kurs natijalari
window.courseItems=()=>{let les=0,q=0,cert=0;for(const a in (S.course||{})){const st=S.course[a];les+=cDone(st);q+=Object.values(st.quiz||{}).reduce((x,y)=>x+Math.round((+y||0)/25),0);if(st.cert)cert++}
 // boshlang‘ich kurs to‘liq tugasa ~74 ball («Rivojlanayotgan») — darhol «Ekspert» bo‘lib qolmasin
 return [['AI ustoz darslari',les*5,`${les} ta tugatilgan dars × 5`],['Dars testlari (AI kurs)',q,'har test natijasiga qarab 4 gacha'],['Sertifikatlar',cert*20,`${cert} ta sertifikat × 20`]]};
window.courseCV=()=>{const out=[],certs=[];for(const a in (S.course||{})){const st=S.course[a],P=st.plan;if(!P)continue;
  Object.keys(st.done||{}).forEach(i=>out.push({title:P.lessons[+i]||`${+i+1}-dars`,area:a,parts:'AI kurs',quiz:st.quiz?.[i]!=null?st.quiz[i]+'%':''}));
  if(st.cert)certs.push({title:P.title,pct:st.exam,at:Math.round(st.cert/1000)})}return {lessons:out,certs}};

/* ---------- onlayn CV: INCLUSA’dagi o‘qish natijalaridan avtomatik ---------- */
function cvData(){
 const les=LESSONS.filter(l=>doneOf(l)).map(l=>({title:l.title,area:l.area,parts:`${doneOf(l)}/${l.s.length}`,quiz:quizDone(l)?`${Math.round(rightOf(l)/l.q.length*100)}%`:''}));
 const cc=window.courseCV?window.courseCV():{lessons:[],certs:[]};les.unshift(...cc.lessons);
 return {certs:cc.certs,name:S.user||ME?.name||'',headline:S.headline||'',bio:S.bio||'',dir:(typeof myDir==='function'&&myDir())||'',level:level(score()),score:score(),
  skills:S.skills||[],langs:S.langs||[],acc:(S.acc||[]).filter(x=>typeof x==='string'),lessons:les,
  projects:S.projects.map(p=>({title:p.title,desc:p.desc||'',url:safeUrl(p.url)||'',ai:p.ai?String(p.ai.score):''})),avatar:S.avatar||'',
  email:ME?.email||'',phone:ME?.phone?'***'+ME.phone:''}}
function cvHTML(c){
 const ini=esc((c.name||'?').trim().split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase());
 const sec=(t,b)=>b?`<section><h3>${t}</h3>${b}</section>`:'';
 return `<article class="cv" lang="uz"><header class="cv-top"><div class="cv-ph">${c.avatar?`<img src="${esc(c.avatar)}" alt="">`:`<span>${ini}</span>`}</div>
 <div><h2>${esc(c.name)}</h2>${c.headline?`<p class="cv-hl">${esc(c.headline)}</p>`:c.dir?`<p class="cv-hl">${esc(c.dir)} yo‘nalishi bo‘yicha mutaxassis</p>`:''}
 <p class="cv-ct">${[c.phone&&`Tel: ${esc(c.phone)}`,c.email&&esc(c.email),c.tel2&&esc(c.tel2)].filter(Boolean).join('<br>')}</p></div>
 <div class="cv-score"><b>${+c.score||0}</b><span>SkillScore</span><small>${esc(c.level||'')}</small></div></header>
 <div class="cv-body"><div>
 ${sec('O‘zim haqimda',c.bio?`<p>${esc(c.bio)}</p>`:'')}
 ${sec('Sertifikatlar',c.certs?.length?`<ul>${c.certs.map(x=>`<li><b>${esc(x.title)}</b> <span>AI ustoz · imtihon ${+x.pct}%</span>${x.at?`<small>${new Date(x.at*1000).toLocaleDateString('uz-UZ')}</small>`:''}</li>`).join('')}</ul>`:'')}
 ${sec('INCLUSA’da o‘rgangan darslar',c.lessons?.length?`<ul>${c.lessons.map(l=>`<li><b>${esc(l.title)}</b> <span>${esc(l.area)}</span><small>Bo‘limlar: ${esc(l.parts)}${l.quiz?` · Test: ${esc(l.quiz)}`:''}</small></li>`).join('')}</ul>`:'<p class="cv-mute">Hali dars tugatilmagan.</p>')}
 ${sec('Portfolio',c.projects?.length?`<ul>${c.projects.map(p=>`<li><b>${esc(p.title)}</b>${p.ai?` <span>AI bahosi ${esc(p.ai)}/100</span>`:''}${p.desc?`<small>${esc(p.desc)}</small>`:''}${p.url?`<small>${esc(p.url)}</small>`:''}</li>`).join('')}</ul>`:'')}
 </div><aside>
 ${sec('Yo‘nalish',c.dir?`<p>${esc(c.dir)}</p>`:'')}
 ${sec('Ko‘nikmalar',c.skills?.length?`<p class="cv-tags">${c.skills.map(x=>`<span>${esc(x)}</span>`).join('')}</p>`:'')}
 ${sec('Tillar',c.langs?.length?`<p>${c.langs.map(esc).join(', ')}</p>`:'')}
 ${sec('Ish joyida qulaylik',c.acc?.length?`<p>${c.acc.map(esc).join(', ')}</p>`:'')}
 </aside></div><footer class="cv-foot">INCLUSA onlayn CV · ma’lumotlar platformadagi o‘qish natijalaridan avtomatik tuzildi${c.at?' · '+new Date(c.at*1000).toLocaleDateString('uz-UZ'):''}</footer></article>`}
// PDF: CV canvas’ga chiziladi (html2canvas) va A4 PDF qilib saqlanadi (jsPDF)
let pdfLibs=null;
const loadJs=u=>new Promise((ok,no)=>{const x=document.createElement('script');x.src=u;x.onload=ok;x.onerror=no;document.head.append(x)});
const pdfReady=()=>pdfLibs||(pdfLibs=Promise.all([loadJs('https://cdnjs.cloudflare.com/ajax/libs/html2canvas/1.4.1/html2canvas.min.js'),loadJs('https://cdnjs.cloudflare.com/ajax/libs/jspdf/2.5.1/jspdf.umd.min.js')]).catch(e=>{pdfLibs=null;throw new Error('PDF kutubxonasi yuklanmadi')}));
async function cvPdf(c){
 await pdfReady();
 const box=document.createElement('div');box.className='cv-print';box.innerHTML=cvHTML(c);document.body.append(box);
 try{await Promise.all([...box.querySelectorAll('img')].map(i=>i.complete?0:new Promise(r=>{i.onload=i.onerror=r})));
  const cv=await html2canvas(box.firstElementChild,{scale:2,backgroundColor:'#ffffff',useCORS:true});
  const {jsPDF}=window.jspdf,pdf=new jsPDF({unit:'mm',format:'a4'}),W=210,H=297,h=cv.height*W/cv.width,img=cv.toDataURL('image/jpeg',.92);
  let y=0;pdf.addImage(img,'JPEG',0,y,W,h);while(h+y>H+1){y-=H;pdf.addPage();pdf.addImage(img,'JPEG',0,y,W,h)}
  pdf.save(`CV-${(c.name||'nomzod').replace(/[^\wЀ-ӿ ]+/g,'').trim().replace(/\s+/g,'_')}.pdf`)}
 finally{box.remove()}}
// CV oynasi (dialog)
function cvOpen(c,title){let d=$('#cvdlg');if(!d){d=document.createElement('dialog');d.id='cvdlg';d.className='cvdlg';document.body.append(d);
  d.addEventListener('click',e=>{if(e.target===d)d.close();const b=e.target.closest('[data-cv]');if(!b)return;if(b.dataset.cv==='close')d.close();if(b.dataset.cv==='pdf'){b.disabled=true;b.textContent='Tayyorlanmoqda…';cvPdf(d._cv).then(()=>toast('CV yuklab olindi')).catch(er=>toast(er.message||'PDF xatosi',1)).finally(()=>{b.disabled=false;b.textContent='PDF yuklab olish'})}})}
 d._cv=c;d.setAttribute('aria-label',title||'CV');
 d.innerHTML=`<div class="cvdlg-bar"><b>${esc(title||'Onlayn CV')}</b><div class="flex"><button class="btn sm" data-cv="pdf">PDF yuklab olish</button><button class="ib bx" data-cv="close" aria-label="Yopish">✕</button></div></div><div class="cvdlg-body">${cvHTML(c)}</div>`;
 d.showModal()}
// mutaxassis: o‘z CV’si
ACT.mycv=()=>cvOpen({...cvData(),phone:ME?.phone?'***'+ME.phone+' (to‘liq raqam ish beruvchiga yuboriladi)':''},'Mening CV’im');
// ish beruvchi: nomzod
ACT.candcv=d=>{const a=APPS.incoming.find(x=>x.id===+d.v);if(a?.cv)cvOpen(a.cv,`${a.user} — CV`)};
const candBox=a=>{const c=a.cv;if(!c)return '<p class="small muted">Bu ariza eski tizimda yuborilgan — CV yo‘q.</p>';
 const tel=c.phone?`<a href="tel:${esc(c.phone.replace(/[^\d+]/g,''))}">${esc(c.phone)}</a>`:'',em=c.email?`<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`:'';
 return `<div class="cand"><p class="cand-st"><span><b>${+c.score||0}</b> SkillScore</span><span><b>${c.lessons?.length||0}</b> dars</span><span><b>${c.projects?.length||0}</b> loyiha</span>${c.dir?`<span>${esc(c.dir)}</span>`:''}</p>
 <p class="small cand-ct">${[tel,em].filter(Boolean).join(' · ')||'Aloqa ko‘rsatilmagan'}</p><button class="btn sec sm" data-act="candcv" data-v="${a.id}">CV ni ko‘rish va yuklab olish</button></div>`};
// rozilik: aniq nima yuborilishini ko‘rsatib so‘raladi
function consentAsk(j,cv,go){let d=$('#csdlg');if(!d){d=document.createElement('dialog');d.id='csdlg';d.className='cvdlg csdlg';document.body.append(d)}
 const items=[['Ism',cv.name],['Telefon raqam',ME?.phone?'***'+ME.phone+' (to‘liq raqam yuboriladi)':'Profilda yo‘q — Profil bo‘limida qo‘shing'],['Email',ME?.email],['Yo‘nalish va ko‘nikmalar',[cv.dir,...cv.skills].filter(Boolean).join(', ')||'—'],['O‘rgangan darslar va test natijalari',`${cv.lessons.length} ta dars`],['Portfolio',`${cv.projects.length} ta loyiha`],['SkillScore',String(cv.score)],['Profil rasmi',cv.avatar?'Bor':'Yo‘q']];
 d.innerHTML=`<div class="cs"><h2>Ma’lumotlaringizni yuborishga ruxsat berasizmi?</h2>
 <p class="muted">Ariza bilan birga quyidagilar <b>${esc(j?.emp?.co||j?.co||'ish beruvchi')}</b>ga yuboriladi. Ish beruvchi shular asosida siz bilan bog‘lanadi.</p>
 <ul class="cs-list">${items.map(([k,v])=>`<li><span>${k}</span><b>${esc(v||'—')}</b></li>`).join('')}</ul>
 <p class="small cs-safe">${icon('shield')} Parolingiz va boshqa maxfiy ma’lumotlar hech qachon yuborilmaydi.</p>
 <label class="choice"><input type="checkbox" id="csok" required><span>Roziman: shu ma’lumotlarim ish beruvchiga yuborilsin</span></label>
 <div class="flex"><button type="button" class="btn sec" data-cs="cv">CV ni ko‘rish</button><button type="button" class="btn" id="csgo" disabled>Ruxsat beraman va yuboraman</button><button type="button" class="btn text" data-cs="no">Bekor qilish</button></div></div>`;
 d.querySelector('#csok').onchange=e=>{d.querySelector('#csgo').disabled=!e.target.checked};
 d.querySelector('[data-cs=no]').onclick=()=>d.close('no');
 d.querySelector('#csgo').onclick=()=>{if(d.querySelector('#csok').checked)d.close('ok')};
 d.querySelector('[data-cs=cv]').onclick=()=>{d.close('no');cvOpen(cv,'Yuboriladigan CV')};
 d.onclose=()=>{if(d.returnValue==='ok')go();else toast('Ariza yuborilmadi: rozilik berilmadi')};
 d.returnValue='';d.showModal()}

})();
/* bildirishnoma oynasi: tashqariga bosilsa yopiladi */
document.addEventListener('pointerdown',e=>{if(bell&&!e.target.closest('.bellbox,[data-act=bell]')){bell=false;$('.bellbox')?.remove();$('[data-act=bell]')?.setAttribute('aria-expanded','false')}});

