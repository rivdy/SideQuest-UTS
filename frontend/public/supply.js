/* Formulator supply workflow. Drafts live only in memory, within the current session. */
(() => {
  /** @typedef {'distribution'|'procurement'} RequestType */
  /** @typedef {{number:string,expiry:string|null,coa:boolean|string|null}} Batch */
  /** @typedef {{id:string,code:string,name:string,cas?:string|null,category:string,location:string,unit:string,stock:number,minimum:number,batches:Batch[]}} Material */
  /** @typedef {{material_id?:string,name:string,quantity:string,unit:string}} DraftLine */
  /** @typedef {{id:string,type:RequestType,status:string,items:{name:string,quantity:number,unit:string}[],purpose:string,needed_by:string,priority:string,destination:string,created_at:string}} SupplyRequest */
  /** @typedef {{type:RequestType,lines:DraftLine[],purpose:string,needed_by:string,priority:string,destination:string,note:string}} Draft */
  const emptyDraft = () => /** @type {Draft} */ ({type:'distribution',lines:[],purpose:'',needed_by:'',priority:'normal',destination:'',note:''});
  const labels = {submitted:'Diajukan',approved:'Disetujui',prepared:'Disiapkan',shipped:'Dikirim',received:'Diterima',ordered:'Dipesan',rejected:'Ditolak'};
  const status = item => item.stock <= 0 ? 'Habis' : item.stock < item.minimum ? 'Di bawah minimum' : 'Tersedia';
  const num = value => Number(value).toLocaleString('id-ID', {maximumFractionDigits:6});
  const date = value => value && Number.isFinite(Date.parse(value)) ? new Intl.DateTimeFormat('id-ID', {dateStyle:'medium',timeZone:'UTC'}).format(new Date(value)) : '—';
  const safe = value => esc(String(value ?? ''));
  const tag = (text, tone) => `<span class="supply-tag ${tone}">${safe(text)}</span>`;
  const statuses = {Tersedia:'green','Di bawah minimum':'amber',Habis:'red'};
  const details = ['purpose','needed_by','priority','destination','note'];
  let draft = emptyDraft();
  let filters = {query:'',category:'',status:''};
  let scope = '', generation = 0, loaded = false, busy = false, error = '', notice = '';
  /** @type {Material[]} */
  let catalog = [];
  /** @type {SupplyRequest[]} */
  let requests = [];
  let illustrative = false, pending = null, writeVersion = 0;

  function setSession(user, provider) {
    // Local FastAPI and the Supabase deployment expose the same /api/supply contract.
    const next = user?.role === 'formulator' ? JSON.stringify([provider,user.organization?.slug,user.email]) : '';
    if (next === scope) return;
    scope = next;
    generation++;
    loaded = busy = illustrative = false;
    error = notice = '';
    pending = null;
    draft = emptyDraft();
    filters = {query:'',category:'',status:''};
    catalog = [];
    requests = [];
  }

  function api(path, body) {
    return window.baylabFetch('/api/supply/' + path, {
      method:body ? 'POST' : 'GET', cache:'no-store', signal:AbortSignal.timeout(15000),
      ...(body ? {headers:{'Content-Type':'application/json'},body:JSON.stringify(body)} : {}),
    }).then(async response => {
      let value;
      try {value = await response.json();}
      catch {throw new Error('Data gudang belum bisa dimuat. Periksa apakah backend lokal berjalan.');}
      if (response.status === 409) throw new Error('Jumlah melebihi stok saat ini. Kurangi jumlah distribusi atau pilih Pengadaan (beli).');
      if (!response.ok) throw new Error(typeof value.detail === 'string' ? value.detail : 'Isian permintaan tidak valid. Periksa kembali bahan dan jumlah.');
      return value;
    });
  }

  function refresh() {
    if (!scope || pending) return;
    const current = generation, version = writeVersion;
    error = '';
    pending = Promise.all([api('catalog'),api('requests')]).then(([stock, history]) => {
      if (current !== generation) return;
      catalog = stock.items;
      if (version === writeVersion) requests = history.items;
      illustrative = stock.illustrative || history.illustrative;
      loaded = true;
    }).catch(e => {if (current === generation) error = e.message;}).finally(() => {
      if (current !== generation) return;
      pending = null;
      draw();
    });
  }

  function header(title, copy, actions = '') {
    return `<header class="head"><div><h1>${title}</h1><p>${copy}</p></div><div class="actions">${illustrative ? tag('Data contoh ilustratif','amber') : ''}${actions}</div></header>`;
  }

  function stockRows() {
    const q = filters.query.trim().toLocaleLowerCase('id-ID');
    const rows = catalog.filter(item => (!q || [item.name,item.cas,item.code].some(v => String(v ?? '').toLocaleLowerCase('id-ID').includes(q)))
      && (!filters.category || filters.category === item.category) && (!filters.status || filters.status === status(item)));
    return rows.map(item => {
      const batch = [...item.batches].sort((a,b) => (a.expiry || '9999').localeCompare(b.expiry || '9999'))[0];
      const s = status(item);
      const ratio = item.minimum > 0 ? Math.min(100, Math.max(0,item.stock / item.minimum * 100)) : (item.stock > 0 ? 100 : 0);
      return `<tr><th scope="row"><button class="supply-text" type="button" data-detail="${safe(item.id)}">${safe(item.name)}</button><small>${safe([item.code,item.cas && 'CAS '+item.cas].filter(Boolean).join(' · '))}</small></th>
        <td>${safe(item.category)}</td><td>${safe(item.location)}</td><td><strong>${num(item.stock)} ${safe(item.unit)}</strong><small>min. ${num(item.minimum)} ${safe(item.unit)}</small><span aria-hidden="true" class="supply-meter ${statuses[s]}"><i style="width:${ratio}%"></i></span></td>
        <td>${batch ? `${safe(batch.number)}<small>ED ${date(batch.expiry)}${item.batches.length > 1 ? ` · +${item.batches.length-1} batch` : ''}</small>` : '—<small>Belum ada batch</small>'}</td>
        <td>${tag(s,statuses[s])}</td><td><button type="button" data-request="${safe(item.id)}">${s === 'Habis' ? 'Ajukan beli' : 'Minta'}</button></td></tr>`;
    }).join('') || `<tr><td colspan="7">${catalog.length ? 'Tidak ada bahan yang cocok dengan pencarian.' : 'Belum ada data bahan gudang untuk organisasi ini.'}</td></tr>`;
  }

  function stockView() {
    const critical = catalog.filter(item => status(item) !== 'Tersedia').length;
    const today = new Date(); today.setUTCHours(0,0,0,0);
    const near = catalog.flatMap(item => item.batches).filter(batch => {
      const expiry = Date.parse(batch.expiry || '');
      return expiry >= +today && expiry - +today < 45 * 86400000;
    }).length;
    const active = requests.filter(item => !['received','rejected'].includes(item.status)).length;
    const stats = [[catalog.length,'Jenis bahan di gudang',`${new Set(catalog.map(item => item.location).filter(Boolean)).size} lokasi penyimpanan`,'gray'],[critical,'Di bawah stok minimum','Perlu pengadaan','red'],[near,'Batch kedaluwarsa < 45 hari','Pakai lebih dulu (FEFO)','amber'],[active,'Permintaan saya aktif','Lihat di Permintaan Bahan','blue']];
    return header('Stok Gudang','Lihat ketersediaan bahan sebelum menyusun formula. Minta bahan untuk dikirim ke lab atau ajukan pembelian.','<button class="primary" type="button" data-new>+ Buat permintaan</button>')
      + `<div class="supply-stats">${stats.map(([count,label,text,tone],index) => `<article class="card"><strong>${count}</strong><p>${safe(label)}</p>${index === 3 ? '<a href="#permintaan-bahan">'+tag(text,tone)+'</a>' : tag(text,tone)}</article>`).join('')}</div>
      <section class="card"><h2>Daftar bahan</h2><p class="muted">Data dikelola tim gudang. Klik nama bahan untuk melihat batch dan CoA.</p>
      <div class="supply-filters"><input type="search" aria-label="Cari bahan" id="supply-query" placeholder="Cari nama bahan, CAS, atau kode" value="${safe(filters.query)}">
      <select id="supply-category" aria-label="Kategori bahan"><option value="">Semua kategori</option>${[...new Set(catalog.map(item=>item.category).filter(Boolean))].sort().map(value=>option(value,value,filters.category)).join('')}</select>
      <select id="supply-status" aria-label="Status stok"><option value="">Semua status</option>${Object.keys(statuses).map(value=>option(value,value,filters.status)).join('')}</select></div>
      <div class="supply-scroll" role="region" tabindex="0" aria-label="Tabel daftar bahan"><table class="supply-table"><thead><tr>${['Bahan','Kategori','Lokasi','Stok','Batch terdekat','Status','Tindakan'].map(title=>`<th scope="col">${title}</th>`).join('')}</tr></thead><tbody id="supply-rows">${stockRows()}</tbody></table></div></section>`;
  }

  function option(value,label,selected) {return `<option value="${safe(value)}"${value===selected?' selected':''}>${safe(label)}</option>`;}

  function requestCard(item) {
    const steps = item.type === 'distribution' ? ['submitted','approved','prepared','shipped','received'] : ['submitted','approved','ordered','received'];
    const step = steps.indexOf(item.status);
    return `<article class="supply-history-row"><div class="supply-row-title"><span><strong>${safe(item.reference || item.id)}</strong> · ${item.type==='distribution'?'Distribusi':'Pengadaan'}</span>${tag(labels[item.status] || 'Status belum diketahui',item.status==='received'?'green':item.status==='rejected'?'red':item.status==='ordered'?'amber':'blue')}</div>
      <p>${item.items.map(line=>`${safe(line.name)} · ${num(line.quantity)} ${safe(line.unit)}`).join('<br>')}</p><small>Untuk ${safe(item.purpose)} · Butuh ${date(item.needed_by)} · Prioritas ${item.priority === 'high' ? 'Tinggi' : 'Normal'}</small>
      ${step >= 0 ? `<ol class="supply-steps" aria-label="Tahapan permintaan">${steps.map((key,index)=>`<li class="${index<=step?'done':''}" ${index===step?'aria-current="step"':''}>${labels[key]}</li>`).join('')}</ol>` : ''}
      ${item.status==='rejected' && item.history?.length ? `<p class="tiny">Alasan dari gudang: ${safe(item.history[item.history.length-1].note)}</p>` : ''}
      ${item.type==='distribution' && item.status==='shipped' && !illustrative ? `<button type="button" class="primary" data-receive="${safe(item.id)}">Tandai diterima</button>` : ''}</article>`;
  }

  function requestView() {
    const purchase = draft.type === 'procurement';
    const choices = catalog.filter(item => (purchase || item.stock > 0) && !draft.lines.some(line => line.material_id===item.id));
    return header('Permintaan Bahan','Ajukan distribusi bahan dari gudang ke lab, atau pengadaan bila stok kurang. Pantau status sampai bahan diterima.')
      + `<div class="supply-grid"><section class="card"><h2>Permintaan baru</h2><p class="muted">Satu permintaan bisa berisi beberapa bahan.</p>
      <form id="supply-form"><fieldset ${busy?'disabled':''}><legend class="supply-sr">Isian permintaan bahan</legend>
      <div class="supply-types" role="group" aria-label="Jenis permintaan"><button type="button" data-type="distribution" aria-pressed="${!purchase}">Distribusi dari gudang</button><button type="button" data-type="procurement" aria-pressed="${purchase}">Pengadaan (beli)</button></div>
      <p>${purchase?'Ajukan pembelian bahan yang kurang, habis, atau belum terdaftar.':'Bahan diambil dari stok gudang dan dikirim ke lab.'}</p>
      <label class="field">Tambah bahan<select id="supply-material"><option value="">Pilih bahan dari gudang…</option>${choices.map(item=>option(item.id,`${item.name} · ${num(item.stock)} ${item.unit}`,'')).join('')}</select></label>
      ${purchase?'<button type="button" class="supply-add" data-unlisted>+ Tambah bahan belum terdaftar</button>':''}
      <div class="supply-lines">${draft.lines.map((line,index)=>{const item=catalog.find(entry=>entry.id===line.material_id);return `<div class="supply-line"><div>${item?`<strong>${safe(item.name)}</strong><small>${safe(item.code)} · tersedia ${num(item.stock)} ${safe(item.unit)} · ${safe(item.location)}</small>`:`<input aria-label="Nama bahan baru ${index+1}" data-line="${index}" data-field="name" maxlength="160" required placeholder="Nama bahan baru" value="${safe(line.name)}">`}</div>
      <input type="number" inputmode="decimal" min="0.000001" step="any" required aria-label="Jumlah bahan ${index+1}" data-line="${index}" data-field="quantity" value="${safe(line.quantity)}">
      ${item?safe(item.unit):`<input required maxlength="24" aria-label="Satuan bahan ${index+1}" placeholder="Satuan" data-line="${index}" data-field="unit" value="${safe(line.unit)}">`}
      <button type="button" data-remove="${index}" aria-label="Hapus bahan ${index+1}">×</button></div>`;}).join('')}</div>
      <div class="supply-form-fields"><label class="field">Untuk kebutuhan<input name="purpose" placeholder="Contoh: F-01 · DoE A" required maxlength="160" value="${safe(draft.purpose)}"></label>
      <label class="field">Dibutuhkan paling lambat<input type="date" name="needed_by" required value="${safe(draft.needed_by)}"></label>
      <label class="field">Prioritas<select name="priority">${option('normal','Normal',draft.priority)}${option('high','Tinggi',draft.priority)}</select></label>
      <label class="field">Tujuan pengiriman<input name="destination" required maxlength="160" placeholder="Contoh: Lab R&D · Lantai 2" value="${safe(draft.destination)}"></label></div>
      <label class="field">Catatan untuk gudang<textarea name="note" rows="3" maxlength="1000" placeholder="Tambahkan informasi untuk gudang (opsional)">${safe(draft.note)}</textarea></label>
      <div class="supply-form-actions"><button type="button" data-clear>Kosongkan</button><button class="primary" type="submit">${busy?'Mengirim…':'Ajukan permintaan'}</button></div></fieldset></form></section>
      <section class="card"><div class="supply-row-title"><h2>Permintaan saya</h2><button type="button" data-refresh>Muat ulang</button></div><p class="muted">Diurutkan dari yang terbaru.</p>${requests.map(requestCard).join('') || '<p>Belum ada permintaan.</p>'}</section></div>`;
  }

  function openDetail(item) {
    const detail = document.createElement('dialog');
    detail.className = 'supply-dialog';
    detail.setAttribute('aria-labelledby','supply-detail-title');
    detail.innerHTML = `<h2 id="supply-detail-title">${safe(item.name)}</h2><p>${safe(item.code)} · ${safe(item.category)} · ${safe(item.location)}</p><h3>Batch dan CoA</h3>${item.batches.length ? `<ul>${item.batches.map(batch=>`<li>${safe(batch.number)} · ED ${date(batch.expiry)} · CoA ${batch.coa === true || batch.coa === 'available' ? 'ada' : 'belum tersedia'}</li>`).join('')}</ul>` : '<p>Belum ada batch.</p>'}<p class="muted">Riwayat pergerakan belum ditampilkan pada tahap Formulator ini.</p><form method="dialog"><button type="submit" autofocus>Tutup</button></form>`;
    detail.addEventListener('close',()=>detail.remove(),{once:true});
    document.querySelector('#supply-root')?.append(detail);
    detail.showModal();
  }

  function addMaterial(item) {
    if (!draft.lines.some(line=>line.material_id===item.id)) draft.lines.push({material_id:item.id,name:item.name,unit:item.unit,quantity:''});
  }

  async function submit() {
    if (busy) return;
    if (!draft.lines.length) {error='Tambahkan minimal satu bahan terlebih dahulu.';draw();return;}
    const current = generation;
    busy=true; error=notice='';
    const body = {...Object.fromEntries(details.map(key=>[key,draft[key].trim()])),type:draft.type,items:draft.lines.map(line=>({quantity:Number(line.quantity),...(line.material_id?{material_id:line.material_id}:{name:line.name.trim(),unit:line.unit.trim()})}))};
    draw();
    try {
      const saved=await api('requests',body);
      if (current!==generation) return;
      writeVersion++;
      requests=[saved,...requests.filter(item=>item.id!==saved.id)];
      draft=emptyDraft();
      notice='Permintaan berhasil diajukan. Pantau perkembangannya di Permintaan saya.';
    } catch (e) {if(current===generation) error=e.message;}
    finally {if(current===generation){busy=false;draw();if(loaded && notice) document.querySelector('#supply-feedback')?.focus();}}
  }

  async function receive(id) {
    const current = generation;
    busy=true; error=notice=''; draw();
    try {
      const response = await window.baylabFetch('/api/warehouse/requests/'+encodeURIComponent(id)+'/status',{method:'POST',cache:'no-store',headers:{'Content-Type':'application/json'},body:JSON.stringify({status:'received',note:''})});
      const value = await response.json().catch(()=>({}));
      if (!response.ok) throw new Error(typeof value.detail==='string'?value.detail:'Status belum dapat diperbarui.');
      if (current!==generation) return;
      writeVersion++;
      requests=requests.map(item=>item.id===id?{...item,status:value.status,history:value.history}:item);
      notice='Bahan ditandai sudah diterima.';
    } catch (e) {if(current===generation) error=e.message;}
    finally {if(current===generation){busy=false;draw();}}
  }

  function draw() {
    const root = document.querySelector('#supply-root');
    if (!root || !scope) return;
    const view = root.dataset.view;
    root.innerHTML = `${error?`<p class="note amber" id="supply-feedback" role="alert">${safe(error)}</p>`:''}${notice?`<p class="note" id="supply-feedback" role="status" tabindex="-1">${safe(notice)}</p>`:''}`
      +(loaded ? (view==='stock'?stockView():requestView()) : `<section class="card"><h1>${view==='stock'?'Stok Gudang':'Permintaan Bahan'}</h1>${error?'<button type="button" data-refresh>Coba lagi</button>':'<p role="status">Memuat data gudang…</p>'}</section>`);
    root.onclick = event => {
      const button = event.target.closest('button');
      if (!button) return;
      const d = button.dataset;
      if ('refresh' in d) {refresh();return;}
      if (busy) return;
      if ('new' in d) {go('permintaan-bahan');return;}
      if (d.receive) {void receive(d.receive);return;}
      if (d.detail) {const item=catalog.find(x=>x.id===d.detail);if(item)openDetail(item);return;}
      if (d.request) {
        const item=catalog.find(x=>x.id===d.request);
        if (!item) return;
        const type=item.stock>0?'distribution':'procurement';
        if (draft.type!==type) draft.lines=[];
        draft.type=type; addMaterial(item); notice=error=''; go('permintaan-bahan');return;
      }
      if (d.type && d.type!==draft.type) {draft.type=d.type;if(d.type==='distribution')draft.lines=draft.lines.filter(line=>line.material_id && catalog.some(item=>item.id===line.material_id&&item.stock>0));}
      else if ('unlisted' in d) draft.lines.push({name:'',quantity:'',unit:''});
      else if ('remove' in d) draft.lines.splice(Number(d.remove),1);
      else if ('clear' in d) draft=emptyDraft();
      else return;
      error=notice=''; draw();
      if ('unlisted' in d) root.querySelector(`[data-line="${draft.lines.length-1}"][data-field="name"]`)?.focus();
      else if (d.type) root.querySelector(`[data-type="${d.type}"]`)?.focus();
    };
    root.oninput = event => {
      const el=event.target, d=el.dataset;
      if ('line' in d && draft.lines[Number(d.line)]) draft.lines[Number(d.line)][d.field]=el.value;
      if (details.includes(el.name)) draft[el.name]=el.value;
      const filter = {'supply-query':'query','supply-category':'category','supply-status':'status'}[el.id];
      if(filter){filters[filter]=el.value;root.querySelector('#supply-rows').innerHTML=stockRows();}
    };
    root.onchange = event => {
      if(event.target.id!=='supply-material') {root.oninput(event);return;}
      const item=catalog.find(x=>x.id===event.target.value);
      if(item){addMaterial(item);draw();root.querySelector('#supply-material')?.focus();}
    };
    root.onsubmit = event => {if(event.target.id==='supply-form'){event.preventDefault();void submit();}};
  }

  window.baylabSupply = {
    setSession,
    enabled:()=>Boolean(scope),
    view: route => scope ? `<div id="supply-root" data-view="${route==='stok-gudang'?'stock':'request'}"></div>` : '<section class="card"><h1>Akses terbatas</h1><p>Menu Supply Chain tahap ini tersedia bagi akun Formulator pada workspace lokal.</p></section>',
    mount:()=>{draw();if(!loaded && !error && document.querySelector('#supply-root'))refresh();},
  };
})();
