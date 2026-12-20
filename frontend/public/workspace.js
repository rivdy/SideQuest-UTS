/* Server-backed organization workspace. No credentials or lab records in localStorage. */
(() => {
  const lab={provider:'local',capabilities:null,user:null,csrf:'',busy:false,error:'',forms:[],trials:[],runs:[],overview:{},users:[],selected:new Set(),rank:null,rankError:'',rankRisk:{},weights:{oxidation:25,solubility:25,compatibility:20,temperature:20,aroma:10},rankProtocol:'',assessId:'',target:'solubility',protocol:'',modelStatus:null,runId:''};
  const safe=v=>esc(String(v??''));
  const keys=['oxidation','solubility','compatibility','temperature','aroma'];
  const labels={oxidation:'Ketahanan oksidasi',solubility:'Kelarutan',compatibility:'Kompatibilitas',temperature:'Stabilitas suhu',aroma:'Kesesuaian aroma'};
  const roles={admin:'Administrator',formulator:'Formulator',warehouse:'Gudang',viewer:'Pembaca'};
  const ready=()=>lab.provider!=='supabase'||lab.capabilities?.workspace_ready===true;
  let loginAttempt=0;
  async function loadSession(){
    const attempt=loginAttempt;
    try {
      const config=await api('auth/config');
      if(attempt!==loginAttempt)return;
      lab.provider=config.provider;
      const result=await api('auth/session');
      if(attempt!==loginAttempt)return;
      lab.provider=result.provider||lab.provider;
      lab.user=result.user;
      lab.csrf=result.csrf_token;
    } catch(e) {
      if(attempt===loginAttempt&&!e.message.includes('Silakan masuk')){
        lab.error=e.message;
        const feedback=document.querySelector('#org-login-error');
        if(feedback){feedback.textContent=lab.error;feedback.hidden=false;}
      }
      return;
    }
    render();
    void refreshAfterLogin();
  }
  async function refreshAfterLogin(){
    if(lab.user?.role==='warehouse')return;
    try{await refresh();}catch(e){lab.error=e.message;}
    render();
  }
  const writer=()=>ready()&&lab.user&&lab.user.role!=='viewer';
  const number=v=>Number.isFinite(Number(v))?Number(v).toLocaleString('id-ID',{maximumFractionDigits:3}):'—';
  const input=(name,label,type='text',extra='')=>'<label class="field">'+safe(label)+'<input name="'+name+'" type="'+type+'" '+extra+'></label>';
  const ORIGIN={synthetic:['Data contoh ilustratif','amber'],literature:['Data literatur','blue'],real:['Data organisasi','purple']};
  const originTag=o=>badge(...(ORIGIN[o]||ORIGIN.real));
  const labHead=(t,d,actions='')=>head(t,d,actions).replace(badge('Data contoh ilustratif','amber'),badge('Tersimpan di server','purple'));
  const sessionIdentity=user=>user?JSON.stringify([user.email,user.organization?.slug]):'';
  let sessionRefresh=null;
  async function refreshedSession(){
    if(!sessionRefresh)sessionRefresh=(async()=>{
      const response=await fetch('/api/auth/session',{credentials:'same-origin',cache:'no-store'});
      return response.ok?await response.json():null;
    })().finally(()=>{sessionRefresh=null;});
    return sessionRefresh;
  }
  window.baylabFetch=async(url,options={})=>{
    const headers=new Headers(options.headers||{});
    const mutation=!['GET','HEAD'].includes((options.method||'GET').toUpperCase());
    const identity=sessionIdentity(lab.user);
    if(mutation&&lab.csrf)headers.set('X-CSRF-Token',lab.csrf);
    const send=()=>fetch(url,{...options,headers,credentials:'same-origin'});
    let response=await send();
    // Only replay an explicit CSRF rejection: the server has not performed the mutation.
    // Never retry network failures or generic 403 responses, which may have other causes.
    if(mutation&&identity&&response.status===403){
      let error;try{error=await response.clone().json();}catch{error=null;}
      if(error?.code==='csrf_invalid'||error?.detail==='Token CSRF tidak valid. Muat ulang halaman.'){
        let session;try{session=await refreshedSession();}catch{session=null;}
        if(session?.user&&session.csrf_token){
          if(sessionIdentity(session.user)!==identity){
            lab.user=null;lab.csrf='';lab.forms=[];lab.trials=[];lab.runs=[];lab.users=[];lab.selected.clear();lab.rank=null;lab.assessId='';
            lab.error='Akun atau organisasi berubah di tab lain. Masuk kembali sebelum menyimpan data.';
            render();
            return new Response(JSON.stringify({detail:lab.error}),{status:401,headers:{'Content-Type':'application/json'}});
          }
          lab.csrf=session.csrf_token;lab.user=session.user;
          headers.set('X-CSRF-Token',lab.csrf);
          response=await send();
        }
      }
    }
    if(response.status===401&&!String(url).endsWith('/login')){const hadUser=!!lab.user;lab.user=null;lab.csrf='';if(hadUser)lab.error='Sesi berakhir. Masuk kembali.';render();}
    return response;
  };
  async function api(path,body,method){
    const response=await window.baylabFetch('/api/'+path,{method:method||(body?'POST':'GET'),headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(path.endsWith('/train')?180000:30000)});
    let value;try{value=await response.json();}catch{throw new Error('Backend belum tersedia atau koneksi terputus.');}
    if(!response.ok)throw new Error(typeof value.detail==='string'?value.detail:(value.detail||[]).map(x=>x.msg).join('; ')||'Permintaan tidak berhasil.');
    return value;
  }
  async function refresh(){
    if(lab.provider==='supabase')lab.capabilities=await api('workspace/capabilities');
    [lab.forms,lab.trials,lab.runs,lab.overview]=await Promise.all(['formulations','experiments','model/runs','overview'].map(p=>api('workspace/'+p)));
    if(lab.user.role==='admin')lab.users=await api('auth/users');
    lab.modelStatus=await api('workspace/model/status?target='+lab.target+'&protocol='+encodeURIComponent(lab.protocol));
  }
  async function work(action){
    if(lab.busy)return;lab.busy=true;lab.error='';render();
    try{await action();}catch(e){lab.error=e.message;}finally{lab.busy=false;render();}
  }
  const button=(text,action,primary=false)=>'<button type="button" '+(lab.busy?'disabled':'')+' class="'+(primary?'primary':'')+'" onclick="'+action+'">'+text+'</button>';
  function orgLogin(){return '<main class="login"><section class="login-intro">'+logo+'<div class="login-copy"><h1>Riset formulasi, dalam ruang kerja tim Anda.</h1><p>Catat bukti, bandingkan kandidat, dan evaluasi model dari data yang dapat ditelusuri.</p></div><footer>BAYLab AI · R&D disinfektan beraroma</footer></section><section class="login-panel"><form id="org-login" class="card login-box" method="post" action="/api/auth/login"><h2>Masuk organisasi</h2><p class="tiny muted">Akun dibuat oleh administrator. Peran akses ditentukan di server.</p>'+input('organization','Kode organisasi','text','value="lkpi" required maxlength="40" autocomplete="organization"')+input('email','Email akun','email','required maxlength="180" autocomplete="username"')+input('password','Kata sandi','password','required maxlength="128" autocomplete="current-password"')+ '<p id="org-login-error" class="note amber" role="alert" '+(lab.error?'':'hidden')+'>'+safe(lab.error)+'</p>' +'<button type="submit" class="primary wide" '+(lab.busy?'disabled':'')+'>'+(lab.busy?'Memeriksa akun…':'Masuk')+'</button><p class="tiny muted mt">'+(lab.provider==='supabase'?'Gunakan akun Supabase yang sudah ditambahkan sebagai anggota organisasi oleh administrator. Akun lokal tidak otomatis berlaku di sini.':'Untuk akun pertama, administrator lokal menggunakan berkas kredensial hasil bootstrap. Tidak ada password bawaan publik.')+'</p></form></section></main>';}
  // The formulator works through these steps alone; QC reviews only the final printed result.
  const WORKFLOW=[['formulasi','Tentukan persentase','Susun komposisi tiap bahan, total 100% massa.'],['cek','Cek kecocokan bahan','Lihat % tiap bahan dan gugus yang perlu diawasi.'],['cek','Campur semua','Urutan pencampuran dan gram timbang per batch.'],['input','Uji dan catat','Masukkan hasil uji stabilitas, termasuk yang gagal.'],['evaluasi','Pilih yang paling stabil','Bandingkan retensi H₂O₂ antar formula.'],['laporan','Serahkan ke QC','Cetak laporan akhir untuk diperiksa QC.']];
  function workflowHTML(){return '<section class="card mt lab-flow"><h2>Alur kerja formulator</h2><p class="tiny muted">Formulator menjalankan langkah 1–5 sendiri. QC memeriksa hasil akhir setelah sampel selesai dibuat di lab.</p><ol>'+WORKFLOW.map(([to,t,d])=>'<li><a href="#'+to+'"><strong>'+t+'</strong><span>'+d+'</span></a></li>').join('')+'</ol></section>';}
  // Dashboard in the prototype layout; every number comes from the organization's records.
  const MIN_ROWS=12;
  async function loadDashRisk(){
    const seen=new Map();
    for(const f of lab.forms)for(const i of f.ingredients||[])if(i.smiles&&i.role!=='active'){const e=seen.get(i.smiles)||{label:i.name,smiles:i.smiles,forms:new Set()};e.forms.add(f.name);seen.set(i.smiles,e);}
    const all=[...seen.values()],out=[];
    try{for(let k=0;k<all.length;k+=30){const part=all.slice(k,k+30),res=await api('chemistry/screen-batch',{items:part.map(x=>({label:x.label,smiles:x.smiles}))});res.items.forEach((it,n)=>{const rules=(it.matches||[]).filter(m=>['DRAFT-ALKENE','DRAFT-ALDEHYDE','DRAFT-PHENOL'].includes(m.id));if(rules.length)out.push({...part[n],rules:rules.map(m=>m.name)});});}
      lab.dashRisk={items:out.sort((a,b)=>b.forms.size-a.forms.size||b.rules.length-a.rules.length),screened:all.length,key:lab.forms.length};}
    catch(e){lab.dashRisk={error:e.message,key:lab.forms.length};}
    if((route()||'dashboard')==='dashboard'||route()==='login')render();
  }
  const ago=t=>{const d=(Date.now()/1000-t)/60;return d<60?Math.max(1,Math.round(d))+' menit lalu':d<1440?Math.round(d/60)+' jam lalu':new Date(t*1000).toLocaleDateString('id-ID',{day:'numeric',month:'short',year:'numeric'});};
  function dashboardView(){
    if(!lab.dashRisk||lab.dashRisk.key!==lab.forms.length){lab.dashRisk={loading:true,key:lab.forms.length};loadDashRisk();}
    const risk=lab.dashRisk,real=lab.overview.real_experiments||0,synth=lab.overview.synthetic_experiments||0;
    const byOrigin=o=>lab.forms.filter(f=>f.data_origin===o).length;
    const stat=(icon_,value,text)=>'<section class="card stat"><div class="row"><span class="stat-icon">'+icon(icon_)+'</span><div><div class="value">'+value+'</div><p>'+text+'</p></div></div></section>';
    const done=[lab.forms.length>0,!!(risk.items&&lab.forms.length),lab.forms.length>0,lab.trials.length>0,stabilityGroups().some(g=>g.rows.length>1),false],current=done.indexOf(false);
    const steps='<div class="steps dash-steps">'+WORKFLOW.map(([to,t,d],i)=>'<button class="step '+(i===current?'current':done[i]?'':'todo')+'" onclick="go(\''+to+'\')"><span class="num '+(done[i]||i===current?'':'gray')+'">'+(done[i]?'✓':i+1)+'</span><span><strong>'+t+'</strong><p>'+d+'</p></span></button>').join('')+'</div>';
    const riskRows=risk.loading?'<p class="muted tiny">Memeriksa gugus bahan…</p>':risk.error?'<p class="note amber tiny">Screening belum bisa dijalankan: '+safe(risk.error)+'</p>':risk.items.length?'<div class="table-wrap"><table><thead><tr><th>Bahan</th><th>Gugus terdeteksi</th><th>Dipakai di</th><th>Tindak lanjut</th></tr></thead><tbody>'+risk.items.slice(0,5).map(x=>'<tr><td>'+(window.mol3dButton?mol3dButton(x.label,x.smiles):safe(x.label))+'</td><td>'+x.rules.map(r=>badge(safe(r),'red')).join(' ')+'</td><td>'+x.forms.size+' formula</td><td><a href="#cek">Cek komposisi</a></td></tr>').join('')+'</tbody></table></div><p class="tiny muted">'+risk.items.length+' dari '+risk.screened+' bahan berstruktur punya C=C, aldehida, atau fenol. Aturan kimia draf, belum divalidasi kimiawan.</p>':'<p class="muted tiny">Tidak ada bahan dengan C=C, aldehida, atau fenol dari '+risk.screened+' bahan berstruktur.</p>';
    const groups=stabilityGroups(),best=groups[0]?.rows[0],g0=groups[0];
    const perForm=lab.forms.map(f=>({f,t:lab.trials.filter(t=>t.formulation_id===f.id)})).filter(x=>x.t.length).slice(0,4);
    const trialRows=perForm.length?perForm.map(({f,t})=>{const last=t[0],ret=Number(last.retention_pct);return '<div class="trial-row"><div class="row tiny"><span class="grow"><strong class="dash-name">'+safe(f.name)+'</strong> · '+t.length+' batch</span>'+originTag(last.data_origin)+'<div class="trial-bar">'+'<div class="progress"><span style="width:'+Math.min(100,ret)+'%;background:'+(ret>=90?'#21904e':ret>=80?'#e4a51c':'#da424a')+'"></span></div></div><span class="mono">'+ret.toLocaleString('id-ID',{maximumFractionDigits:1})+'%</span></div></div>';}).join('')+'<p class="tiny muted mt">Retensi H₂O₂ batch terakhir. Hijau ≥ 90% mengikuti kriteria stabil di rencana eksperimen.</p>':'<p class="muted tiny">Belum ada batch uji tercatat.</p>';
    const acts=[...lab.forms.map(f=>({t:f.created,txt:'Formulasi <strong>'+safe(f.name)+'</strong> disimpan',c:'#5831ed'})),...lab.trials.map(t=>({t:t.created,txt:'Batch <strong>'+safe(t.batch_id)+'</strong> ('+safe(t.formulation_name)+') dicatat · retensi '+Number(t.retention_pct).toLocaleString('id-ID',{maximumFractionDigits:1})+'%'+(t.data_origin==='synthetic'?' · contoh':''),c:'#3173dd'})),...lab.runs.map(r=>({t:r.created,txt:'Model '+safe(r.algorithm)+' dievaluasi ('+safe(r.target)+')',c:'#177d42'}))].filter(a=>a.t).sort((a,b)=>b.t-a.t).slice(0,5);
    return labHead('Selamat datang, '+safe(lab.user.name),'Ruang kerja '+safe(lab.user.organization.name)+' · tantangan LKPI-01, disinfektan H₂O₂ beraroma.',button('＋ Formulasi Baru',"go('formulasi')",true))
      +'<div class="stats">'+stat('flask',lab.forms.length,'Kandidat formulasi · '+byOrigin('real')+' tim, '+byOrigin('literature')+' literatur, '+byOrigin('synthetic')+' contoh')+stat('warning',risk.items?risk.items.length:'…','Bahan dengan gugus perlu diawasi')+stat('clock',lab.trials.length,'Batch uji tercatat · '+real+' nyata, '+synth+' contoh')
      +'<section class="card stat"><span class="stat-top">Data lab nyata untuk model</span><div class="value">'+real+' / '+MIN_ROWS+'</div><div class="progress large"><span style="width:'+Math.min(100,real/MIN_ROWS*100)+'%"></span></div><p>Batas teknis MVP sebelum evaluasi model; bukan jaminan ilmiah. Data contoh tidak dihitung.</p></section></div>'
      +'<section class="card"><div class="card-head"><div><h2>Alur kerja formulator</h2><p>Formulator menjalankan langkah 1–5 sendiri. QC memeriksa hasil akhir setelah sampel selesai dibuat di lab.</p></div>'+(current>=0?badge('Langkah aktif: '+WORKFLOW[current][1]):'')+'</div>'+steps+'</section>'
      +'<div class="grid split mt"><div class="stack"><section class="card"><div class="card-head"><div><h2>Risiko kompatibilitas teratas</h2><p>Dari struktur bahan di semua formulasi tersimpan</p></div>'+button('Lihat screening',"go('screening')")+'</div>'+riskRows+'</section>'
      +'<section class="card"><div class="card-head"><div><h2>Status uji coba</h2><p>Batch terakhir per formulasi</p></div>'+button('Semua uji coba',"go('evaluasi')")+'</div>'+trialRows+'</section></div>'
      +'<div class="stack"><section class="card"><div class="card-head"><div><h2>Paling stabil sejauh ini</h2></div>'+(g0?originTag(g0.origin):'')+'</div>'+(best?'<div class="row"><strong class="dash-best">'+number(best.mean)+'%</strong><span class="muted tiny">retensi rata-rata · '+best.values.length+' batch</span></div><p><strong>'+safe(best.name)+'</strong></p><p class="muted tiny">Protokol '+safe(g0.protocol)+' · '+number(g0.temp)+' °C · '+number(g0.days)+' hari.'+(best.values.length<3?' Baru '+best.values.length+' batch; tambah ulangan sebelum menyimpulkan.':'')+'</p>':'<p class="muted tiny">Belum ada hasil uji untuk dibandingkan.</p>')+button('Lihat perbandingan',"go('evaluasi')")+'</section>'
      +'<section class="card"><h2 class="chat-title"><span class="stat-icon">'+icon('chat')+'</span>Tanya Chat AI</h2><div class="stack ask-list mt">'+['Berapa rentang kadar H2O2 untuk disinfektan PKRT?','Apa syarat label formulasi stabil pada 54 °C?'].map(q=>'<button class="small" onclick="askChat(\''+q+'\')">'+q+'</button>').join('')+'</div></section>'
      +'<section class="card"><h2>Aktivitas terbaru</h2><div class="activity">'+(acts.length?acts.map(a=>'<div><span class="dot" style="background:'+a.c+'"></span><span>'+a.txt+'</span><time>'+ago(a.t)+'</time></div>').join(''):'<p class="muted tiny">Belum ada aktivitas.</p>')+'</div></section></div></div>'
      +'<div class="note amber mt">Aturan kimia dan model tetap memerlukan peninjauan. Peringkat dan retensi bukan bukti efikasi antimikroba.</div>';
  }
  const ingredientRow=()=>'<div class="lab-ingredient"><input name="ingredient_name" placeholder="Nama bahan" required maxlength="120"><select name="ingredient_role">'+[['active','Zat aktif'],['fragrance','Parfum'],['solubilizer','Solubilizer'],['stabilizer','Penstabil'],['solvent','Pelarut'],['water','Air'],['other','Lainnya']].map(([v,t])=>'<option value="'+v+'">'+t+'</option>').join('')+'</select><input name="ingredient_percent" type="number" step="any" min="0.000001" max="100" placeholder="% massa" required><button type="button" aria-label="Hapus bahan" onclick="this.parentElement.remove()">×</button></div>';
  // Formulation page: local ingredient library (structures included, no PubChem) and a rule-based draft.
  const AROMA_CHIPS=[['Citrus','#e9a416'],['Floral','#e64d93'],['Fresh','#25a16f'],['Woody','#925e35'],['Fruity','#e54239'],['Herbal','#518d3a'],['Musky','#aaa0bb'],['Sweet','#c667d6']];
  const LOAD_LABEL={ringan:'Ringan · parfum 0,2%',sedang:'Sedang · parfum 0,4%',kuat:'Kuat · parfum 0,6%'};
  const AVAIL=['Belum dikonfirmasi','Tersedia','Perlu dijadwalkan','Eksternal'];
  const ROLE_NAME={active:'zat aktif',fragrance:'parfum',solubilizer:'surfaktan / solubilizer',stabilizer:'penstabil',solvent:'pelarut',water:'air',other:'pengatur pH / lainnya'};
  const freshDraft=()=>({name:'',origin:'real',base:[],perfumes:[],aroma:['Citrus','Fresh'],intensity:'sedang',character:'Citrus segar',duration:'15–30 menit (penanda ruangan)',description:'',scenario:'B',
    h2o2:3.5,stock:50,retention:'[90]',ph:'[3,0–4,5]',stability:'54 °C, 14 hari (uji dipercepat, rencana LKPI)',
    equipment:[['pH meter','pH awal dan akhir'],['Titrasi iodometri','Kadar H₂O₂ (metode utama di rencana eksperimen)'],['Oven / inkubator 54 °C berventilasi','Uji stabilitas dipercepat'],['Panel aroma (minimal 5 orang)','Intensitas dan perubahan aroma'],['Pengamatan visual latar hitam dan putih','Kejernihan dan pemisahan fase']].map(([n,u])=>({name:n,use:u,avail:'Belum dikonfirmasi'})),
    result:null});
  lab.fd=lab.fd||freshDraft();
  const fd=()=>lab.fd;
  async function loadLibrary(){if(lab.lib||lab.libLoading)return;lab.libLoading=true;try{lab.lib=await api('formulation/library');}catch(e){lab.libError=e.message;}finally{lab.libLoading=false;if(route()==='formulasi')render();}}
  const fdTotal=()=>[...fd().base,...fd().perfumes].reduce((s,i)=>s+(Number(i.percent)||0),0);
  const fdWater=()=>Math.round((100-fdTotal())*10000)/10000;
  function fdRow(item,i,list){
    const meta=[item.cas?'CAS '+item.cas:'',ROLE_NAME[item.role]||item.role,item.smiles?'struktur dari library':'tanpa struktur'].filter(Boolean).join(' · ');
    return '<div class="ingredient"><span class="num gray">'+(i+1)+'</span><div class="grow"><strong>'+safe(item.name)+'</strong><small>'+safe(meta)+'</small>'+(item.source?'<small class="fd-src">Sumber: '+safe(item.source)+'</small>':'')+'</div><input class="dose" type="number" min="0.0001" max="100" step="any" aria-label="Kadar '+safe(item.name)+'" value="'+safe(item.percent)+'" oninput="fdPercent(\''+list+'\','+i+',this.value)"><span class="muted tiny">% b/b</span><button type="button" class="delete" aria-label="Hapus '+safe(item.name)+'" onclick="fdRemove(\''+list+'\','+i+')">✕</button></div>';
  }
  const fdTotalsText=()=>{const w=fdWater();return number(fd().base.length+fd().perfumes.length)+' bahan · total '+number(fdTotal())+'% + air demineralisasi ad 100 = '+(w>=0?number(w)+'%':'<span class="chk-watch">lebih dari 100%, kurangi kadar</span>');};
  const fdRefresh=()=>{const b=document.querySelector('#fd-base'),p=document.querySelector('#fd-perfumes');if(b)b.innerHTML=fd().base.map((x,i)=>fdRow(x,i,'base')).join('')||'<p class="muted tiny">Belum ada bahan. Pakai draf otomatis atau pilih dari library.</p>';if(p)p.innerHTML=fd().perfumes.map((x,i)=>fdRow(x,i,'perfumes')).join('')||'<p class="muted tiny">Belum ada bahan parfum.</p>';document.querySelectorAll('.fd-totals').forEach(e=>e.innerHTML=fdTotalsText());};
  window.fdPercent=(list,i,v)=>{fd()[list][i].percent=Number(v);document.querySelectorAll('.fd-totals').forEach(e=>e.innerHTML=fdTotalsText());};
  window.fdRemove=(list,i)=>{fd()[list].splice(i,1);fdRefresh();};
  window.fdSet=(k,v)=>{fd()[k]=v;};
  window.fdChip=(btn,name)=>{const a=fd().aroma,i=a.indexOf(name);if(i>=0)a.splice(i,1);else a.push(name);btn.classList.toggle('selected',i<0);btn.setAttribute('aria-pressed',String(i<0));};
  window.fdScenario=s=>{fd().scenario=s;document.querySelectorAll('.fd-seg button').forEach(b=>b.classList.toggle('active',b.dataset.s===s));document.querySelector('#fd-scn-a').classList.toggle('hidden',s!=='A');document.querySelector('#fd-scn-b').classList.toggle('hidden',s!=='B');};
  window.fdEquip=(i,k,v)=>{fd().equipment[i][k]=v;};
  window.fdEquipRemove=i=>{fd().equipment.splice(i,1);const t=document.querySelector('#fd-equip');if(t)t.innerHTML=equipRows();};
  window.fdEquipAdd=()=>{fd().equipment.push({name:'',use:'',avail:'Belum dikonfirmasi'});const t=document.querySelector('#fd-equip');if(t)t.innerHTML=equipRows();};
  const equipRows=()=>fd().equipment.map((e,i)=>'<tr><td>'+(i+1)+'</td><td><input aria-label="Nama alat" value="'+safe(e.name)+'" oninput="fdEquip('+i+',\'name\',this.value)" placeholder="Nama alat / metode"></td><td><input aria-label="Kegunaan" value="'+safe(e.use)+'" oninput="fdEquip('+i+',\'use\',this.value)" placeholder="Kegunaan"></td><td><select aria-label="Ketersediaan" onchange="fdEquip('+i+',\'avail\',this.value)">'+AVAIL.map(a=>'<option '+(a===e.avail?'selected':'')+'>'+a+'</option>').join('')+'</select></td><td><button type="button" class="delete" aria-label="Hapus alat" onclick="fdEquipRemove('+i+')">✕</button></td></tr>').join('');
  // Library picker: kind 'base' lists non-fragrance materials, 'perfumes' lists fragrance materials.
  window.fdPick=kind=>{
    if(!lab.lib){toast(lab.libError||'Library bahan sedang dimuat…');loadLibrary();return;}
    const items=lab.lib.materials.filter(m=>kind==='perfumes'?m.role==='fragrance':!['fragrance','water'].includes(m.role));
    modal(kind==='perfumes'?'Pilih bahan parfum':'Pilih bahan disinfektan','<input id="fd-search" placeholder="Cari nama atau CAS…" aria-label="Cari bahan" oninput="fdFilter(this.value)"><div id="fd-pick" class="fd-pick">'+items.map(m=>'<button type="button" data-q="'+safe((m.name+' '+m.cas+' '+m.description).toLowerCase())+'" onclick="fdAdd(\''+kind+'\',\''+safe(m.id)+'\')"><span class="grow"><strong>'+safe(m.name)+'</strong><small>'+safe(m.cas)+' · '+safe(m.description)+'</small></span>'+(m.role==='fragrance'?badge(m.oxidation_risk_draft==='Tinggi'?'gugus rentan':'risiko '+String(m.oxidation_risk_draft||'?').toLowerCase(),m.oxidation_risk_draft==='Tinggi'?'red':'green'):'')+'</button>').join('')+'</div><p class="tiny muted">Struktur (SMILES) diambil dari library lokal BAYLab. Risiko adalah aturan draf.</p>');
  };
  window.fdFilter=q=>{q=q.toLowerCase();document.querySelectorAll('#fd-pick button').forEach(b=>b.classList.toggle('hidden',!b.dataset.q.includes(q)));};
  window.fdAdd=(kind,id)=>{const m=lab.lib.materials.find(x=>x.id===id);if(!m)return;fd()[kind].push({name:m.name,role:m.role,percent:kind==='perfumes'?0.1:1,smiles:m.smiles,cas:m.cas,library_id:m.id,source:'Library bahan BAYLab; kadar diisi formulator'});document.querySelector('#modal').close();fdRefresh();};
  window.fdManual=()=>modal('Tambah bahan manual','<form onsubmit="event.preventDefault();fdManualSave(this)">'+input('name','Nama bahan','text','required maxlength="120"')+'<label class="field">Peran<select name="role">'+Object.entries(ROLE_NAME).filter(([k])=>!['water','fragrance'].includes(k)).map(([k,v])=>'<option value="'+k+'">'+v+'</option>').join('')+'</select></label>'+input('percent','Kadar (% b/b)','number','required min="0.0001" max="100" step="any"')+'<p class="tiny muted">Bahan manual tidak punya struktur, jadi belum bisa dicek gugusnya. Tambahkan ke library bila perlu.</p><button class="primary">Tambah</button></form>');
  window.fdManualSave=form=>{const d=Object.fromEntries(new FormData(form));fd().base.push({name:d.name.trim(),role:d.role,percent:Number(d.percent),smiles:'',cas:'',source:'Input manual formulator'});document.querySelector('#modal').close();fdRefresh();};
  // Rule-based draft ("AI formulasi"): fills both ingredient lists from the backend rules.
  window.fdDraft=async(mode)=>{
    const f=fd(),body={aroma:f.aroma,intensity:f.intensity,h2o2_active_pct:Number(f.h2o2),h2o2_stock_pct:Number(f.stock)};
    if(f.scenario==='A'){const ids=f.perfumes.map(p=>p.library_id).filter(Boolean);if(ids.length)body.perfume_ids=ids;}
    try{
      lab.fdBusy=true;fdStatus('Menyusun draf…');
      const r=await api('formulation/draft',body);f.result=r;
      const lines=r.ingredients.filter(l=>l.role!=='water');
      if(mode!=='aroma')f.base=lines.filter(l=>l.role!=='fragrance');
      f.perfumes=lines.filter(l=>l.role==='fragrance');
      render();toast(mode==='aroma'?'Rekomendasi aroma dimasukkan.':'Draf formula disusun. Periksa sumber tiap bahan.');
    }catch(e){fdStatus(e.message,true);}finally{lab.fdBusy=false;}
  };
  const fdStatus=(t,err)=>{const el=document.querySelector('#fd-status');if(el){el.textContent=t;el.className='tiny '+(err?'chk-watch':'muted');}};
  function draftResultHTML(){const r=fd().result;if(!r)return '';
    return '<div class="fd-result">'+(r.rejected.length?'<p class="tiny"><strong>Ditolak sistem</strong> (gugus C=C, aldehida, atau fenol): '+r.rejected.map(x=>(x.smiles&&window.mol3dButton?mol3dButton(x.name,x.smiles):safe(x.name))+' <span class="muted">('+safe(x.reason)+')</span>').join('; ')+'</p>':'')
      +(r.checks.length?'<ul class="tiny chk-summary">'+r.checks.map(c=>'<li class="chk-watch">'+safe(c)+'</li>').join('')+'</ul>':'')+r.notes.map(n=>'<p class="note amber tiny">'+safe(n)+'</p>').join('')
      +'<p class="tiny muted">'+safe(r.method)+' '+safe(r.scope)+'</p></div>';}
  function formulationView(){
    if(!writer())return labHead('Formulasi baru','')+'<div class="note">'+(!ready()?'Workspace menunggu aktivasi SQL oleh administrator.':'Akun pembaca tidak dapat membuat formulasi.')+'</div>';
    loadLibrary();const f=fd();
    return labHead('Formulasi Baru','Masukkan bahan disinfektan, target aroma, parameter mutu, dan fasilitas lab. Struktur bahan diambil dari library lokal, tanpa PubChem.',button('Cara kerja','help()'))
      +'<section class="card fd-ai mb"><div class="card-head"><div class="row"><span class="num">✦</span><div><h2>Draf formula otomatis</h2><p>Sistem menyusun komposisi awal dari rencana eksperimen LKPI dan library bahan, lalu menolak bahan aroma yang punya gugus C=C, aldehida, atau fenol. Berbasis aturan, bukan model bahasa; tiap bahan disertai sumbernya.</p></div></div><button type="button" class="primary" '+(lab.fdBusy?'disabled':'')+' onclick="fdDraft(\'all\')">Susun draf otomatis</button></div><p id="fd-status" class="tiny muted">Atur target aroma (langkah 2) dan target H₂O₂ (langkah 3) dulu bila perlu, lalu tekan tombol ini.'+(lab.libError?' <span class="chk-watch">'+safe(lab.libError)+'</span>':'')+'</p>'+draftResultHTML()+'</section>'
      +'<div class="grid two" style="align-items:stretch"><section class="card"><div class="card-head"><div class="row"><span class="num">1</span><div><h2>Bahan Disinfektan</h2><p>Zat aktif, penstabil, surfaktan, dan pengatur pH beserta kadarnya</p></div></div><button type="button" class="small" onclick="fdPick(\'base\')">Pilih dari Library</button></div><div id="fd-base"></div>'
      +'<div class="ingredient empty"><span class="num gray">≈</span><div class="grow"><strong>Air demineralisasi</strong><small>pelarut · dihitung otomatis</small></div><span class="muted tiny">ad 100</span></div><button type="button" class="wide soft" onclick="fdManual()">+ Tambah bahan manual</button><p class="muted tiny mt fd-totals"></p></section>'
      +'<section class="card"><span class="num mb">2</span><h2>Target Aroma (Parfum)</h2><p class="muted tiny">Aroma berfungsi sebagai penanda ruangan sudah disemprot, bukan bukti efikasi.</p><p class="tiny mt">A. Preferensi aroma (boleh lebih dari satu)</p><div class="lab-aromas">'+AROMA_CHIPS.map(([t,c])=>'<button type="button" class="'+(f.aroma.includes(t)?'selected':'')+'" aria-pressed="'+f.aroma.includes(t)+'" onclick="fdChip(this,\''+t+'\')"><span class="dot" style="background:'+c+'"></span>'+t+'</button>').join('')+'</div>'
      +'<p class="tiny">B. Detail target</p><div class="form-grid"><label class="field">Intensitas aroma<select onchange="fdSet(\'intensity\',this.value)">'+Object.entries(LOAD_LABEL).map(([k,v])=>'<option value="'+k+'" '+(f.intensity===k?'selected':'')+'>'+v+'</option>').join('')+'</select></label><label class="field">Karakter dominan<select onchange="fdSet(\'character\',this.value)">'+['Citrus segar','Floral lembut','Herbal segar','Woody','Fruity','Musky'].map(o=>'<option '+(f.character===o?'selected':'')+'>'+o+'</option>').join('')+'</select></label><label class="field">Lama aroma tercium setelah disemprot<select onchange="fdSet(\'duration\',this.value)">'+['15–30 menit (penanda ruangan)','5–15 menit','30–60 menit'].map(o=>'<option '+(f.duration===o?'selected':'')+'>'+o+'</option>').join('')+'</select></label></div><label class="field">Deskripsi tambahan (opsional)<textarea maxlength="400" oninput="fdSet(\'description\',this.value)" placeholder="Mis. lemon segar, tidak terlalu manis, cocok untuk ruang rawat">'+safe(f.description)+'</textarea></label><p class="tiny muted">Muatan parfum 0,2 / 0,4 / 0,6% mengikuti level faktor D pada rencana eksperimen LKPI.</p>'
      +'<p class="tiny">C. Kandidat parfum</p><div class="segmented wide fd-seg"><button type="button" data-s="A" class="'+(f.scenario==='A'?'active':'')+'" onclick="fdScenario(\'A\')">Skenario A · Parfum sudah ada</button><button type="button" data-s="B" class="'+(f.scenario==='B'?'active':'')+'" onclick="fdScenario(\'B\')">Skenario B · Minta rekomendasi</button></div>'
      +'<div id="fd-perfumes"></div><div id="fd-scn-a" class="'+(f.scenario==='A'?'':'hidden')+'"><button type="button" class="wide soft" onclick="fdPick(\'perfumes\')">+ Pilih bahan parfum dari Library</button><p class="muted tiny mt">Bahan berisiko tetap boleh dipakai, tetapi ditandai saat draf disusun dan di halaman Cek komposisi.</p></div><div id="fd-scn-b" class="'+(f.scenario==='B'?'':'hidden')+'"><button type="button" class="wide soft" onclick="fdDraft(\'aroma\')">Susun rekomendasi aroma dari preferensi</button><p class="muted tiny mt">Sistem memilih bahan library yang cocok dengan preferensi dan tidak punya gugus C=C, aldehida, atau fenol. Kemiripan aroma tetap dibuktikan lewat uji panel.</p></div></section></div>'
      +'<section class="card mt"><div class="card-head"><div class="row"><span class="num">3</span><div><h2>Target Produk dan Parameter Mutu LKPI</h2><p>Nilai dalam kurung siku menunggu standar mutu resmi LKPI. Retensi ≥ 90% dan pH berubah ≤ 0,5 mengikuti kriteria stabil di rencana eksperimen.</p></div></div></div><div class="stats">'
      +'<label class="field">H₂O₂ aktif target (% b/b)<input type="number" min="0.1" max="10" step="any" value="'+safe(f.h2o2)+'" oninput="fdSet(\'h2o2\',this.value)"></label><label class="field">Kadar stok H₂O₂ (%)<input type="number" min="10" max="70" step="any" value="'+safe(f.stock)+'" oninput="fdSet(\'stock\',this.value)"></label><label class="field">Retensi H₂O₂ minimum (%)<input value="'+safe(f.retention)+'" maxlength="20" oninput="fdSet(\'retention\',this.value)"></label><label class="field">Rentang pH<input value="'+safe(f.ph)+'" maxlength="30" oninput="fdSet(\'ph\',this.value)"></label></div>'
      +'<label class="field">Uji stabilitas<select onchange="fdSet(\'stability\',this.value)">'+['54 °C, 14 hari (uji dipercepat, rencana LKPI)','30 °C, 28 hari','Suhu ruang, 56 hari'].map(o=>'<option '+(f.stability===o?'selected':'')+'>'+o+'</option>').join('')+'</select></label><p class="tiny muted">Contoh kadar H₂O₂ PKRT 3–10% (Kepdirjen Farmalkes 776/2022). Rencana eksperimen menguji 3,0 / 3,5 / 4,0%.</p></section>'
      +'<section class="card mt"><div class="card-head"><div class="row"><span class="num">4</span><div><h2>Alat dan Fasilitas Laboratorium</h2><p>Metode dari rencana eksperimen. Ubah ketersediaan setelah dikonfirmasi dengan laboran atau dosen.</p></div></div><button type="button" class="primary small" onclick="fdEquipAdd()">+ Tambah Alat</button></div><div class="table-wrap"><table><thead><tr><th>No.</th><th>Alat / metode uji</th><th>Kegunaan</th><th>Ketersediaan</th><th></th></tr></thead><tbody id="fd-equip">'+equipRows()+'</tbody></table></div></section>'
      +'<section class="card mt"><div class="card-head"><div class="row"><span class="num">5</span><div><h2>Data Internal (opsional)</h2><p>SDS bahan, spesifikasi produk, atau catatan formulasi sebelumnya</p></div></div><button type="button" class="small" onclick="go(\'chat\')">Unggah ke pustaka dokumen</button></div><p class="tiny muted">Dokumen diunggah lewat Chat with AI ke server lokal organisasi, bukan disimpan di browser, lalu bisa ditanyakan dengan kutipan sumber.</p></section>'
      +'<section class="card mt"><div class="form-grid"><label class="field">Nama kandidat<input id="fd-name" required minlength="2" maxlength="120" value="'+safe(f.name)+'" oninput="fdSet(\'name\',this.value)" placeholder="Mis. F-03 citrus tanpa limonene"></label><label class="field">Asal data<select onchange="fdSet(\'origin\',this.value)"><option value="real" '+(f.origin==='real'?'selected':'')+'>Kandidat tim</option><option value="literature" '+(f.origin==='literature'?'selected':'')+'>Komposisi literatur (farmakope/paten/label)</option><option value="synthetic" '+(f.origin==='synthetic'?'selected':'')+'>Data contoh ilustratif</option></select></label></div><p class="muted tiny fd-totals"></p></section>'
      +'<div class="foot"><button type="button" onclick="fdReset()">Reset formulir</button><button class="primary" type="button" '+(lab.busy?'disabled':'')+' onclick="fdSave()">Simpan dan cek komposisi →</button></div>';
  }
  window.fdReset=()=>{lab.fd=freshDraft();render();toast('Formulir direset');};
  window.fdSave=()=>{
    const f=fd(),water=fdWater(),name=f.name.trim();
    if(name.length<2){toast('Isi nama kandidat.');document.querySelector('#fd-name')?.focus();return;}
    const items=[...f.base,...f.perfumes];
    if(!items.length){toast('Tambahkan bahan atau susun draf otomatis dulu.');return;}
    if(items.some(i=>!(Number(i.percent)>0))){toast('Setiap bahan perlu kadar lebih dari 0%.');return;}
    if(water<=0){toast('Total bahan melebihi 100%. Kurangi kadar.');return;}
    const ingredients=[...items.map(i=>({name:i.name,role:i.role,percent:Number(i.percent),...(i.smiles?{smiles:i.smiles}:{})})),{name:'Air demineralisasi',role:'water',percent:water,smiles:'O'}];
    const notes=['Target: H₂O₂ aktif '+f.h2o2+'% (stok '+f.stock+'%), retensi min '+f.retention+'%, pH '+f.ph+', uji '+f.stability+'.','Aroma: '+(f.aroma.join(', ')||'-')+'; intensitas '+f.intensity+'; '+f.character+'; '+f.duration+(f.description?'; '+f.description:'')+'.','Alat: '+f.equipment.filter(e=>e.name).map(e=>e.name+' ('+e.avail+')').join('; ')+'.',f.result?'Draf berbasis aturan BAYLab; belum divalidasi kimiawan.':''].join(' ').slice(0,1500);
    work(async()=>{const saved=await api('workspace/formulations',{name,data_origin:f.origin,aroma_profile:((f.aroma.join(', ')||'-')+' · '+f.character).slice(0,240),ingredients,notes});await refresh();lab.checkId=saved.id;lab.fd=freshDraft();go('cek');});
  };
  // Rekomendasi in the prototype layout: summary, candidate cards with radar, detail tabs. Real records only.
  const REC_TABS=[['komposisi','Komposisi & peran'],['aroma','Profil aroma'],['risiko','Analisis risiko'],['metode','Metode & rencana uji'],['dasar','Dasar rekomendasi']];
  const AX=[['oxidation','Oksidasi'],['solubility','Kelarutan'],['compatibility','Kompatibilitas'],['temperature','Suhu'],['aroma','Aroma']];
  function radarSVG(a){
    const c=[90,78],R=55,pt=(i,r)=>{const ang=-Math.PI/2+i*2*Math.PI/5;return [c[0]+r*Math.cos(ang),c[1]+r*Math.sin(ang)];};
    const outer=AX.map((_,i)=>pt(i,R).join(',')).join(' '),vals=AX.map(([k])=>a?.[k]?.score),has=vals.some(v=>v!=null);
    const poly=AX.map((_,i)=>pt(i,R*(Number(vals[i])||0)/100).join(',')).join(' ');
    return '<svg class="radar" viewBox="0 0 180 160" role="img" aria-label="Profil skor kriteria'+(has?'':', belum dinilai')+'"><polygon points="'+outer+'" fill="#f8f6fc" stroke="#d9d1ef"/>'+[0.5].map(f=>'<polygon points="'+AX.map((_,i)=>pt(i,R*f).join(',')).join(' ')+'" fill="none" stroke="#ebe6f7"/>').join('')+(has?'<polygon points="'+poly+'" fill="#c9bbff99" stroke="#5b31ff" stroke-width="2"/>':'')+'<g font-size="8" fill="#898299">'+AX.map(([,t],i)=>{const [x,y]=pt(i,R+13);return '<text x="'+x+'" y="'+(y+3)+'" text-anchor="middle">'+t+'</text>';}).join('')+'</g>'+(has?'':'<text x="90" y="81" text-anchor="middle" font-size="9" fill="#9992ac">belum dinilai</text>')+'</svg>';
  }
  async function loadFormRisk(f){
    const items=(f.ingredients||[]).filter(i=>i.smiles&&i.role!=='active').map(i=>({label:i.name,smiles:i.smiles}));
    try{const res=items.length?await api('chemistry/screen-batch',{items}):{items:[]};lab.formRisk[f.id]={hits:res.items.map((it,n)=>({label:it.label,smiles:items[n].smiles,rules:(it.matches||[]).filter(m=>RISK_RULES.includes(m.id)).map(m=>m.name)})).filter(h=>h.rules.length),screened:items.length};}
    catch(e){lab.formRisk[f.id]={error:e.message};}
    if(route()==='rekomendasi')render();
  }
  const recScore=id=>lab.rank?.ranked.find(r=>r.id===id);
  const chipsFromProfile=f=>{const t=String(f.aroma_profile||'').toLowerCase(),hit=AROMA_CHIPS.map(([c])=>c).filter(c=>t.includes(c.toLowerCase())||(c==='Citrus'&&/lemon|jeruk|lime/.test(t)));return hit.length?hit:['Citrus','Fresh'];};
  window.recShow=id=>{lab.detailId=id;lab.alt=null;lab.altAroma=null;render();document.querySelector('.rec-detail')?.scrollIntoView({behavior:'smooth',block:'start'});};
  window.recTab=t=>{lab.detailTab=t;render();};
  window.recToggle=id=>{labSelectCandidate(id,!lab.selected.has(id));render();};
  window.recFilter=o=>{lab.recFilter=o;render();};
  window.recChip=(btn,c)=>{const a=lab.altAroma,i=a.indexOf(c);if(i>=0)a.splice(i,1);else a.push(c);btn.classList.toggle('selected',i<0);};
  window.recAlt=async()=>{const f=lab.forms.find(x=>x.id===lab.detailId);if(!f||!lab.altAroma.length){toast('Pilih minimal satu preferensi aroma.');return;}
    lab.altBusy=true;render();try{lab.alt=await api('formulation/alternative',{ingredients:f.ingredients.map(i=>({name:i.name,role:i.role,percent:Number(i.percent),smiles:i.smiles||''})),aroma:lab.altAroma});}catch(e){lab.alt={error:e.message};}finally{lab.altBusy=false;render();}};
  window.recAltSave=()=>{const f=lab.forms.find(x=>x.id===lab.detailId),r=lab.alt;if(!f||!r?.ingredients)return;
    const name=(f.name.replace(/\s*\((contoh|pembanding, contoh)\)\s*$/,'')+' · alternatif aroma'+(f.data_origin==='synthetic'?' (contoh)':'')).slice(0,120);
    work(async()=>{const saved=await api('workspace/formulations',{name,data_origin:f.data_origin==='synthetic'?'synthetic':'real',aroma_profile:lab.altAroma.join(', ').slice(0,240),ingredients:r.ingredients.map(l=>({name:l.name,role:l.role,percent:l.percent,...(l.smiles?{smiles:l.smiles}:{})})),notes:('Turunan dari '+f.name+'. Parfum diganti: '+r.removed.map(x=>x.name).join(', ')+'. '+r.method).slice(0,1500)});await refresh();lab.detailId=saved.id;lab.alt=null;lab.detailTab='komposisi';toast('Formula alternatif disimpan sebagai kandidat baru.');});};
  function recSummary(f){
    const by=rs=>f.ingredients.filter(i=>rs.includes(i.role)),row=i=>'<span>'+safe(i.name)+'</span><span>'+number(i.percent)+' % b/b</span>';
    const risk=lab.formRisk[f.id],target=(String(f.notes||'').match(/Target:[^.]*\./)||[''])[0];
    return '<section class="card"><div class="card-head"><div><h2>Ringkasan input</h2><p>'+safe(f.name)+'</p></div><button class="link small" onclick="go(\'formulasi\')">Ubah input</button></div><div class="grid two tiny"><div class="meta">'+[...by(['active','solubilizer','stabilizer','other','solvent']),...by(['water'])].map(row).join('')+'<span>Parfum</span><span>'+(by(['fragrance']).map(i=>safe(i.name)+' '+number(i.percent)+'%').join(', ')||'tidak ada')+'</span></div><div><strong>Target aroma</strong><p class="muted">'+safe(f.aroma_profile||'belum diisi')+(target?'<br>'+safe(target.replace('Target: ','')):'')+'</p></div></div>'
      +(!risk||risk.loading?'<p class="tiny muted mt">Memeriksa gugus bahan…</p>':risk.error?'<p class="note amber mt tiny">Screening gagal: '+safe(risk.error)+'</p>':risk.hits.length?'<div class="note red mt"><div><strong>'+risk.hits.map(h=>safe(h.label)).join(', ')+' punya gugus yang perlu diawasi.</strong> '+risk.hits.map(h=>safe(h.label)+': '+h.rules.map(safe).join(', ')).join('; ')+'. <a href="#rekomendasi" onclick="event.preventDefault();document.querySelector(\'#tx-card\').scrollIntoView({behavior:\'smooth\'})">Susun formula alternatif beraroma</a></div></div>':'<p class="note mt tiny">Tidak ada C=C, aldehida, atau fenol pada '+risk.screened+' bahan berstruktur. Bukan bukti pasti stabil.</p>')+'</section>';
  }
  function recCard(f){
    const a=f.assessment,r=recScore(f.id),sel=lab.selected.has(f.id),top=(f.ingredients||[]).filter(i=>i.role!=='water').slice(0,5);
    return '<article class="candidate rec-card '+(lab.detailId===f.id?'selected':'')+'">'+radarSVG(a)+'<div class="row"><h3>'+safe(f.name)+'</h3></div><div class="row tiny">'+originTag(f.data_origin)+(a?badge('Rubrik '+safe(a.comparison_protocol),''):badge('Belum dinilai','amber'))+'</div><div class="meta mt">'+top.map(i=>'<span>'+safe(i.name)+'</span><span>'+number(i.percent)+'%</span>').join('')+'</div>'
      +'<div class="row between mt"><div>'+(r?'<span class="value">'+number(r.score)+'</span> <span class="tiny muted">skor total / 100 · #'+r.rank+'</span>':'<span class="tiny muted">Skor total muncul setelah peringkat dihitung</span>')+'</div><button class="primary small" onclick="recShow(\''+f.id+'\')">Lihat detail</button></div>'
      +'<div class="row between mt"><div class="meta">'+AX.map(([k,t])=>'<span>'+t+'</span><span>'+(a?.[k]?number(a[k].score):'—')+'</span>').join('')+'</div><button class="'+(sel?'soft':'')+' small" onclick="recToggle(\''+f.id+'\')">'+(sel?'✓ Dipilih':'+ Pilih')+'</button></div></article>';
  }
  function recDetail(f){
    const tab=lab.detailTab,a=f.assessment,r=recScore(f.id),risk=lab.formRisk[f.id];let body='';
    if(tab==='komposisi')body='<div class="table-wrap"><table><thead><tr><th>Bahan</th><th>% b/b</th><th>Peran</th></tr></thead><tbody>'+f.ingredients.map(i=>'<tr><td>'+(i.smiles&&window.mol3dButton?mol3dButton(i.name,i.smiles):safe(i.name))+'</td><td>'+number(i.percent)+'</td><td>'+safe(ROLE_NAME[i.role]||i.role)+'</td></tr>').join('')+'</tbody></table></div>';
    else if(tab==='aroma')body=radarSVG(a)+'<p><strong>'+safe(f.aroma_profile||'Profil aroma belum diisi')+'</strong></p><p class="muted tiny">Radar menampilkan skor kriteria bersumber, bukan profil bau. Kemiripan aroma hanya sah lewat uji panel.</p>'+(window.organoVialHTML?organoVialHTML(organoLatest(f.id)):'');
    else if(tab==='risiko')body=(risk?.hits?(lab.rankRisk={...(lab.rankRisk||{}),[f.id]:{hits:risk.hits,screened:risk.screened}},riskHTML({evidence:a||{},contributions:Object.fromEntries(keys.map(k=>[k,1])),id:f.id})):'<p class="muted tiny">Memeriksa gugus bahan…</p>');
    else if(tab==='alternatif'){if(!lab.altAroma)lab.altAroma=chipsFromProfile(f);const x=lab.alt;
      body='<p class="tiny">Zat aktif dan basis disinfektan dipertahankan; hanya parfum diganti dengan bahan library tanpa C=C, aldehida, atau fenol. Muatan parfum sama dengan formula asal, air menyeimbangkan sampai 100%.</p><div class="lab-aromas">'+AROMA_CHIPS.map(([t,c])=>'<button type="button" class="'+(lab.altAroma.includes(t)?'selected':'')+'" onclick="recChip(this,\''+t+'\')"><span class="dot" style="background:'+c+'"></span>'+t+'</button>').join('')+'</div>'+button(lab.altBusy?'Menyusun…':'Susun formula alternatif','recAlt()',true)
        +(x?.error?'<p class="note amber mt">'+safe(x.error)+'</p>':'')+(x?.ingredients?'<div class="table-wrap"><table><thead><tr><th>Bahan</th><th>% b/b</th><th>Asal</th></tr></thead><tbody>'+x.ingredients.map(l=>'<tr><td>'+safe(l.name)+'</td><td>'+number(l.percent)+'</td><td>'+(l.role==='fragrance'?'<span class="badge green">aroma baru</span>':'<span class="tiny muted">'+safe(l.source)+'</span>')+'</td></tr>').join('')+'</tbody></table></div>'
          +(x.removed.length?'<p class="tiny mt"><strong>Parfum asal yang diganti:</strong> '+x.removed.map(r=>safe(r.name)+' '+number(r.percent)+'%'+(r.groups.length?' '+badge(r.groups.map(safe).join(', '),'red'):'')).join('; ')+'</p>':'')
          +(x.rejected.length?'<p class="tiny muted">Ditolak sistem: '+x.rejected.map(r=>safe(r.name)).join(', ')+'.</p>':'')+(x.checks.length?'<ul class="tiny chk-summary">'+x.checks.map(c=>'<li class="chk-watch">'+safe(c)+'</li>').join('')+'</ul>':'')
          +'<p class="tiny muted">'+badge('Draf','amber')+' '+safe(x.method)+' '+safe(x.scope)+'</p>'+(writer()?button('Simpan sebagai kandidat baru','recAltSave()',true):''):'');}
    else if(tab==='metode')body='<div class="table-wrap"><table><thead><tr><th>Tahap</th><th>Pengujian</th></tr></thead><tbody>'+[['1','Buat sampel mengikuti urutan pencampuran; H₂O₂ ditambahkan terakhir'],['2','Hari 0: kadar H₂O₂ (titrasi iodometri), pH meter terkalibrasi, kejernihan latar hitam-putih'],['3','Simpan 54 °C 14 hari (uji dipercepat), botol HDPE isi 80% dengan tutup berventilasi'],['4','Ulangi pengukuran; stabil bila retensi ≥ 90% dan perubahan pH ≤ 0,5'],['5','Panel aroma minimal 5 orang, skala 0–5; efikasi hanya pada formula terpilih']].map(([n,t])=>'<tr><td>'+n+'</td><td>'+t+'</td></tr>').join('')+'</tbody></table></div><p class="tiny muted">Sumber: RENCANA_EKSPERIMEN_LKPI. Sesuaikan dengan SOP lab.</p>'+button('Buka urutan pencampuran',"labCheck('"+f.id+"')")+' '+button('Catat uji lab',"go('input')");
    else body=(a?'<p class="tiny">Rubrik <strong>'+safe(a.comparison_protocol)+'</strong></p><div class="table-wrap"><table><thead><tr><th>Kriteria</th><th>Skor</th><th>Sumber dan alasan</th></tr></thead><tbody>'+keys.map(k=>'<tr><td>'+labels[k]+'</td><td>'+(a[k]?number(a[k].score):'—')+'</td><td class="tiny">'+(a[k]?safe(a[k].source_ref)+'<br><span class="muted">'+safe(a[k].rationale)+'</span>':'<span class="muted">belum ada sumber</span>')+'</td></tr>').join('')+'</tbody></table></div>':'<p class="muted tiny">Belum ada penilaian. Skor wajib disertai sumber dan alasan.</p>')+(writer()?button(a?'Ubah penilaian':'Isi penilaian',"labAssess('"+f.id+"')"):'');
    return '<section class="card rec-detail"><div class="card-head"><div><h2>Detail kandidat</h2><p>'+safe(f.name)+'</p></div>'+originTag(f.data_origin)+'</div><div class="tabs">'+REC_TABS.map(([k,t])=>'<button class="small '+(tab===k?'active':'')+'" onclick="recTab(\''+k+'\')">'+t+'</button>').join('')+'</div><div class="row between rec-kpi"><div><small class="muted">Skor total</small><h3>'+(r?number(r.score)+' / 100':'—')+'</h3></div><div><small class="muted">Peringkat</small><h3>'+(r?'#'+r.rank:'—')+'</h3></div><div><small class="muted">Aroma</small><h3>'+safe((()=>{const t=(f.aroma_profile||'—').split(/[·,(]/)[0].trim();return t.length>28?t.slice(0,26)+'…':t;})())+'</h3></div></div>'+body+'</section>';
  }
  // "Formula alternatif beraroma" (same flow as the earlier prototype dialog): free-text formula in, draft out.
  const riskTag=r=>badge(safe(r),r==='Rendah'?'green':r==='Tinggi'?'red':'amber');
  function txFill(f){lab.tx={forId:f.id,text:f.ingredients.map(i=>i.name+', '+i.percent).join('\n'),target:(()=>{const t=String(f.aroma_profile||'').split(/[·(]/)[0].trim().toLowerCase();return t&&t.length<=40&&!/\d/.test(t)?t:'citrus segar';})(),medium:false,result:null,error:'',busy:false};}
  window.txSet=(k,v)=>{lab.tx[k]=v;};
  window.txRun=async()=>{const t=lab.tx;const comps=t.text.split(/\r?\n/).map(l=>l.trim()).filter(Boolean).map(l=>{const i=l.lastIndexOf(',');return {name:l.slice(0,i).trim(),pct:Number(l.slice(i+1).trim().replace(',','.'))};});
    if(!comps.length||comps.some(c=>!c.name||!Number.isFinite(c.pct))){t.error='Format tiap baris harus "nama atau CAS, persen".';render();return;}
    if(t.target.trim().length<2){t.error='Isi target aroma, mis. citrus segar, floral melati, pine.';render();return;}
    t.busy=true;t.error='';render();
    try{t.result=await api('formulation/alternative-text',{components:comps,target:t.target.trim(),include_medium_risk:!!t.medium});}catch(e){t.error=e.message;t.result=null;}finally{t.busy=false;render();document.querySelector('#tx-card')?.scrollIntoView({behavior:'smooth',block:'start'});}};
  window.txSave=()=>{const d=lab.tx.result,f=lab.forms.find(x=>x.id===lab.tx.forId);if(!d)return;
    const origin=f?.data_origin==='synthetic'?'synthetic':'real',name=((f?f.name.replace(/\s*\((contoh|pembanding, contoh)\)\s*$/,''):'Formula')+' · alternatif '+lab.tx.target+(origin==='synthetic'?' (contoh)':'')).slice(0,120);
    work(async()=>{const saved=await api('workspace/formulations',{name,data_origin:origin,aroma_profile:lab.tx.target.slice(0,240),ingredients:d.alternative.filter(c=>c.pct>0).map(c=>({name:c.name,role:c.role_key,percent:c.pct,...(c.smiles?{smiles:c.smiles}:{})})),notes:('Formula alternatif beraroma (draf). Parfum diganti: '+d.removed_fragrance.map(r=>r.name+' '+r.pct+'%').join(', ')+'. '+d.note).slice(0,1500)});await refresh();lab.detailId=saved.id;txFill(lab.forms.find(x=>x.id===saved.id)||f);toast('Formula alternatif disimpan sebagai kandidat baru.');});};
  function txCard(f){
    if(!lab.tx||lab.tx.forId!==f.id)txFill(f);const t=lab.tx,d=t.result;
    return '<section class="card" id="tx-card"><div class="card-head"><div><h2>✦ Formula alternatif beraroma</h2><p>Tulis wangi yang diinginkan. Sistem mencari bahan parfum dengan deskriptor cocok dari Library Bahan, membuang yang berisiko oksidasi tinggi terhadap H₂O₂, lalu menyusun campuran draf.</p></div>'+badge('Draf','amber')+'</div>'
      +'<label class="field">Formula disinfektan asal (satu bahan per baris: nama atau CAS, % w/w)<textarea class="tx-formula" rows="6" oninput="txSet(\'text\',this.value)">'+safe(t.text)+'</textarea></label>'
      +'<div class="row tx-row"><label class="field grow">Target aroma<input value="'+safe(t.target)+'" placeholder="mis. citrus segar, floral melati, pine" oninput="txSet(\'target\',this.value)" onkeydown="if(event.key===\'Enter\'){event.preventDefault();txRun()}"></label><label class="check"><input type="checkbox" '+(t.medium?'checked':'')+' onchange="txSet(\'medium\',this.checked)"> Ikutkan risiko sedang</label><button class="primary" '+(t.busy?'disabled':'')+' onclick="txRun()">'+(t.busy?'Menghitung…':'Buat formula alternatif')+'</button></div>'
      +(t.error?'<p class="note amber" role="alert">'+safe(t.error)+'</p>':'')
      +(d?'<h3 class="mt">Formula alternatif (draf)</h3><div class="table-wrap"><table><thead><tr><th>Bahan</th><th>CAS</th><th>Peran</th><th>% w/w</th><th>Asal</th></tr></thead><tbody>'+d.alternative.map(c=>'<tr><td>'+(c.smiles&&c.smiles!=='O'&&window.mol3dButton?mol3dButton(c.name,c.smiles):safe(c.name))+'</td><td class="mono">'+safe(c.cas)+'</td><td>'+safe(c.role)+'</td><td>'+number(c.pct)+(c.capped_by_ifra?' <small class="muted">(batas IFRA)</small>':'')+'</td><td>'+(c.source==='rekomendasi aroma'?'<span class="badge green">aroma baru</span>':safe(c.source))+'</td></tr>').join('')+'</tbody></table></div>'
        +(d.removed_fragrance.length?'<p class="mt"><strong>Parfum asal yang diganti:</strong> '+d.removed_fragrance.map(r=>safe(r.name)+' '+number(r.pct)+'% '+riskTag(r.risk)+(r.groups.length?' <small class="muted">('+r.groups.map(safe).join(', ')+')</small>':'')).join(', ')+'</p>':'')
        +(d.warnings.length?'<div class="note amber mt">'+d.warnings.map(w=>'<p class="tx-warn">⚠ '+safe(w)+'</p>').join('')+'</div>':'')
        +'<details class="mt"><summary>Alasan pemilihan aroma</summary><div class="table-wrap"><table><thead><tr><th>Bahan</th><th>Deskriptor</th><th>Risiko</th><th>Skor</th><th>Sumber</th></tr></thead><tbody>'+d.fragrance_candidates.map(c=>'<tr><td>'+safe(c.name)+'</td><td>'+safe(c.descriptor)+'</td><td>'+riskTag(c.risk)+'</td><td>'+number(c.score)+'</td><td class="tiny">'+(c.sources.length?safe(c.sources.join('; ')):'belum ada sumber')+'</td></tr>').join('')+'</tbody></table></div>'+(d.excluded_fragrance.length?'<p class="tiny muted">Dibuang: '+d.excluded_fragrance.map(e=>safe(e.name)+' ('+safe(e.risk)+')').join(', ')+'</p>':'')+'<p class="tiny muted">Skor = 0,6 × kecocokan deskriptor + 0,4 × skor risiko (Rendah 1, Sedang 0,5). Kecocokan deskriptor bukan hasil uji panel.</p></details>'
        +'<p class="tiny muted mt">'+badge('Draf','amber')+' '+safe(d.note)+'</p>'+(writer()?button('Simpan sebagai kandidat baru','txSave()',true):''):'')+'</section>';
  }
  function comparisonView(){
    lab.formRisk=lab.formRisk||{};lab.detailTab=lab.detailTab||'komposisi';lab.recFilter=lab.recFilter||'all';
    if(!lab.forms.length)return labHead('Rekomendasi Formulasi','Belum ada kandidat.')+'<section class="card">'+button('Buat formulasi',"go('formulasi')",true)+'</section>';
    const f=lab.forms.find(x=>x.id===lab.detailId)||lab.forms.find(x=>lab.selected.has(x.id))||lab.forms[0];lab.detailId=f.id;
    if(!lab.formRisk[f.id]){lab.formRisk[f.id]={loading:true};loadFormRisk(f);}
    const shown=lab.forms.filter(x=>lab.recFilter==='all'||x.data_origin===lab.recFilter),counts=o=>lab.forms.filter(x=>x.data_origin===o).length;
    return labHead('Rekomendasi Formulasi','Kandidat diperingkat dari skor bersumber, bobot prioritas tim, dan risiko struktur bahan.')
      +'<div class="grid split rec-grid"><div class="stack">'+recSummary(f)+txCard(f)
      +'<section class="card"><div class="card-head"><div><h2>Kandidat formulasi</h2><p>Pilih kandidat untuk dibandingkan, lalu hitung peringkat di bawah.</p></div><span class="tiny muted">'+lab.selected.size+' kandidat dipilih</span></div><div class="tabs">'+[['all','Semua ('+lab.forms.length+')'],['real','Tim ('+counts('real')+')'],['literature','Literatur ('+counts('literature')+')'],['synthetic','Contoh ('+counts('synthetic')+')']].map(([k,t])=>'<button class="small '+(lab.recFilter===k?'active':'')+'" onclick="recFilter(\''+k+'\')">'+t+'</button>').join('')+'</div>'+(shown.map(recCard).join('')||'<p class="muted tiny">Tidak ada kandidat di kelompok ini.</p>')+'</section>'
      +comparisonParts()+'</div><aside class="rec-aside">'+recDetail(f)+'</aside></div>';
  }
  function comparisonParts(){
    const selected=lab.forms.find(f=>f.id===lab.assessId), assessment=selected?.assessment;
    return ''+
    (selected?'<section class="card mt"><h2>Penilaian '+safe(selected.name)+'</h2><p class="tiny muted">Gunakan rubrik yang sama untuk kandidat yang dibandingkan. Kosong berarti belum diketahui; bukan nol. Sumber dan alasan wajib untuk setiap skor.</p><form onsubmit="event.preventDefault();labSaveAssessment(this)">'+input('comparison_protocol','Kode protokol/rubrik pembandingan','text','required minlength="3" maxlength="120" value="'+safe(assessment?.comparison_protocol||'')+'"')+keys.map(k=>'<fieldset class="lab-criterion"><legend>'+labels[k]+'</legend>'+input(k,'Skor 0–100','number','min="0" max="100" step="any" value="'+safe(assessment?.[k]?.score??'')+'"')+input(k+'_source','Sumber penilaian (laporan/DOI/nomor eksperimen)','text','maxlength="240" value="'+safe(assessment?.[k]?.source_ref||'')+'"')+input(k+'_rationale','Alasan / rubrik normalisasi','text','maxlength="800" value="'+safe(assessment?.[k]?.rationale||'')+'"')+'</fieldset>').join('')+(writer()?'<button class="primary" '+(lab.busy?'disabled':'')+'>Simpan penilaian</button>':'')+'</form></section>':'')+
    '<section class="card mt"><h2>Bobot pembandingan</h2><div class="note mb"><strong>Bobot bukan data.</strong> Bobot menyatakan seberapa penting tiap kriteria bagi tujuan produk, dan ditetapkan tim bersama LKPI, misalnya mengikuti indikator keberhasilan di brief: homogen, kadar H₂O₂ terjaga, aroma stabil. Data dan bukti (hasil lab, literatur, paten, hasil screening) masuk ke <em>skor</em> tiap kandidat di atas. Ubah bobot untuk melihat pengaruh prioritas terhadap peringkat.</div><div class="row mb lab-presets"><span class="tiny muted">Preset:</span>'+button('Prioritas stabilitas',"labWeights('stabilitas')")+button('Seimbang',"labWeights('seimbang')")+button('Prioritas aroma',"labWeights('aroma')")+'</div><form id="lab-rank" oninput="labWeightsInput(this)" onsubmit="event.preventDefault();labRank(this)">'+input('comparison_protocol','Protokol/rubrik yang sama','text','required minlength="3" maxlength="120" value="'+safe(lab.rankProtocol||commonProtocol())+'"')+'<div class="lab-weights">'+keys.map(k=>input(k,labels[k]+' (%)','number','required min="0" max="100" step="any" value="'+safe(lab.weights[k]??'')+'"')).join('')+'</div><p class="tiny muted">Total bobot 100%. Kandidat tim, literatur, dan contoh ilustratif dibandingkan terpisah. Protokol mengikuti kandidat yang terakhir dicentang.</p><button class="primary" '+(lab.busy?'disabled':'')+'>'+(lab.busy?'Menghitung…':'Hitung peringkat')+'</button>'+(lab.rankError?'<p id="lab-rank-error" class="note amber mt" role="alert">'+safe(lab.rankError)+'</p>':'')+'</form></section>'+rankHTML();
  }
  function commonProtocol(){
    const counts={};for(const f of lab.forms){const p=f.assessment?.comparison_protocol;if(p)counts[p]=(counts[p]||0)+1;}
    return Object.entries(counts).sort((a,b)=>b[1]-a[1])[0]?.[0]||'';
  }
  const WEIGHT_PRESETS={stabilitas:{oxidation:30,solubility:20,compatibility:15,temperature:25,aroma:10},seimbang:{oxidation:20,solubility:20,compatibility:20,temperature:20,aroma:20},aroma:{oxidation:15,solubility:15,compatibility:10,temperature:15,aroma:45}};
  window.labWeights=name=>{const form=document.querySelector('#lab-rank'),preset=WEIGHT_PRESETS[name];if(!preset)return;lab.weights={...preset};if(form)for(const k of keys)form.elements[k].value=preset[k];};
  window.labWeightsInput=form=>{const d=Object.fromEntries(new FormData(form));lab.rankProtocol=d.comparison_protocol||'';for(const k of keys)lab.weights[k]=d[k]===''?'':Number(d[k]);};
  function rankHTML(){if(!lab.rank)return '<div class="note mt">Belum ada peringkat dihitung. Tidak ada skor atau urutan kandidat bawaan.</div>';return '<section id="lab-ranking-result" class="card mt"><h2>Hasil perhitungan</h2><p class="tiny">'+safe(lab.rank.method)+'</p>'+(lab.rank.ranked.length?'':'<p class="note amber">Tidak ada kandidat yang bisa diperingkat dengan bobot ini.</p>')+lab.rank.ranked.map(r=>'<article class="lab-rank-row">'+(window.organoVialHTML?'<div class="rank-visual">'+organoVialHTML(organoLatest(r.id),{small:true})+'</div>':'')+'<strong>#'+r.rank+' '+safe(r.name)+'</strong><span>'+number(r.score)+' / 100</span><div class="progress"><i style="width:'+r.score+'%"></i></div><p class="tiny muted">'+keys.filter(k=>r.contributions[k]!=null).map(k=>labels[k]+': '+number(r.contributions[k])).join(' · ')+'</p>'+riskHTML(r)+'</article>').join('')+lab.rank.incomplete.map(r=>'<div class="note amber"><strong>'+safe(r.name)+'</strong> belum diperingkat. Belum ada: '+r.missing.map(k=>safe(labels[k]||'protokol yang sama')).join(', ')+'. Isi lewat "Isi / lihat penilaian", atau jadikan bobot kriteria itu 0.'+riskHTML({...r,evidence:{},contributions:{}})+'</div>').join('')+'<p class="tiny muted">Ambang 60 hanya penanda tampilan, bukan batas lulus.</p>'+'<p class="tiny muted">'+safe(lab.rank.scope)+'</p></section>';}
  function experimentView(){return labHead('Catat hasil eksperimen','Simpan kegagalan maupun keberhasilan. Catatan nyata harus memiliki rujukan pengukuran.')+(writer()?'<form id="lab-experiment" class="card" onsubmit="event.preventDefault();labSaveExperiment(this)"><label class="field">Formulasi<select name="formulation_id" required><option value="">Pilih kandidat</option>'+lab.forms.map(f=>'<option value="'+f.id+'">'+safe(f.name)+(f.data_origin==='synthetic'?' — ilustrasi':'')+'</option>').join('')+'</select></label><div class="grid">'+input('batch_id','Nomor batch','text','required minlength="2" maxlength="100"')+input('protocol','Kode protokol uji','text','required minlength="3" maxlength="120"')+input('source_ref','Nomor laporan / sumber pengukuran','text','required minlength="3" maxlength="240"')+input('measured_on','Tanggal pengukuran','date','required')+input('initial_h2o2','H₂O₂ awal (% massa)','number','required min="0.000001" max="100" step="any"')+input('final_h2o2','H₂O₂ akhir (% massa)','number','required min="0" max="100" step="any"')+input('ph','pH','number','required min="0" max="14" step="any"')+input('temperature_c','Suhu penyimpanan (°C)','number','required min="-20" max="100" step="any"')+input('duration_days','Lama penyimpanan (hari)','number','required min="0.000001" max="3650" step="any"')+input('aroma_intensity','Intensitas aroma terukur (0–5), opsional','number','min="0" max="5" step="any"')+'</div><fieldset class="lab-criterion"><legend>Uji organoleptik (opsional, diamati dengan latar hitam dan putih)</legend><div class="grid">'+input('org_color','Warna','text','maxlength="60" list="org-colors" placeholder="Mis. tidak berwarna, kuning pucat"')+'<datalist id="org-colors">'+['tidak berwarna','kuning pucat','kuning','biru muda','hijau muda','merah muda','coklat'].map(c=>'<option value="'+c+'">').join('')+'</datalist><label class="field">Kejernihan<select name="org_clarity"><option value="">Belum diamati</option><option>jernih</option><option>opalesen</option><option>keruh</option></select></label><label class="field">Endapan<select name="org_sediment"><option value="">Belum diamati</option><option>tidak ada</option><option>sedikit</option><option>banyak</option></select></label><label class="field">Pemisahan fase<select name="org_phase"><option value="">Belum diamati</option><option value="false">Tidak</option><option value="true">Ya</option></select></label>'+input('org_odor','Catatan bau / off-odor','text','maxlength="240"')+input('org_panelists','Jumlah panelis aroma','number','min="1" max="100" step="1"')+'</div></fieldset><label class="field">Homogenitas<select name="homogeneous"><option value="true">Homogen</option><option value="false">Tidak homogen</option></select></label><label class="field">Asal pengukuran<select name="data_origin"><option value="real">Hasil lab nyata</option><option value="synthetic">Data contoh ilustratif</option></select></label><label class="check"><input name="confirmed_actual" type="checkbox"> Saya memastikan nilai berlabel nyata berasal dari pengukuran lab.</label><label class="field mt">Catatan kegagalan / pengamatan<textarea name="notes" maxlength="1500"></textarea></label><button class="primary" '+(lab.busy?'disabled':'')+'>Simpan hasil</button></form>':'<div class="note">'+(!ready()?'Workspace menunggu aktivasi SQL oleh administrator.':'Akun pembaca tidak dapat mencatat eksperimen.')+'</div>');}
  function trialsView(){return labHead('Evaluasi eksperimen','Retensi = kadar akhir / kadar awal × 100%. Belum ada ambang kelulusan otomatis.',button('Catat eksperimen',"go('input')",true)+' '+button('Pelatihan model',"go('model')"))+stabilityHTML()+'<section class="card"><h2>Semua batch</h2>'+(lab.trials.length?'<div class="lab-scroll"><table><thead><tr><th>Batch / kandidat</th><th>Protokol</th><th>Retensi</th><th>Kondisi</th><th>Asal</th><th></th></tr></thead><tbody>'+lab.trials.map(r=>'<tr><td>'+safe(r.batch_id)+'<br><small>'+safe(r.formulation_name)+'</small></td><td>'+safe(r.protocol)+'<br><small>'+safe(r.source_ref)+'</small></td><td>'+number(r.retention_pct)+'%</td><td>'+number(r.temperature_c)+'°C · '+number(r.duration_days)+' hari<br>'+(r.homogeneous?'Homogen':'Tidak homogen')+'</td><td>'+originTag(r.data_origin)+'</td><td>'+(writer()?button('Batalkan',"labVoid('"+r.id+"')"):'')+'</td></tr>').join('')+'</tbody></table></div>':'<p>Belum ada hasil eksperimen organisasi. Data CSV kelarutan tidak dihitung sebagai eksperimen LKPI.</p>')+'</section>';}
  function scatter(run){
    const pts=run.points||[];if(!pts.length)return '<p>Belum ada prediksi data uji.</p>';
    const values=pts.flatMap(p=>[p.actual,p.predicted]);const lo=Math.min(...values)-0.2,hi=Math.max(...values)+0.2,range=hi-lo||1;
    const x=v=>55+(v-lo)/range*430,y=v=>285-(v-lo)/range*240;
    return '<svg class="lab-scatter" viewBox="0 0 540 330" role="img" aria-label="Perbandingan nilai terukur dan prediksi pada data uji"><line x1="55" y1="45" x2="55" y2="285" stroke="#aaa"/><line x1="55" y1="285" x2="485" y2="285" stroke="#aaa"/><line x1="55" y1="285" x2="485" y2="45" stroke="#aaa" stroke-dasharray="5 5"/>'+pts.map(p=>'<circle cx="'+x(p.actual)+'" cy="'+y(p.predicted)+'" r="3.5" fill="#6546e8" opacity=".65"><title>'+safe(p.label)+': aktual '+number(p.actual)+', prediksi '+number(p.predicted)+'</title></circle>').join('')+'<text x="260" y="322" text-anchor="middle" font-size="12">Nilai terukur ('+safe(run.unit)+')</text><text x="15" y="170" transform="rotate(-90 15 170)" text-anchor="middle" font-size="12">Prediksi</text><text x="55" y="303" font-size="11">'+number(lo)+'</text><text x="455" y="303" font-size="11">'+number(hi)+'</text></svg>';
  }
  function modelView(){
    const runs=lab.runs.filter(r=>r.target===lab.target),run=runs.find(r=>r.id===lab.runId)||runs[0],status=lab.modelStatus;
    return labHead('Pelatihan dan evaluasi model','Metrik dan grafik dihitung dari data uji nyata; seluruh model tetap berstatus evaluasi.')+'<section class="card"><form id="lab-model" onsubmit="event.preventDefault();labTrain(this)"><label class="field">Target<select name="target" onchange="labTarget(this.value)"><option value="solubility" '+(lab.target==='solubility'?'selected':'')+'>Kelarutan senyawa dalam air — CSV lokal</option><option value="h2o2_retention" '+(lab.target==='h2o2_retention'?'selected':'')+'>Retensi H₂O₂ — hasil eksperimen organisasi</option></select></label>'+(lab.target==='h2o2_retention'?input('protocol','Protokol lab yang dipakai','text','maxlength="120" value="'+safe(lab.protocol)+'" onchange="labProtocol(this.value)"'):'')+'<label class="field">Algoritma<select name="algorithm"><option value="catboost">CatBoost</option><option value="xgboost">XGBoost</option></select></label><div class="note mb">'+safe(status?.message||'Memeriksa data…')+'<br>'+number(status?.eligible_rows||0)+' baris layak · '+number(status?.groups||0)+' kelompok · '+number(status?.excluded_rows||0)+' baris dikecualikan.<br><span class="tiny">'+safe(status?.scope||'')+'</span></div>'+(writer()?'<button class="primary" '+(lab.busy||!status?.can_train?'disabled':'')+'>'+(lab.busy?'Melatih dan mengevaluasi…':'Latih dan evaluasi')+'</button>':'')+'</form><p class="tiny muted">Ambang jumlah data adalah batas teknis MVP, bukan jaminan kelayakan ilmiah. Data ilustrasi tidak masuk model retensi. Kolom prediksi ESOL tidak menjadi fitur model kelarutan.</p></section>'+
    (run?'<section id="lab-model-result" class="card mt"><div class="row between"><h2>'+safe(run.algorithm)+' · hasil evaluasi</h2>'+badge('Belum validasi eksternal','amber')+'</div><label class="field">Riwayat pelatihan<select onchange="labChooseRun(this.value)">'+runs.map(r=>'<option value="'+r.id+'" '+(r.id===run.id?'selected':'')+'>'+safe(r.algorithm)+' · '+safe(new Date(r.created*1000).toLocaleString('id-ID'))+'</option>').join('')+'</select></label><div class="lab-stats">'+[['MAE',run.metrics.mae],['RMSE',run.metrics.rmse],['R²',run.metrics.r2],['MAE baseline',run.metrics.baseline_mae]].map(([n,v])=>'<div><p class="tiny muted">'+n+'</p><strong>'+((v===null)?'Tidak terdefinisi':number(v))+'</strong></div>').join('')+'</div>'+scatter(run)+'<p class="tiny">Latih '+run.train_rows+' baris / '+run.train_groups+' kelompok; uji '+run.test_rows+' baris / '+run.test_groups+' kelompok. Irisan kelompok: '+run.group_overlap+'.</p><p class="tiny">Pemisahan: '+safe(run.grouping)+'.<br>'+safe(run.scope)+'</p><details><summary>Asal data dan reproduksibilitas</summary><p class="tiny">'+safe(run.provenance)+'<br>'+safe(run.warning)+'<br>Versi '+safe(run.library_version)+' · seed '+run.seed+'<br>Hash dataset: <code class="lab-hash">'+safe(run.dataset_sha256)+'</code></p></details></section>':'<section class="card mt"><h2>Belum ada model untuk target ini</h2><p>Grafik dan metrik baru muncul setelah pelatihan selesai. Tidak ada nilai akurasi contoh.</p></section>');
  }
  function libraryView(){return labHead('Library bahan organisasi','Daftar ini berasal dari komposisi kandidat yang disimpan.')+'<section class="card">'+(lab.forms.length?lab.forms.map(f=>'<details class="lab-entry"><summary>'+safe(f.name)+'</summary><ul>'+f.ingredients.map(i=>'<li>'+safe(i.name)+' · '+safe(i.role)+' · '+number(i.percent)+'% massa</li>').join('')+'</ul></details>').join(''):'<p>Belum ada komposisi tersimpan.</p>')+'</section>';}
  function settingsView(){if(lab.provider==='supabase')return cloudSettings();return labHead('Akun dan akses','Akses mengikuti keanggotaan organisasi. Pengelolaan sesi dan kata sandi mengikuti penyedia login.')+'<section class="card"><h2>Akun Anda</h2><p>'+safe(lab.user.name)+' · '+safe(lab.user.email)+'<br>'+safe(lab.user.organization.name)+' · '+safe(roles[lab.user.role])+'</p><form onsubmit="event.preventDefault();labPassword(this)">'+input('old_password','Kata sandi saat ini','password','required maxlength="128" autocomplete="current-password"')+input('new_password','Kata sandi baru (minimal 12 karakter)','password','required minlength="12" maxlength="128" autocomplete="new-password"')+'<button>Ganti kata sandi dan keluar</button></form></section>'+(lab.user.role==='admin'?'<section class="card mt"><h2>Anggota organisasi</h2>'+lab.users.map(u=>'<p>'+safe(u.name)+' · '+safe(u.email)+' · '+safe(roles[u.role])+'</p>').join('')+'<hr><h3>Buat akun anggota</h3><form onsubmit="event.preventDefault();labCreateUser(this)">'+input('name','Nama','text','required minlength="2" maxlength="120"')+input('email','Email akun','email','required maxlength="180"')+input('password','Kata sandi awal (minimal 12 karakter)','password','required minlength="12" maxlength="128" autocomplete="new-password"')+'<label class="field">Peran<select name="role"><option value="formulator">Formulator</option><option value="warehouse">Gudang</option><option value="viewer">Pembaca</option><option value="admin">Administrator</option></select></label><button class="primary">Buat akun</button></form><p class="tiny muted">Email berfungsi sebagai identitas masuk. Sistem belum mengirim email atau memverifikasi kepemilikan alamat.</p></section>':'');}
  window.labIngredientRow=ingredientRow;
  function cloudSettings(){return labHead('Akun Supabase','Keanggotaan organisasi diperiksa di server.')+'<section class="card"><h2>Akun Anda</h2><p>'+safe(lab.user.name)+' ? '+safe(lab.user.email)+'<br>'+safe(lab.user.organization.name)+' ? '+safe(roles[lab.user.role])+'</p><form onsubmit="event.preventDefault();labPassword(this)">'+input('old_password','Kata sandi saat ini','password','required maxlength="128" autocomplete="current-password"')+input('new_password','Kata sandi baru','password','required minlength="12" maxlength="128" autocomplete="new-password"')+'<button>Ganti kata sandi dan keluar</button></form></section><section class="card mt"><h2>Anggota organisasi</h2><p>Administrator mengelola akun melalui Supabase Authentication dan keanggotaan melalui SQL setup. Penambahan anggota dari aplikasi belum diaktifkan.</p>'+lab.users.map(u=>'<p>'+safe(u.name)+' ? '+safe(roles[u.role])+'</p>').join('')+'</section>';}
  async function submitLogin(event){
    event.preventDefault();
    if(lab.busy)return;
    const form=event.currentTarget;
    const data=Object.fromEntries(new FormData(form));
    const button=form.querySelector('button[type="submit"]');
    const feedback=form.querySelector('#org-login-error');
    loginAttempt++;
    lab.busy=true;
    lab.error='';
    feedback.hidden=true;
    button.disabled=true;
    button.textContent='Memeriksa akun…';
    try {
      const result=await api('auth/login',data);
      lab.provider=result.provider||lab.provider;
      lab.user=result.user;
      lab.csrf=result.csrf_token;
    } catch(e) {
      lab.error=e.message;
      feedback.textContent=lab.error;
      feedback.hidden=false;
      form.elements.password.value='';
      form.elements.password.focus();
      return;
    } finally {
      lab.busy=false;
      button.disabled=false;
      button.textContent='Masuk';
    }
    go(lab.user.role==='warehouse'?'gudang-dashboard':'dashboard');
    void refreshAfterLogin();
  }
  window.labLogout=()=>work(async()=>{await api('auth/logout',{});location.hash='login';location.reload();});
  window.labPassword=form=>{const d=Object.fromEntries(new FormData(form));work(async()=>{await api('auth/password',d);location.hash='login';location.reload();});};
  window.labCreateUser=form=>{const d={...Object.fromEntries(new FormData(form)),organization:lab.user.organization.slug};work(async()=>{await api('auth/users',d);await refresh();});};
  window.labSaveFormulation=form=>{const d=Object.fromEntries(new FormData(form));d.ingredients=[...form.querySelectorAll('.lab-ingredient')].map(row=>({name:row.querySelector('[name=ingredient_name]').value,role:row.querySelector('[name=ingredient_role]').value,percent:Number(row.querySelector('[name=ingredient_percent]').value)}));delete d.ingredient_name;delete d.ingredient_role;delete d.ingredient_percent;work(async()=>{await api('workspace/formulations',d);await refresh();go('rekomendasi');});};
  window.labSelectCandidate=(id,value)=>{if(value)lab.selected.add(id);else lab.selected.delete(id);const p=selectedProtocol(),form=document.querySelector('#lab-rank');if(p){lab.rankProtocol=p;if(form)form.elements.comparison_protocol.value=p;}};
  function selectedProtocol(){const counts={};for(const f of lab.forms){const p=lab.selected.has(f.id)&&f.assessment?.comparison_protocol;if(p)counts[p]=(counts[p]||0)+1;}return Object.entries(counts).sort((a,b)=>b[1]-a[1])[0]?.[0]||'';}
  window.labAssess=id=>{lab.assessId=id;render();document.querySelector('.lab-criterion')?.closest('section')?.scrollIntoView({behavior:'smooth',block:'start'});};
  window.labSaveAssessment=form=>{const d=Object.fromEntries(new FormData(form));const body={comparison_protocol:d.comparison_protocol};for(const k of keys)body[k]=d[k]===''?null:{score:Number(d[k]),source_ref:d[k+'_source'],rationale:d[k+'_rationale']};work(async()=>{await api('workspace/formulations/'+lab.assessId+'/assessment',body,'PUT');lab.rank=null;await refresh();});};
  window.labRank=form=>{if(!ready()){lab.error='Workspace menunggu aktivasi SQL oleh administrator.';render();return;}const d=Object.fromEntries(new FormData(form));const weights=Object.fromEntries(keys.map(k=>[k,Number(d[k])]));lab.weights={...weights};lab.rankProtocol=d.comparison_protocol;
    lab.rankError=rankProblem(weights);if(lab.rankError){render();focusRank('#lab-rank-error');return;}
    work(async()=>{try{lab.rank=await api('workspace/rank',{formulation_ids:[...lab.selected],weights,comparison_protocol:d.comparison_protocol});lab.rankRisk=await chemRisks(lab.rank);}catch(e){lab.rank=null;lab.rankError=e.message;}}).then(()=>focusRank(lab.rankError?'#lab-rank-error':'#lab-ranking-result'));};
  // Checks the backend would reject, explained next to the button instead of at the top of the page.
  function rankProblem(weights){
    const chosen=lab.forms.filter(f=>lab.selected.has(f.id)),origins=[...new Set(chosen.map(f=>f.data_origin))],total=keys.reduce((s,k)=>s+(Number(weights[k])||0),0);
    if(chosen.length<2)return 'Centang minimal 2 kandidat di bagian "Pilih kandidat" (sekarang '+chosen.length+').';
    if(origins.length>1)return 'Kandidat yang dicentang berasal dari kelompok berbeda: '+origins.map(originText).join(', ')+'. Centang kandidat dengan satu warna label saja.';
    const rubrics=[...new Set(chosen.map(f=>f.assessment?.comparison_protocol||'(belum dinilai)'))];if(rubrics.length>1)return 'Kandidat yang dicentang dinilai dengan rubrik berbeda: '+rubrics.join(', ')+'. Bandingkan kandidat dengan rubrik yang sama.';
    if(Math.abs(total-100)>0.001)return 'Total bobot sekarang '+number(total)+'%. Ubah angkanya agar tepat 100%, atau pakai tombol preset.';
    return '';
  }
  const focusRank=sel=>requestAnimationFrame(()=>document.querySelector(sel)?.scrollIntoView({behavior:'smooth',block:'start'}));
  // Deterministic draft-rule screening of each candidate's own ingredients; never changes the score.
  const RISK_RULES=['DRAFT-ALKENE','DRAFT-ALDEHYDE','DRAFT-PHENOL'];
  async function chemRisks(rank){
    const out={};
    for(const r of [...rank.ranked,...rank.incomplete]){
      const f=lab.forms.find(x=>x.id===r.id),items=(f?.ingredients||[]).filter(i=>i.smiles&&i.role!=='active').slice(0,30).map(i=>({label:i.name,smiles:i.smiles}));
      if(!items.length){out[r.id]={none:true};continue;}
      try{const res=await api('chemistry/screen-batch',{items});out[r.id]={hits:res.items.map((i,n)=>({label:i.label,smiles:items[n]?.smiles,rules:(i.matches||[]).filter(m=>RISK_RULES.includes(m.id)).map(m=>m.name)})).filter(i=>i.rules.length),screened:res.items.filter(i=>i.ok).length};}
      catch(e){out[r.id]={error:true};}
    }
    return out;
  }
  function riskHTML(r){
    const ev=r.evidence||{},chem=lab.rankRisk?.[r.id],low=keys.filter(k=>r.contributions?.[k]!=null&&ev[k]&&ev[k].score<60).sort((a,b)=>ev[a].score-ev[b].score),rows=[];
    if(chem?.hits?.length)rows.push('<li><strong>'+chem.hits.length+' dari '+chem.screened+' bahan punya gugus yang perlu diawasi</strong> (C=C, aldehida, atau fenol): '+chem.hits.map(h=>(h.smiles&&window.mol3dButton?mol3dButton(h.label,h.smiles):safe(h.label))+' ('+h.rules.map(safe).join(', ')+')').join('; ')+'. <span class="muted">Aturan kimia draf, belum divalidasi kimiawan.</span></li>');
    if(chem?.error)rows.push('<li class="muted">Screening kimia gagal dimuat; hitung ulang sebentar lagi.</li>');
    for(const k of low)rows.push('<li><strong>'+labels[k]+' '+number(ev[k].score)+'</strong>: '+safe(ev[k].rationale)+' <span class="muted">(Sumber: '+safe(ev[k].source_ref)+')</span></li>');
    if(!rows.length)return '<p class="tiny lab-risk-none">Tidak ada kriteria berbobot dengan skor di bawah 60'+(chem?.none?' (tidak ada struktur bahan untuk di-screening).':' dan tidak ada gugus rentan terdeteksi.')+'</p>';
    return '<div class="lab-risk"><strong>Risiko dan titik lemah</strong><ul>'+rows.join('')+'</ul></div>';
  }
  window.labSaveExperiment=form=>{const d=Object.fromEntries(new FormData(form));for(const k of ['initial_h2o2','final_h2o2','ph','temperature_c','duration_days'])d[k]=Number(d[k]);d.aroma_intensity=d.aroma_intensity===''?null:Number(d.aroma_intensity);d.homogeneous=d.homogeneous==='true';d.confirmed_actual=d.confirmed_actual==='on';const org={color:(d.org_color||'').trim(),clarity:d.org_clarity||null,sediment:d.org_sediment||null,phase_separation:d.org_phase===''||d.org_phase==null?null:d.org_phase==='true',odor_note:(d.org_odor||'').trim(),panelists:d.org_panelists?Number(d.org_panelists):null};for(const k of Object.keys(d))if(k.startsWith('org_'))delete d[k];d.organoleptic=(org.color||org.clarity||org.sediment||org.phase_separation!=null||org.odor_note||org.panelists)?org:null;work(async()=>{await api('workspace/experiments',d);await refresh();go('evaluasi');});};
  window.labVoid=id=>{if(confirm('Batalkan catatan ini dari dataset aktif? Jejak audit tetap disimpan.'))work(async()=>{await api('workspace/experiments/'+id,null,'DELETE');await refresh();});};
  window.labTarget=value=>work(async()=>{lab.target=value;lab.runId='';lab.modelStatus=await api('workspace/model/status?target='+value+'&protocol='+encodeURIComponent(lab.protocol));});
  window.labProtocol=value=>work(async()=>{lab.protocol=value;lab.modelStatus=await api('workspace/model/status?target='+lab.target+'&protocol='+encodeURIComponent(value));});
  window.labTrain=form=>{const d=Object.fromEntries(new FormData(form));if(!d.protocol)d.protocol='';work(async()=>{const run=await api('workspace/model/train',d);lab.runId=run.id;await refresh();});};
  window.labChooseRun=id=>{lab.runId=id;render();};
  window.labRefresh=()=>work(refresh);
  // Printable report: built only from records already loaded for this organization.
  const roleNames={active:'Zat aktif',fragrance:'Parfum',solubilizer:'Solubilizer',stabilizer:'Penstabil',solvent:'Pelarut',water:'Air',other:'Lainnya'};
  const originText=o=>(ORIGIN[o]||ORIGIN.real)[0];
  function reportForms(){
    if(!lab.forms.length)return '<p>Belum ada kandidat formulasi tersimpan.</p>';
    return lab.forms.map(f=>{
      const items=f.ingredients||[],total=items.reduce((s,i)=>s+(Number(i.percent)||0),0),a=f.assessment;
      const scored=a?keys.filter(k=>a[k]&&a[k].score!=null):[];
      return '<div class="report-block"><h3>'+safe(f.name)+' <small>· '+originText(f.data_origin)+'</small></h3>'+(f.aroma_profile?'<p>Profil aroma: '+safe(f.aroma_profile)+'</p>':'')
        +'<table><thead><tr><th>Bahan</th><th>Peran</th><th class="rnum">% b/b</th></tr></thead><tbody>'+items.map(i=>'<tr><td>'+safe(i.name)+'</td><td>'+safe(roleNames[i.role]||i.role)+'</td><td class="rnum">'+number(i.percent)+'</td></tr>').join('')+'</tbody><tfoot><tr><td colspan="2">Total</td><td class="rnum">'+number(total)+'</td></tr></tfoot></table>'
        +(scored.length?'<p class="report-sub">Penilaian kriteria · protokol '+safe(a.comparison_protocol||'—')+'</p><table><thead><tr><th>Kriteria</th><th class="rnum">Skor</th><th>Sumber</th><th>Alasan</th></tr></thead><tbody>'+scored.map(k=>'<tr><td>'+labels[k]+'</td><td class="rnum">'+number(a[k].score)+'</td><td>'+safe(a[k].source??a[k].source_ref??'')+'</td><td>'+safe(a[k].rationale||'')+'</td></tr>').join('')+'</tbody></table>':'<p class="report-muted">Belum ada penilaian kriteria.</p>')
        +(f.notes?'<p class="report-muted">Catatan: '+safe(f.notes)+'</p>':'')+'</div>';
    }).join('');
  }
  function reportRank(){
    if(!lab.rank)return '<p class="report-muted">Peringkat belum dihitung pada sesi ini. Buka Rekomendasi Formulasi, pilih kandidat, lalu tekan Hitung peringkat.</p>';
    return '<p>'+safe(lab.rank.method)+'</p><table><thead><tr><th class="rnum">#</th><th>Kandidat</th><th class="rnum">Skor / 100</th><th>Kontribusi per kriteria</th></tr></thead><tbody>'+lab.rank.ranked.map(r=>'<tr><td class="rnum">'+r.rank+'</td><td>'+safe(r.name)+'</td><td class="rnum">'+number(r.score)+'</td><td>'+keys.filter(k=>r.contributions[k]!=null).map(k=>labels[k]+': '+number(r.contributions[k])).join('; ')+'</td></tr>').join('')+'</tbody></table>'
      +lab.rank.incomplete.map(r=>'<p class="report-muted">'+safe(r.name)+' belum diperingkat: '+r.missing.map(k=>safe(labels[k]||'Protokol belum sama')).join(', ')+'.</p>').join('')+'<p class="report-muted">'+safe(lab.rank.scope)+'</p>';
  }
  function reportTrials(){
    if(!lab.trials.length)return '<p class="report-muted">Belum ada hasil eksperimen tercatat.</p>';
    return '<table><thead><tr><th>Batch / kandidat</th><th>Protokol / sumber</th><th class="rnum">H₂O₂ awal → akhir (%)</th><th class="rnum">Retensi</th><th class="rnum">pH</th><th>Kondisi</th><th>Asal data</th></tr></thead><tbody>'+lab.trials.map(r=>'<tr><td>'+safe(r.batch_id)+'<br><small>'+safe(r.formulation_name)+'</small></td><td>'+safe(r.protocol)+'<br><small>'+safe(r.source_ref)+'</small></td><td class="rnum">'+number(r.initial_h2o2)+' → '+number(r.final_h2o2)+'</td><td class="rnum">'+number(r.retention_pct)+'%</td><td class="rnum">'+number(r.ph)+'</td><td>'+number(r.temperature_c)+' °C · '+number(r.duration_days)+' hari<br><small>'+(r.homogeneous?'Homogen':'Tidak homogen')+'</small></td><td>'+originText(r.data_origin)+'</td></tr>').join('')+'</tbody></table>';
  }
  function reportScreening(){
    const latest=window.chemistryLatest?.();
    if(!latest)return '<p class="report-muted">Belum ada hasil screening molekul pada sesi ini. Screening membutuhkan backend lokal; buka Hasil Screening dan Analisis, jalankan satu molekul, lalu kembali ke halaman ini.</p>';
    const r=latest.result;
    return '<div class="report-chem">'+(r.depiction?'<img src="'+safe(r.depiction)+'" alt="Struktur '+safe(r.canonical_smiles)+' dengan gugus terdeteksi disorot">':'')+'<table><tbody><tr><th>SMILES kanonik</th><td class="mono">'+safe(r.canonical_smiles)+'</td></tr><tr><th>Rumus / massa</th><td>'+safe(r.molecular_formula)+' · '+number(r.molecular_weight)+' g/mol</td></tr>'+(latest.source?'<tr><th>Identitas</th><td>'+safe(latest.source.title||latest.source.name||'')+' '+safe(latest.source.url||'')+'</td></tr>':'')+'<tr><th>Mesin</th><td>'+safe(r.engine)+' · aturan '+safe(r.ruleset_version)+' · '+safe(r.analyzed_at)+'</td></tr></tbody></table></div>'
      +'<table><thead><tr><th>Pola (draf)</th><th>Gugus</th><th class="rnum">Jumlah</th></tr></thead><tbody>'+(r.matches.length?r.matches.map(m=>'<tr><td>'+safe(m.rule.id)+'</td><td>'+safe(m.rule.name)+'</td><td class="rnum">'+m.count+'</td></tr>').join(''):'<tr><td colspan="3">Tidak ada pola yang cocok. Ini bukan bukti aman atau stabil.</td></tr>')+'</tbody></table><p class="report-muted">'+safe(r.message)+'</p>';
  }
  function reportComposition(){
    const b=window.chemistryBatchLatest?.();
    if(!b)return '';
    const rules=[['DRAFT-ALKENE','C=C'],['DRAFT-ALDEHYDE','Aldehida'],['DRAFT-ALCOHOL','Alkohol'],['DRAFT-PHENOL','Fenol'],['DRAFT-ESTER','Ester'],['DRAFT-PEROXIDE','Peroksida']];
    return '<h3>Screening komposisi</h3><table><thead><tr><th>Komponen</th><th>Rumus</th>'+rules.map(([,t])=>'<th class="rnum">'+t+'</th>').join('')+'</tr></thead><tbody>'
      +b.items.map(i=>i.ok?'<tr><td>'+safe(i.label)+'</td><td>'+safe(i.molecular_formula)+'</td>'+rules.map(([id])=>{const m=i.matches.find(x=>x.id===id);return '<td class="rnum">'+(m?m.count:'–')+'</td>';}).join('')+'</tr>':'<tr><td>'+safe(i.label)+'</td><td colspan="'+(rules.length+1)+'">'+safe(i.error)+'</td></tr>').join('')
      +'</tbody></table><p class="report-muted">'+safe(b.message)+'</p>';
  }
  function reportView(){
    const now=new Date().toLocaleString('id-ID',{dateStyle:'long',timeStyle:'short'});
    const checks=[['Kandidat formulasi',lab.forms.length>0,'formulasi'],['Penilaian kriteria',lab.forms.some(f=>f.assessment),'rekomendasi'],['Peringkat kandidat',!!lab.rank,'rekomendasi'],['Hasil eksperimen',lab.trials.length>0,'input'],['Screening molekul (backend lokal)',!!window.chemistryLatest?.(),'screening']];
    return '<div class="no-print">'+labHead('Cetak laporan','Laporan disusun dari data organisasi pada sesi ini. Lengkapi bagian yang masih kosong, lalu tekan Cetak dan pilih printer atau Simpan sebagai PDF.',button('Cetak / simpan PDF','labPrint()',true))
      +'<section class="card mb"><h2>Kelengkapan laporan</h2><ul class="report-checks">'+checks.map(([t,ok,to])=>'<li class="'+(ok?'ok':'todo')+'"><span>'+(ok?'Terisi':'Belum ada')+'</span> '+t+(ok?'':' · <a href="#'+to+'">lengkapi</a>')+'</li>').join('')+'</ul></section></div>'
      +'<article class="report card"><header class="report-head"><p class="report-kicker">BAYLab AI · Laporan analisis formulasi</p><h1>'+safe(lab.user.organization.name)+'</h1><table class="report-meta"><tbody><tr><th>Disusun oleh</th><td>'+safe(lab.user.name)+' ('+safe(roles[lab.user.role])+')</td></tr><tr><th>Dicetak</th><td>'+safe(now)+'</td></tr><tr><th>Sumber data</th><td>'+(lab.provider==='supabase'?'Workspace cloud (Supabase)':'Workspace lokal')+' · '+number(lab.forms.length)+' kandidat · '+number(lab.trials.length)+' eksperimen</td></tr></tbody></table>'
      +'<p class="report-warn">Draf pendukung keputusan. Aturan kimia masih berstatus draf dan belum divalidasi kimiawan. Laporan ini bukan hasil uji laboratorium dan bukan klaim efikasi antimikroba.</p></header>'
      +'<section><h2>1. Kandidat formulasi</h2>'+reportForms()+'</section>'
      +'<section><h2>2. Peringkat kandidat</h2>'+reportRank()+'</section>'
      +'<section><h2>3. Hasil eksperimen</h2>'+reportTrials()+'<h3>Perbandingan stabilitas</h3>'+stabilityHTML(true)+'</section>'
      +'<section><h2>4. Screening molekul</h2>'+reportScreening()+reportComposition()+'</section>'
      +'<section><h2>5. Batasan</h2><ul><li>Skor peringkat berasal dari penilaian tim beserta sumbernya, bukan dari model.</li><li>Pola gugus hanya mendeteksi struktur; tidak adanya kecocokan bukan bukti aman atau stabil.</li><li>Data contoh ilustratif tidak dipakai sebagai data latih dan ditandai terpisah.</li><li>Efikasi antimikroba hanya dapat dinyatakan dari uji laboratorium terakreditasi.</li></ul></section>'
      +'<footer class="report-foot">Dihasilkan oleh BAYLab AI · '+safe(now)+'</footer></article>';
  }
  window.labPrint=()=>window.print();
  const reportStyle=document.createElement('style');
  reportStyle.textContent='.report{padding:32px;max-width:900px}.report h1{font-size:26px;margin:4px 0 14px}.report h2{font-size:18px;margin:26px 0 10px;padding-top:14px;border-top:1px solid var(--line)}.report h3{font-size:15px;margin:16px 0 6px}.report h3 small{font-weight:400;color:var(--muted)}.report table{width:100%;border-collapse:collapse;font-size:13px;margin:6px 0 10px}.report th,.report td{border:1px solid var(--line);padding:6px 8px;text-align:left;vertical-align:top}.report thead th{background:#f6f4fd}.report .rnum{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}.report tfoot td{font-weight:600}.report-kicker{text-transform:uppercase;letter-spacing:.08em;font-size:11px;color:var(--muted);margin:0}.report-meta{max-width:560px}.report-meta th{width:150px;background:transparent!important}.report-warn{background:#fff7e6;border:1px solid #f2d39a;border-radius:8px;padding:10px 12px;font-size:13px}.report-muted,.report-sub{color:var(--muted);font-size:13px}.report-chem{display:grid;grid-template-columns:minmax(0,260px) minmax(0,1fr);gap:16px;align-items:start}.report-chem img{width:100%;border:1px solid var(--line);border-radius:8px;background:#fff}.report .mono{font-family:ui-monospace,Consolas,monospace;overflow-wrap:anywhere}.report-foot{margin-top:28px;font-size:11px;color:var(--muted)}.report-checks{list-style:none;padding:0;margin:0;display:grid;gap:8px}.report-checks span{display:inline-block;min-width:84px;font-size:12px;font-weight:600;padding:3px 8px;border-radius:20px;margin-right:6px}.report-checks .ok span{background:#e5f5ec;color:#14773e}.report-checks .todo span{background:#fdecea;color:#b3261e}@media(max-width:700px){.report{padding:18px}.report-chem{grid-template-columns:minmax(0,1fr)}}'
    +'@media print{@page{size:A4;margin:14mm}body{background:#fff!important}.sidebar,.mobile,.no-print,.toast,dialog{display:none!important}.main{margin:0!important;padding:0!important;min-height:0!important}.main>.note{display:none!important}.report{border:0!important;box-shadow:none!important;padding:0!important;max-width:none}.report section,.report-block,.report tr{break-inside:avoid}.report h2{break-after:avoid}.report a{color:inherit;text-decoration:none}}';
  document.head.appendChild(reportStyle);
  const flowStyle=document.createElement('style');
  flowStyle.textContent='.lab-flow ol{list-style:none;counter-reset:step;padding:0;margin:12px 0 0;display:grid;grid-template-columns:repeat(6,minmax(0,1fr));gap:10px}@media(max-width:1250px){.lab-flow ol{grid-template-columns:repeat(3,minmax(0,1fr))}}.rec-grid{align-items:start}.tx-formula{font:13px ui-monospace,Consolas,monospace;width:100%}.tx-row{align-items:end;flex-wrap:wrap}.tx-row .field{margin:0;min-width:220px}.tx-row .check{margin:0 0 12px}.tx-warn{margin:4px 0}#tx-card td.mono{white-space:nowrap;color:var(--ink)}.rec-aside{position:sticky;top:16px}.rec-card .radar{float:right;width:150px;height:135px}.rec-card h3{font-size:17px}.rec-card .meta{max-width:420px}.rec-kpi{margin:6px 0 14px}.rec-kpi h3{font-size:16px}.rec-detail .radar{width:220px;height:200px;display:block;margin:0 auto}.rec-detail .table-wrap{margin-top:8px}@media(max-width:900px){.rec-aside{position:static}.rec-card .radar{float:none}}.dash-steps{grid-template-columns:repeat(3,minmax(0,1fr))}.dash-name{font-size:13px}.dash-best{font-size:34px;letter-spacing:-1px}.main.dashboard .stat{height:auto;min-height:150px}.main.dashboard .progress.large{height:14px;margin:10px 0}.lab-aromas{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:10px 0 18px}.lab-aromas button{text-align:left;color:var(--ink);font-weight:500;font-size:13px}.lab-aromas button.selected{color:var(--p);border-color:#8a70ff;background:#f4f0ff}.fd-src{color:#7a6f96!important}.fd-pick{display:grid;gap:6px;max-height:55vh;overflow:auto;margin-top:10px}.fd-pick button{display:flex;gap:10px;align-items:center;text-align:left;color:var(--ink);font-weight:500}.fd-pick small{display:block;color:var(--muted);font-weight:400}.fd-result{margin-top:10px;border-top:1px solid var(--line);padding-top:10px}@media(max-width:680px){.lab-aromas{grid-template-columns:1fr 1fr}}.chk-summary{margin:0 0 14px;padding-left:18px}.chk-summary li{margin:4px 0}.chk-table td,.chk-table th{padding:8px 10px;text-align:left;vertical-align:top}.chk-table .num-r{text-align:right;white-space:nowrap}.chk-row-watch{background:#fff7ec}.chk-watch{color:#a14b00;font-weight:600}.chk-steps{padding-left:20px}.chk-steps>li{margin:0 0 12px}.chk-steps ul{margin:4px 0;padding-left:18px}.chk-batch{max-width:260px}.chk-best{background:#e5f5ec}.chk-best-tag{color:#087332;font-size:12px}.chk-group{margin:16px 0 6px;display:flex;gap:8px;align-items:center;flex-wrap:wrap}.lab-flow li{counter-increment:step;min-width:0}.lab-flow a{display:grid;gap:4px;height:100%;padding:14px;border:1px solid var(--line);border-radius:12px;text-decoration:none;color:inherit;background:#fbfaff}.lab-flow a:hover{border-color:#8a70ff}.lab-flow a::before{content:counter(step);width:26px;height:26px;border-radius:50%;background:var(--p);color:#fff;display:grid;place-items:center;font-size:13px;font-weight:600}.lab-flow span{font-size:12.5px;color:var(--muted)}.lab-presets{gap:8px;flex-wrap:wrap;align-items:center}@media(max-width:900px){.lab-flow ol{grid-template-columns:minmax(0,1fr)}}';
  document.head.appendChild(flowStyle);
  // Formulator steps 2-3: per-ingredient check of a saved formula, then a draft mixing order with weights.
  const ROLE_LABEL={active:'Zat aktif',fragrance:'Parfum',solubilizer:'Solubilizer',stabilizer:'Penstabil',solvent:'Pelarut',water:'Air',other:'Lainnya'};
  const WATCH_RULES=['DRAFT-ALKENE','DRAFT-ALDEHYDE','DRAFT-PHENOL'];
  const NO_SOURCE='belum ada sumber; sesuaikan SOP lab LKPI';
  const MIX_STEPS=[
    [['water'],'Masukkan air ke bejana bersih. Bila memakai bejana logam, gunakan yang sudah dipasivasi.','US 6346279 B1, Example I (bejana terpasivasi)'],
    [['stabilizer','other'],'Larutkan penstabil, asam, penyangga, dan bahan lain satu per satu sampai jernih.',NO_SOURCE],
    [['solvent'],'Tambahkan pelarut sambil diaduk.',NO_SOURCE],
    [['solubilizer','fragrance'],'Campur parfum dengan solubilizer terlebih dahulu sampai homogen, lalu masukkan ke basis.',NO_SOURCE],
    [['active'],'Tambahkan H₂O₂ paling akhir sambil diaduk pelan.','US 6346279 B1, Example I (H₂O₂ ditambahkan terakhir); RENCANA_EKSPERIMEN_LKPI (H₂O₂ dituang ke air, bukan sebaliknya; alat kaca atau HDPE)'],
  ];
  const stockPct=name=>{const m=String(name).match(/(\d+(?:[.,]\d+)?)\s*%/);return m?Number(m[1].replace(',','.')):null;};
  const sumRole=(f,roles)=>f.ingredients.filter(i=>roles.includes(i.role)).reduce((s,i)=>s+Number(i.percent),0);
  async function loadCheck(f){
    const items=f.ingredients.filter(i=>i.smiles&&i.role!=='active').slice(0,30).map(i=>({label:i.name,smiles:i.smiles}));
    if(!items.length)return {byName:{}};
    try{const res=await api('chemistry/screen-batch',{items});const byName={};for(const i of res.items)byName[i.label]=i;return {byName};}
    catch(e){return {error:e.message};}
  }
  window.labCheck=id=>{lab.checkId=id;go('cek');};
  window.labBatch=v=>{const n=Number(v);if(n>0&&n<=1e6){lab.batchGrams=n;render();}};
  function checkView(){
    if(!lab.forms.length)return labHead('Cek komposisi dan pencampuran','Belum ada formulasi.')+'<section class="card">'+button('Buat formulasi',"go('formulasi')",true)+'</section>';
    const f=lab.forms.find(x=>x.id===lab.checkId)||lab.forms[0];lab.checkId=f.id;
    lab.check=lab.check||{};
    if(!lab.check[f.id]){lab.check[f.id]={loading:true};loadCheck(f).then(r=>{lab.check[f.id]=r;if(route()==='cek')render();});}
    const chk=lab.check[f.id],grams=lab.batchGrams||1000;
    const watched=i=>(chk.byName?.[i.name]?.matches||[]).filter(m=>WATCH_RULES.includes(m.id));
    const rows=f.ingredients.map(i=>{const r=chk.byName?.[i.name],w=watched(i);
      const groups=i.role==='active'?'<span class="muted">zat aktif (tidak di-screening)</span>':!i.smiles?'<span class="muted">belum ada struktur (SMILES)</span>':chk.loading?'memeriksa…':r&&!r.ok?'<span class="muted">struktur tidak terbaca</span>':(r?.matches||[]).map(m=>'<span class="'+(WATCH_RULES.includes(m.id)?'chk-watch':'')+'">'+safe(m.name)+'</span>').join(', ')||'tidak ada pola';
      return '<tr class="'+(w.length?'chk-row-watch':'')+'"><td>'+(i.smiles&&window.mol3dButton?mol3dButton(i.name,i.smiles):safe(i.name))+'</td><td>'+(ROLE_LABEL[i.role]||i.role)+'</td><td class="num-r">'+number(i.percent)+'</td><td class="num-r">'+number(i.percent*grams/100)+'</td><td>'+groups+'</td></tr>';}).join('');
    const total=f.ingredients.reduce((s,i)=>s+Number(i.percent),0),frag=sumRole(f,['fragrance']),sol=sumRole(f,['solubilizer']);
    const watchList=f.ingredients.filter(i=>watched(i).length),watchPct=watchList.reduce((s,i)=>s+Number(i.percent),0);
    const actives=f.ingredients.filter(i=>i.role==='active').map(i=>{const s=stockPct(i.name);return s?number(i.percent*s/100)+'% b/b ('+number(i.percent)+'% × kadar stok '+number(s)+'%)':number(i.percent)+'% bahan (kadar stok tidak tertulis di nama bahan)';});
    const summary=['Total komposisi: <strong>'+number(total)+'%</strong>'+(Math.abs(total-100)>0.01?' <span class="chk-watch">(belum 100%)</span>':''),
      'H₂O₂ aktif: <strong>'+(actives.join('; ')||'tidak ada')+'</strong>. Contoh kadar PKRT 3–10% (Kepdirjen Farmalkes 776/2022).',
      'Parfum '+number(frag)+'% · solubilizer '+number(sol)+'%'+(frag?' · rasio solubilizer : parfum = '+number(sol/frag)+' : 1':''),
      ...(()=>{const missing=f.ingredients.filter(i=>!i.smiles&&!['active','water'].includes(i.role));return missing.length?['<span class="chk-watch">'+missing.length+' bahan belum punya struktur (SMILES) sehingga belum bisa dicek</span>: '+missing.map(i=>safe(i.name)).join(', ')+'. Lengkapi SMILES-nya; untuk campuran seperti parfum, minta komposisi komponen dari pemasok.']:[];})(),
      chk.loading?'Memeriksa gugus tiap bahan…':chk.error?'<span class="chk-watch">Screening gagal: '+safe(chk.error)+'</span>':'<strong>'+watchList.length+'</strong> dari '+f.ingredients.filter(i=>i.smiles&&i.role!=='active').length+' bahan berstruktur punya gugus yang perlu diawasi (C=C, aldehida, fenol), total <strong>'+number(watchPct)+'%</strong> massa'+(frag?' ('+number(Math.min(100,watchPct/frag*100))+'% dari porsi parfum)':'')+'.'];
    const steps=MIX_STEPS.map(([roles,text,src])=>[f.ingredients.filter(i=>roles.includes(i.role)),text,src]).filter(([items])=>items.length);
    return labHead('Cek komposisi dan pencampuran','Langkah 2 dan 3 formulator: lihat persentase dan kecocokan tiap bahan, lalu urutan mencampur beserta berat timbangnya.')
      +'<section class="card"><label class="field">Formulasi<select onchange="labCheck(this.value)">'+lab.forms.map(x=>'<option value="'+x.id+'" '+(x.id===f.id?'selected':'')+'>'+safe(x.name)+' · '+originText(x.data_origin)+'</option>').join('')+'</select></label></section>'
      +'<section class="card mt"><h2>2. Persentase dan kecocokan antarbahan</h2><ul class="chk-summary">'+summary.map(s=>'<li>'+s+'</li>').join('')+'</ul>'
      +'<div class="lab-scroll"><table class="chk-table"><thead><tr><th>Bahan</th><th>Peran</th><th class="num-r">% massa</th><th class="num-r">Gram / '+number(grams)+' g</th><th>Gugus terdeteksi</th></tr></thead><tbody>'+rows+'</tbody></table></div>'
      +'<p class="tiny muted">Baris berwarna = bahan dengan C=C, aldehida, atau fenol (aturan kimia draf, belum divalidasi kimiawan). Tidak ada pola bukan berarti pasti stabil; kestabilan tetap dibuktikan lewat uji lab.</p></section>'
      +'<section class="card mt" id="campur"><h2>3. Urutan pencampuran (draf)</h2><label class="field chk-batch">Ukuran batch (gram)<input type="number" min="1" max="1000000" step="any" value="'+grams+'" onchange="labBatch(this.value)"></label><ol class="chk-steps">'
      +steps.map(([items,text,src])=>'<li><strong>'+text+'</strong><ul>'+items.map(i=>'<li>'+safe(i.name)+': '+number(i.percent*grams/100)+' g ('+number(i.percent)+'%)</li>').join('')+'</ul><p class="tiny muted">Sumber: '+safe(src)+'</p></li>').join('')
      +'</ol><p class="note">Urutan ini disusun dari peran bahan. Cocokkan dengan SOP lab LKPI dan arahan dosen atau laboran sebelum dipakai, lalu catat urutan yang benar-benar dipakai di catatan eksperimen.</p></section>'
      +'<section class="card mt"><h2>Berikutnya</h2>'+button('Bandingkan kandidat',"go('rekomendasi')")+' '+button('Catat uji lab',"go('input')",true)+' '+button('Lihat yang paling stabil',"go('evaluasi')")+'</section>';
  }
  // Formulator step 4: which formula kept the most H2O2, compared only within one protocol and one data origin.
  function stabilityGroups(){
    const groups={};
    for(const t of lab.trials){const key=t.data_origin+'|'+t.protocol;(groups[key]=groups[key]||{origin:t.data_origin,protocol:t.protocol,temp:t.temperature_c,days:t.duration_days,forms:{}});
      const g=groups[key].forms[t.formulation_id||t.formulation_name]=groups[key].forms[t.formulation_id||t.formulation_name]||{name:t.formulation_name,values:[],homog:[]};
      g.values.push(Number(t.retention_pct));g.homog.push(!!t.homogeneous);}
    return Object.values(groups).map(g=>({...g,rows:Object.values(g.forms).map(r=>({...r,mean:r.values.reduce((a,b)=>a+b,0)/r.values.length,min:Math.min(...r.values)})).sort((a,b)=>b.mean-a.mean||b.min-a.min)})).sort((a,b)=>(a.origin==='real'?0:1)-(b.origin==='real'?0:1));
  }
  function stabilityHTML(print){
    const groups=stabilityGroups();if(!groups.length)return print?'<p class="muted">Belum ada hasil uji.</p>':'';
    return (print?'':'<section class="card mb"><h2>Mana yang paling stabil?</h2><p class="tiny muted">Retensi H₂O₂ rata-rata per formula, hanya dibandingkan dalam protokol uji yang sama. Data ilustratif dipisah dari hasil lab.</p>')
      +groups.map(g=>'<h3 class="chk-group">'+safe(g.protocol)+' · '+number(g.temp)+' °C · '+number(g.days)+' hari '+originTag(g.origin)+'</h3><div class="lab-scroll"><table class="chk-table"><thead><tr><th>#</th><th>Formula</th><th class="num-r">Batch</th><th class="num-r">Retensi rata-rata</th><th class="num-r">Terendah</th><th>Homogen</th></tr></thead><tbody>'
        +g.rows.map((r,i)=>'<tr class="'+(i===0&&g.rows.length>1?'chk-best':'')+'"><td>'+(i+1)+'</td><td>'+safe(r.name)+(i===0&&g.rows.length>1?' <strong class="chk-best-tag">paling stabil di protokol ini</strong>':'')+(r.values.length<3?'<br><small class="muted">baru '+r.values.length+' batch; tambah ulangan sebelum menyimpulkan</small>':'')+'</td><td class="num-r">'+r.values.length+'</td><td class="num-r">'+number(r.mean)+'%</td><td class="num-r">'+number(r.min)+'%</td><td>'+(r.homog.every(Boolean)?'Ya':r.homog.some(Boolean)?'Sebagian':'Tidak')+'</td></tr>').join('')+'</tbody></table></div>').join('')
      +(print?'':'<p class="tiny muted">Retensi tinggi berarti kadar H₂O₂ terjaga; bukan bukti efikasi antimikroba.</p></section>');
  }
  window.labSnapshot=()=>({forms:lab.forms,trials:lab.trials});
  views.laporan=reportView;
  views.cek=checkView;
  views.dashboard=dashboardView;views.formulasi=formulationView;views.rekomendasi=comparisonView;views.aroma=comparisonView;views.evaluasi=trialsView;views.input=experimentView;views.model=modelView;views.library=libraryView;views.pengaturan=settingsView;
  views.literatur=()=>labHead('Literatur dan bukti','Telusuri catatan literatur serta dokumen organisasi.')+'<section class="card"><p>Gunakan Chat RAG untuk menelusuri sumber; sumber kimia draft tersedia bersama hasil screening struktur.</p>'+button('Buka RAG',"go('chat')",true)+' '+button('Buka screening',"go('screening')")+'</section>';
  login=orgLogin;
  account=()=>modal('Akun organisasi','<p>'+safe(lab.user?.name)+' · '+safe(roles[lab.user?.role])+'<br>'+safe(lab.user?.email)+'<br>'+safe(lab.user?.organization.name)+'</p><button onclick="document.querySelector(\'#modal\').close();go(\'pengaturan\')">Pengaturan akun</button> <button onclick="labLogout()">Keluar</button>');
  help=()=>modal('Alur BAYLab','<p>Simpan kandidat, isi penilaian dengan bukti, lalu bandingkan. Catat hasil lab termasuk kegagalan. Model kelarutan dan retensi memakai target serta dataset berbeda.</p>');
  const supplyNav=[['stok-gudang','Stok Gudang','box'],['permintaan-bahan','Permintaan Bahan','file']];
  const warehouseNav=[['gudang-dashboard','Dashboard Gudang','home'],['gudang-inventaris','Inventaris Bahan','box'],['gudang-permintaan','Permintaan Masuk','file'],['gudang-penerimaan','Penerimaan Barang','flask'],['gudang-pembelian','Pembelian (PO)','file'],['gudang-pemasok','Pemasok','settings']];
  render=()=>{
    window.labProvider=lab.provider;
    const supply=window.baylabSupply;
    const warehouse=window.baylabWarehouse;
    supply.setSession(lab.user,lab.provider);
    warehouse.setSession(lab.user,lab.provider);
    const oldSupply=navs.findIndex(n=>n[0]==='stok-gudang');
    const oldWarehouse=navs.findIndex(n=>n[0]==='gudang-dashboard');
    if(oldSupply>=0)navs.splice(oldSupply,supplyNav.length);
    if(oldWarehouse>=0)navs.splice(oldWarehouse,warehouseNav.length);
    if(supply.enabled())navs.splice(navs.findIndex(n=>n[0]==='pengaturan'),0,...supplyNav);
    if(warehouse.enabled())navs.splice(navs.findIndex(n=>n[0]==='pengaturan'),0,...warehouseNav);
    const app=document.querySelector('#app');
    if(!lab.user){
      app.innerHTML=orgLogin();
      app.querySelector('#org-login').addEventListener('submit',submitLogin);
      return;
    }
    const r=route()==='login'?(lab.user.role==='warehouse'?'gudang-dashboard':'dashboard'):route(),supplyPage=supplyNav.some(n=>n[0]===r),warehousePage=warehouseNav.some(n=>n[0]===r);
    const view=warehousePage?()=>warehouse.view(r):supplyPage?()=>supply.view(r):views[r]||dashboardView;
    document.title='BAYLab AI · '+(navs.find(n=>n[0]===r)?.[1]||'Ruang kerja');
    app.innerHTML=shell((lab.provider==='supabase'&&!ready()?'<p class="note amber mb">Aktivasi workspace belum selesai. Administrator perlu menjalankan SQL pembaruan cloud agar formulasi, eksperimen, dan peringkat dapat digunakan.</p>':'')+(lab.error?'<p class="note amber mb" role="alert">'+safe(lab.error)+'</p>':'')+(lab.busy?'<p class="note mb" role="status">Memproses permintaan…</p>':'')+view());
    if(supplyPage)supply.mount();
    if(warehousePage)warehouse.mount();
    if(r==='formulasi')fdRefresh();const profile=app.querySelector('.profile');if(profile)profile.innerHTML='<span class="avatar">'+safe(lab.user.name.slice(0,1))+'</span><span><strong>'+safe(lab.user.name)+'</strong><br><span class="tiny">'+safe(roles[lab.user.role])+' · '+safe(lab.user.organization.slug)+'</span></span>';
  };
  const style=document.createElement('style');style.textContent='.lab-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:16px}.lab-value{font-size:30px}.lab-ingredient{display:grid;grid-template-columns:2fr 1.3fr 1fr auto;gap:8px;margin:10px 0}.lab-ingredient input,.lab-ingredient select{min-width:0;width:100%;padding:10px;border:1px solid var(--line);border-radius:8px}.lab-candidate,.lab-risk{flex-basis:100%;background:#fff7ec;border:1px solid #f4d9b0;border-radius:10px;padding:10px 14px;font-size:13px}.lab-risk ul{margin:6px 0 0;padding-left:18px}.lab-risk li{margin:3px 0}.lab-risk-none{flex-basis:100%;color:#0f6b3a}.lab-rank-row{padding:14px 0;border-bottom:1px solid var(--line);display:flex;align-items:center;gap:12px;flex-wrap:wrap}.lab-candidate label{flex:1;min-width:150px}.lab-criterion{border:1px solid var(--line);padding:16px;border-radius:12px;margin:14px 0}.lab-weights{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:12px}.lab-rank-row .progress,.lab-rank-row p{flex-basis:100%}.lab-rank-row .progress{height:8px;background:#eeebff;border-radius:8px}.lab-rank-row .progress i{display:block;height:100%;background:#6849eb}.lab-scroll{overflow:auto}.lab-scroll table{width:100%;border-collapse:collapse}.lab-scroll th,.lab-scroll td{padding:12px;text-align:left;border-bottom:1px solid var(--line)}.lab-scatter{width:100%;max-width:640px;display:block;margin:20px auto}.lab-entry{padding:14px 0}.lab-hash{overflow-wrap:anywhere}.main .card form{min-width:0}.main textarea{max-width:100%}@media(max-width:800px){.lab-stats{grid-template-columns:repeat(2,minmax(0,1fr))}.lab-weights{grid-template-columns:repeat(2,minmax(0,1fr))}.lab-ingredient{grid-template-columns:1fr 1fr}.lab-ingredient input[name=ingredient_percent]{width:100%}}';document.head.append(style);
  // Show the login form immediately; a slow session lookup must not block sign-in UI.
  render();
  void loadSession();
})();
