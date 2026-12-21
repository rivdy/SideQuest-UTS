/* Warehouse (Gudang) pages: request queue, stock management, warehouse profile.
   Status changes and stock moves are decided by the server; this page only offers the
   next steps the workflow allows. */
(() => {
  const h = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const num = v => Number(v).toLocaleString('id-ID', {maximumFractionDigits: 6});
  const when = v => v && Number.isFinite(Date.parse(v)) ? new Intl.DateTimeFormat('id-ID', {dateStyle: 'medium', timeStyle: v.length > 10 ? 'short' : undefined}).format(new Date(v)) : '—';
  const LABELS = {submitted: 'Diajukan', approved: 'Disetujui', prepared: 'Disiapkan', shipped: 'Dikirim', received: 'Diterima', ordered: 'Dipesan', rejected: 'Ditolak'};
  const TONES = {received: 'green', rejected: 'red', ordered: 'amber', shipped: 'blue', prepared: 'blue', approved: 'blue', submitted: 'gray'};
  const NEXT = {
    distribution: {submitted: ['approved', 'rejected'], approved: ['prepared', 'rejected'], prepared: ['shipped'], shipped: ['received']},
    procurement: {submitted: ['approved', 'rejected'], approved: ['ordered', 'rejected'], ordered: ['received']},
  };
  const ACTION = {approved: 'Setujui', rejected: 'Tolak', prepared: 'Tandai disiapkan', shipped: 'Kirim (kurangi stok)', ordered: 'Tandai dipesan', received: 'Tandai diterima'};
  const STEPS = {distribution: ['submitted', 'approved', 'prepared', 'shipped', 'received'], procurement: ['submitted', 'approved', 'ordered', 'received']};
  const PROFILE = [['name', 'Nama gudang', 120, true], ['address', 'Alamat / lokasi', 300], ['person_in_charge', 'Penanggung jawab', 120],
    ['contact', 'Kontak', 120], ['operating_hours', 'Jam operasional', 120]];
  const NAV = [['gudang-antrean', 'Antrean Permintaan', 'clipboard'], ['gudang-stok', 'Kelola Stok', 'box'], ['gudang-profil', 'Profil Gudang', 'home']];

  let scope = '', generation = 0, user = null, loaded = false, busy = false, error = '', notice = '';
  let queue = [], stock = [], profile = null, filter = 'aktif', editing = null, rejecting = '';

  const tag = (text, tone) => `<span class="supply-tag ${tone}">${h(text)}</span>`;
  const status = s => Number(s.stock) <= 0 ? ['Habis', 'red'] : Number(s.stock) < Number(s.minimum) ? ['Di bawah minimum', 'amber'] : ['Tersedia', 'green'];
  const allowed = () => ['admin', 'warehouse'].includes(user?.role);

  async function api(path, body, method) {
    const response = await window.baylabFetch('/api/warehouse/' + path, {
      method: method || (body ? 'POST' : 'GET'), cache: 'no-store', signal: AbortSignal.timeout(15000),
      ...(body ? {headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)} : {}),
    });
    let value;
    try { value = await response.json(); } catch { throw new Error('Server gudang belum tersedia atau koneksi terputus.'); }
    if (!response.ok) throw new Error(typeof value?.detail === 'string' ? value.detail : (value?.detail || []).map(x => x.msg).join('; ') || 'Permintaan tidak berhasil.');
    return value;
  }

  async function load() {
    const token = generation;
    busy = true; error = ''; draw();
    try {
      const [q, s, p] = await Promise.all([api('requests'), api('stock'), api('profile')]);
      if (token !== generation) return;
      queue = q; stock = s; profile = p; loaded = true;
    } catch (e) { if (token === generation) error = e.message; }
    finally { if (token === generation) { busy = false; draw(); } }
  }
  async function run(task, message) {
    if (busy) return;
    const token = generation;
    busy = true; error = notice = ''; draw();
    try { await task(); if (token === generation) notice = message; }
    catch (e) { if (token === generation) error = e.message; }
    finally { if (token === generation) { busy = false; draw(); } }
  }

  /* ---------- Views ---------- */
  function head(title, text) {
    return `<div class="row between mb"><div><h1>${title}</h1><p class="muted">${text}</p></div><button type="button" data-reload ${busy ? 'disabled' : ''}>Muat ulang</button></div>`
      + (error ? `<p class="note amber" role="alert">${h(error)}</p>` : '') + (notice ? `<p class="note" role="status">${h(notice)}</p>` : '')
      + (busy && !loaded ? '<p role="status">Memuat data gudang…</p>' : '');
  }
  function card(r) {
    const steps = STEPS[r.type] || [], step = steps.indexOf(r.status), next = (NEXT[r.type] || {})[r.status] || [];
    const last = (r.history || []).slice(-1)[0];
    return `<article class="supply-history-row"><div class="supply-row-title"><span><strong>${r.type === 'distribution' ? 'Distribusi' : 'Pengadaan'}</strong> · ${h(r.requester)} · ${when(r.created_at)}</span>${tag(LABELS[r.status] || r.status, TONES[r.status] || 'gray')}</div>`
      + `<p>${r.items.map(i => `${h(i.name)} · ${num(i.quantity)} ${h(i.unit)}${i.material_id ? '' : ' <span class="tiny muted">(belum terdaftar)</span>'}`).join('<br>')}</p>`
      + `<small>Untuk ${h(r.purpose)} · Butuh ${when(r.needed_by)} · Prioritas ${r.priority === 'high' ? '<strong>Tinggi</strong>' : 'Normal'} · Tujuan ${h(r.destination)}${r.note ? ' · Catatan: ' + h(r.note) : ''}</small>`
      + (step >= 0 ? `<ol class="supply-steps" aria-label="Tahapan permintaan">${steps.map((k, i) => `<li class="${i <= step ? 'done' : ''}" ${i === step ? 'aria-current="step"' : ''}>${LABELS[k]}</li>`).join('')}</ol>` : '')
      + (last?.note ? `<p class="tiny">${r.status === 'rejected' ? 'Alasan penolakan' : 'Catatan terakhir'}: ${h(last.note)}</p>` : '')
      + (rejecting === r.id
        ? `<form data-reject="${h(r.id)}" class="row" style="gap:8px;flex-wrap:wrap"><input name="note" required maxlength="500" placeholder="Alasan penolakan" aria-label="Alasan penolakan" style="flex:1;min-width:220px"><button class="primary" ${busy ? 'disabled' : ''}>Tolak permintaan</button><button type="button" data-cancel>Batal</button></form>`
        : next.length ? `<div class="row" style="gap:8px;flex-wrap:wrap">${next.map(s => `<button type="button" data-move="${s}" data-id="${h(r.id)}" class="${s === 'rejected' ? '' : 'primary'}" ${busy ? 'disabled' : ''}>${ACTION[s]}</button>`).join('')}</div>` : '')
      + `</article>`;
  }
  function queueView() {
    const open = queue.filter(r => !['received', 'rejected'].includes(r.status));
    const list = filter === 'aktif' ? open : filter === 'selesai' ? queue.filter(r => !open.includes(r)) : queue;
    const counts = s => queue.filter(r => r.status === s).length;
    return head('Antrean Permintaan', 'Permintaan bahan dari formulator. Pengiriman distribusi mengurangi stok; penerimaan pengadaan menambah stok bahan terdaftar.')
      + `<section class="supply-stats mb">${[['Diajukan', counts('submitted')], ['Diproses', open.length - counts('submitted')], ['Prioritas tinggi', open.filter(r => r.priority === 'high').length], ['Selesai', queue.length - open.length]].map(([t, n]) => `<div class="card"><div class="tiny muted">${t}</div><strong style="font-size:24px">${n}</strong></div>`).join('')}</section>`
      + `<section class="card"><div class="row mb" style="gap:8px">${[['aktif', 'Perlu diproses'], ['selesai', 'Selesai / ditolak'], ['semua', 'Semua']].map(([k, t]) => `<button type="button" data-filter="${k}" class="${filter === k ? 'primary' : ''}" aria-pressed="${filter === k}">${t}</button>`).join('')}</div>`
      + (list.length ? list.map(card).join('') : '<p class="muted">Belum ada permintaan pada kelompok ini.</p>') + '</section>';
  }
  const blankStock = () => ({code: '', name: '', cas: '', category: 'Bahan baku', location: '', unit: 'kg', stock: 0, minimum: 0, batches: []});
  function stockForm() {
    const s = editing;
    const field = (k, label, extra = '') => `<label class="field">${label}<input name="${k}" value="${h(s[k])}" ${extra}></label>`;
    return `<form id="wh-stock" class="card mb"><h2>${s.id ? 'Ubah bahan' : 'Tambah bahan'}</h2><div class="form-grid">`
      + field('code', 'Kode bahan', 'required maxlength="40"') + field('name', 'Nama bahan', 'required maxlength="200"') + field('cas', 'No. CAS', 'maxlength="40"')
      + field('category', 'Kategori', 'required maxlength="80"') + field('location', 'Lokasi penyimpanan', 'required maxlength="120"') + field('unit', 'Satuan', 'required maxlength="20"')
      + field('stock', 'Jumlah stok', 'required type="number" min="0" step="any"') + field('minimum', 'Stok minimum', 'required type="number" min="0" step="any"') + '</div>'
      + `<h3>Batch</h3><div class="table-wrap"><table class="supply-table"><thead><tr><th>No. batch</th><th>Kedaluwarsa</th><th>CoA</th><th></th></tr></thead><tbody>${s.batches.map((b, i) => `<tr><td><input name="b-${i}-number" value="${h(b.number)}" required maxlength="80" aria-label="Nomor batch ${i + 1}"></td><td><input type="date" name="b-${i}-expiry" value="${h(b.expiry || '')}" aria-label="Kedaluwarsa batch ${i + 1}"></td><td><select name="b-${i}-coa" aria-label="CoA batch ${i + 1}">${[['', 'Belum dicek'], ['true', 'Ada'], ['false', 'Tidak ada']].map(([v, t]) => `<option value="${v}" ${String(b.coa ?? '') === v ? 'selected' : ''}>${t}</option>`).join('')}</select></td><td><button type="button" data-batch-remove="${i}">Hapus</button></td></tr>`).join('') || '<tr><td colspan="4" class="muted">Belum ada batch.</td></tr>'}</tbody></table></div>`
      + `${s.batches.length < 20 ? '<button type="button" data-batch-add>Tambah batch</button>' : ''}<p class="tiny muted">Mengubah jumlah stok di sini dicatat di audit sebagai penyesuaian (stok opname).</p>`
      + `<div class="row" style="gap:8px"><button class="primary" ${busy ? 'disabled' : ''}>Simpan bahan</button><button type="button" data-stock-cancel>Batal</button></div></form>`;
  }
  function readStock() {
    const form = document.getElementById('wh-stock');
    if (!form || !editing) return;
    const d = new FormData(form);
    for (const k of ['code', 'name', 'cas', 'category', 'location', 'unit']) editing[k] = String(d.get(k) ?? '');
    for (const k of ['stock', 'minimum']) editing[k] = d.get(k) === '' ? '' : Number(d.get(k));
    editing.batches = editing.batches.map((b, i) => ({number: String(d.get(`b-${i}-number`) ?? ''), expiry: String(d.get(`b-${i}-expiry`) || '') || null,
      coa: d.get(`b-${i}-coa`) === '' ? null : d.get(`b-${i}-coa`) === 'true'}));
  }
  function stockView() {
    return head('Kelola Stok', 'Daftar bahan di gudang yang juga tampil di katalog formulator.')
      + (editing ? stockForm() : `<button type="button" class="primary mb" data-stock-new ${busy ? 'disabled' : ''}>Tambah bahan</button>`)
      + `<section class="card"><div class="table-wrap"><table class="supply-table"><thead><tr><th>Kode</th><th>Nama</th><th>Lokasi</th><th>Stok</th><th>Minimum</th><th>Status</th><th>Batch</th><th></th></tr></thead><tbody>`
      + (stock.length ? stock.map(s => { const [t, tone] = status(s); return `<tr><td>${h(s.code)}</td><td>${h(s.name)}${s.cas ? `<br><span class="tiny muted">CAS ${h(s.cas)}</span>` : ''}</td><td>${h(s.location)}</td><td>${num(s.stock)} ${h(s.unit)}</td><td>${num(s.minimum)} ${h(s.unit)}</td><td>${tag(t, tone)}</td><td>${(s.batches || []).length}</td><td><button type="button" data-stock-edit="${h(s.id)}">Ubah</button></td></tr>`; }).join('')
        : '<tr><td colspan="8" class="muted">Belum ada bahan. Tambahkan bahan agar formulator dapat mengajukan permintaan.</td></tr>')
      + '</tbody></table></div></section>';
  }
  function profileView() {
    const p = profile || {};
    return head('Profil Gudang', 'Informasi gudang yang tampil bagi anggota organisasi.')
      + `<form id="wh-profile" class="card"><div class="form-grid">${PROFILE.map(([k, label, max, req]) => `<label class="field">${label}<input name="${k}" value="${h(p[k])}" maxlength="${max}" ${req ? 'required' : ''}></label>`).join('')}</div>`
      + `<label class="field">Catatan penyimpanan <span class="tiny">(suhu, bahan oksidator, APD, dll.)</span><textarea name="storage_notes" maxlength="1000">${h(p.storage_notes)}</textarea></label>`
      + `<button class="primary" ${busy ? 'disabled' : ''}>Simpan profil</button></form>`;
  }

  function draw() {
    const root = document.getElementById('warehouse-root');
    if (!root) return;
    const view = root.dataset.view;
    root.innerHTML = view === 'gudang-stok' ? stockView() : view === 'gudang-profil' ? profileView() : queueView();
    root.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      const d = b.dataset;
      if ('reload' in d) return void load();
      if (d.filter) { filter = d.filter; return draw(); }
      if (d.move === 'rejected') { rejecting = d.id; draw(); return root.querySelector('[data-reject] input')?.focus(); }
      if (d.move) return void run(async () => { const saved = await api(`requests/${encodeURIComponent(d.id)}/status`, {status: d.move, note: ''}); queue = queue.map(r => r.id === saved.id ? saved : r); if (['shipped', 'received'].includes(d.move)) stock = await api('stock'); }, 'Status diperbarui: ' + LABELS[d.move] + '.');
      if ('cancel' in d) { rejecting = ''; return draw(); }
      if ('stockNew' in d) { editing = blankStock(); return draw(); }
      if (d.stockEdit) { editing = JSON.parse(JSON.stringify(stock.find(s => s.id === d.stockEdit))); editing.batches ||= []; return draw(); }
      if ('stockCancel' in d) { editing = null; return draw(); }
      if ('batchAdd' in d) { readStock(); editing.batches.push({number: '', expiry: null, coa: null}); return draw(); }
      if ('batchRemove' in d) { readStock(); editing.batches.splice(Number(d.batchRemove), 1); return draw(); }
    };
    root.onsubmit = e => {
      e.preventDefault();
      const form = e.target;
      if (form.dataset.reject) {
        const id = form.dataset.reject, note = String(new FormData(form).get('note') || '').trim();
        return void run(async () => { const saved = await api(`requests/${encodeURIComponent(id)}/status`, {status: 'rejected', note}); queue = queue.map(r => r.id === saved.id ? saved : r); rejecting = ''; }, 'Permintaan ditolak.');
      }
      if (form.id === 'wh-stock') {
        readStock();
        const {id, ...body} = editing;
        return void run(async () => { const saved = await api(id ? 'stock/' + encodeURIComponent(id) : 'stock', body, id ? 'PUT' : 'POST'); stock = id ? stock.map(s => s.id === id ? saved : s) : [...stock, saved]; editing = null; }, 'Data bahan tersimpan.');
      }
      if (form.id === 'wh-profile') {
        const body = Object.fromEntries([...PROFILE.map(f => f[0]), 'storage_notes'].map(k => [k, String(new FormData(form).get(k) || '').trim()]));
        return void run(async () => { profile = await api('profile', body, 'PUT'); }, 'Profil gudang tersimpan.');
      }
    };
  }

  window.baylabWarehouse = {
    nav: NAV,
    session(next) {
      const key = ['admin', 'warehouse'].includes(next?.role) ? JSON.stringify([next.organization?.slug, next.email]) : '';
      if (key !== scope) { scope = key; generation++; loaded = busy = false; error = notice = rejecting = ''; editing = null; queue = []; stock = []; profile = null; }
      user = next;
    },
    enabled: () => Boolean(scope),
    view: route => allowed() ? `<div id="warehouse-root" data-view="${h(route)}"></div>` : '<section class="card"><h1>Akses terbatas</h1><p>Halaman ini untuk petugas gudang atau admin organisasi.</p></section>',
    mount() { draw(); if (!loaded && !busy && allowed()) load(); },
  };
})();
