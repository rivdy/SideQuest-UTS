/* Laboratory worksheets: server persistence, manual assessment, printable source provenance. */
(() => {
  const h = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const fields = {product:'Nama produk',batch:'Batch / formula',document_no:'Nomor dokumen',test_date:'Tanggal awal pengujian',protocol:'Protokol / metode',source:'Sumber data / halaman',analyst:'Dilakukan / dicatat oleh',reviewer:'Diperiksa oleh'};
  const statuses = ['Belum dinilai','Memenuhi','Tidak memenuhi','Perlu tinjauan'];
  let scope='', user=null, provider='', generation=0, reports=[], draft=null, selected='', busy=false, error='', dirty=false;
  const blank = () => ({product:'',batch:'',document_no:'',test_date:'',protocol:'Stress test 14 hari',source:'',origin:'Pengujian internal',analyst:user?.name||'',reviewer:'',conclusion:'',notes:'',observations:['Suhu ruang 25 °C','Oven 60 °C'].flatMap(condition=>['Warna / kejernihan','Bentuk / endapan','Bau / aroma','pH (I / II / III)','Indeks bias (I / II / III)','Kadar H₂O₂ (%)','Kemasan / kebocoran'].map(parameter=>({condition,parameter,criterion:'',day0:'',day7:'',day14:'',assessment:'Belum dinilai'})))});
  const writer = () => user && user.role !== 'viewer';
  const root = () => document.getElementById('lkpi-root');
  const options = (values,value) => values.map(v=>`<option ${v===value?'selected':''}>${h(v)}</option>`).join('');
  async function api(id='',body) {
    const response=await window.baylabFetch('/api/workspace/lab-reports'+(id?'/'+encodeURIComponent(id):''),{method:body?(id?'PUT':'POST'):'GET',headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined,cache:'no-store'});
    const data=await response.json();
    if(!response.ok)throw new Error(typeof data.detail==='string'?data.detail:(data.detail||[]).map(x=>x.msg).join('; ')||'Tidak dapat memuat laporan.');
    return data;
  }
  function sheet(d) {
    if(!d)return '<p>Pilih laporan tersimpan atau buat lembar baru.</p>';
    const conditions=[...new Set(d.observations.map(r=>r.condition))];
    const cell=v=>h(v||'Belum dicatat');
    return `<article class="report card lkpi-sheet"><header><p class="report-kicker">BAYLab AI · Lembar kerja laboratorium</p><h1>Laporan Uji Stabilitas</h1><p>Susunan mengikuti lembar uji LKPI · ${h(d.origin)} · ${selected&&!dirty?'Tersimpan':'Belum disimpan'}</p><table><tbody>${Object.entries(fields).map(([k,label])=>`<tr><th>${label}</th><td>${cell(d[k])}</td></tr>`).join('')}</tbody></table></header><h2>Hasil pengujian dan penilaian</h2><p>Penilaian diisi penguji berdasarkan kriteria yang dicantumkan. Kolom kosong berarti belum dicatat.</p>${conditions.map(condition=>`<h3>${h(condition)}</h3><table><thead><tr><th>Parameter</th><th>Kriteria penerimaan</th><th>Hari 0</th><th>Hari 7</th><th>Hari 14</th><th>Penilaian</th></tr></thead><tbody>${d.observations.filter(r=>r.condition===condition).map(r=>`<tr><td>${h(r.parameter)}</td><td>${cell(r.criterion)}</td><td>${cell(r.day0)}</td><td>${cell(r.day7)}</td><td>${cell(r.day14)}</td><td>${h(r.assessment)}</td></tr>`).join('')}</tbody></table>`).join('')}<h2>Catatan / pembahasan</h2><p class="lkpi-lines">${cell(d.notes)}</p><h2>Kesimpulan dan saran</h2><p class="lkpi-lines">${cell(d.conclusion)}</p><table class="lkpi-sign"><thead><tr><th>Peran</th><th>Nama</th><th>Paraf</th><th>Tanggal</th></tr></thead><tbody><tr><td>Dilakukan / dicatat oleh</td><td>${cell(d.analyst)}</td><td></td><td></td></tr><tr><td>Diperiksa oleh</td><td>${cell(d.reviewer)}</td><td></td><td></td></tr></tbody></table><footer class="report-foot">Sumber: ${cell(d.source)}. Nama pemeriksa bukan tanda persetujuan; paraf dan tanggal diisi saat pemeriksaan.</footer></article>`;
  }
  function draw() {
    if(!root())return;
    if(provider!=='local'){root().innerHTML='<section class="card">Lembar uji ini tersedia pada workspace lokal. <a href="#laporan">Kembali ke laporan</a></section>';return;}
    root().innerHTML=`<div class="no-print"><div class="row between mb"><div><h1>Lembar Uji LKPI</h1><p>Hasil hari 0, 7, dan 14 · penilaian penguji · cetak A4</p></div><a href="#laporan">Laporan analisis</a></div><section class="card mb"><label class="field">Laporan tersimpan<select id="lkpi-select" ${busy?'disabled':''}><option value="">Pilih laporan</option>${reports.map(r=>`<option value="${h(r.id)}" ${r.id===selected?'selected':''}>${h(r.product)} · ${h(r.batch)}</option>`).join('')}</select></label>${writer()?'<button id="lkpi-new" type="button">Buat lembar baru</button>':''}<p id="lkpi-status" role="status">${busy?'Memproses…':h(error)}</p></section>${draft&&writer()?`<form id="lkpi-form" class="card mb"><div class="form-grid">${Object.entries(fields).map(([k,label])=>`<label class="field">${label}<input name="${k}" value="${h(draft[k])}" maxlength="${k==='source'?240: k==='test_date'?40:k==='batch'||k==='document_no'?80:k==='analyst'||k==='reviewer'?120:160}" ${['product','batch','protocol','source','analyst'].includes(k)?'required':''}></label>`).join('')}<label class="field">Asal data<select name="origin">${options(['Pengujian internal','Transkripsi laporan sumber','Data contoh ilustratif'],draft.origin)}</select></label></div><p>Kondisi dan kriteria dapat disesuaikan dengan protokol. Hasil ulangan ditulis I / II / III. Skor organoleptik LKPI: 1 sangat berubah, 2 berubah, 3 cukup berubah, 4 sesuai spesifikasi, 5 tidak berubah. Skor bukan persentase aroma tersisa.</p><div class="table-wrap"><table class="lkpi-editor"><thead><tr><th>Kondisi</th><th>Parameter</th><th>Kriteria</th><th>Hari 0</th><th>Hari 7</th><th>Hari 14</th><th>Penilaian</th></tr></thead><tbody>${draft.observations.map((r,i)=>`<tr>${['condition','parameter','criterion','day0','day7','day14'].map(k=>`<td><textarea aria-label="${h(r.parameter+' '+k+' '+r.condition)}" name="row-${i}-${k}" maxlength="${['condition','parameter'].includes(k)?80:k==='criterion'?160:240}" ${['condition','parameter'].includes(k)?'required':''}>${h(r[k])}</textarea></td>`).join('')}<td><select name="row-${i}-assessment" aria-label="Penilaian ${h(r.parameter+' '+r.condition)}">${options(statuses,r.assessment)}</select></td></tr>`).join('')}</tbody></table></div><label class="field">Catatan / pembahasan<textarea name="notes" maxlength="2000">${h(draft.notes)}</textarea></label><label class="field">Kesimpulan dan saran<textarea name="conclusion" maxlength="2000">${h(draft.conclusion)}</textarea></label><button class="primary" ${busy?'disabled':''}>Simpan laporan</button> <button id="lkpi-preview" type="button">Perbarui pratinjau</button></form>`:''}${draft?'<button id="lkpi-print" type="button" class="primary mb">Cetak / simpan PDF</button>':''}</div><div id="lkpi-preview-area">${sheet(draft)}</div>`;
    root().querySelector('#lkpi-new')?.addEventListener('click',()=>{if(dirty&&!confirm('Buang perubahan yang belum disimpan?'))return;selected='';draft=blank();dirty=true;error='';draw();});
    root().querySelector('#lkpi-select').onchange=e=>{if(dirty&&!confirm('Buang perubahan yang belum disimpan?')){e.target.value=selected;return;}selected=e.target.value;draft=selected?JSON.parse(JSON.stringify(reports.find(r=>r.id===selected))):null;dirty=false;error='';draw();};
    const form=root().querySelector('#lkpi-form');
    form?.addEventListener('input',()=>{read();dirty=true;});
    form?.addEventListener('submit',save);
    root().querySelector('#lkpi-preview')?.addEventListener('click',preview);
    root().querySelector('#lkpi-print')?.addEventListener('click',()=>{preview();window.print();});
  }
  function read() {
    const form=root()?.querySelector('#lkpi-form');if(!form)return;
    const data=new FormData(form);
    for(const k of [...Object.keys(fields),'origin','notes','conclusion'])draft[k]=String(data.get(k)||'');
    draft.observations.forEach((r,i)=>{for(const k of Object.keys(r))r[k]=String(data.get(`row-${i}-${k}`)||'');});
  }
  function preview(){read();const area=document.getElementById('lkpi-preview-area');if(area)area.innerHTML=sheet(draft);}
  async function save(e){
    e.preventDefault();if(busy)return;read();
    const payload=Object.fromEntries([...Object.keys(fields),'origin','notes','conclusion','observations'].map(k=>[k,draft[k]]));
    const token=generation;busy=true;error='';draw();
    try{const saved=await api(selected,payload);if(token!==generation)return;selected=saved.id;draft=saved;reports=[saved,...reports.filter(r=>r.id!==saved.id)];dirty=false;error='Laporan tersimpan.';}catch(e){if(token===generation)error=e.message;}finally{if(token===generation){busy=false;draw();}}
  }
  window.lkpiReports={
    session(next,p){const key=JSON.stringify([next?.organization?.slug,next?.email,p]);if(key!==scope){scope=key;generation++;reports=[];draft=null;selected='';dirty=false;busy=false;error='';}user=next;provider=p;},
    async mount(){draw();if(provider!=='local')return;const token=generation;try{const list=await api();if(token!==generation)return;reports=list;draw();}catch(e){if(token===generation){error=e.message;draw();}}}
  };
  window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue='';}});
  const style=document.createElement('style');style.textContent='.lkpi-editor{min-width:1000px;width:100%;border-collapse:collapse}.lkpi-editor th,.lkpi-editor td{border:1px solid #ddd;padding:6px;vertical-align:top}.lkpi-editor textarea{width:100%;min-width:105px;min-height:70px}.lkpi-editor select{max-width:145px}.lkpi-sheet{margin-top:18px}.lkpi-sheet td,.lkpi-sheet th{overflow-wrap:anywhere}.lkpi-lines{white-space:pre-wrap}.lkpi-sign td{height:48px}@media print{.lkpi-sheet table{table-layout:fixed;font-size:9pt}.lkpi-sheet thead{display:table-header-group}.lkpi-sheet tr{break-inside:avoid}.lkpi-sheet h2,.lkpi-sheet h3{break-after:avoid}.lkpi-sheet{font-size:10pt}.lkpi-sheet th,.lkpi-sheet td{padding:5px}.lkpi-sheet h1{font-size:20pt}}';document.head.appendChild(style);
})();
