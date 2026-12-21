/* Laboratory worksheets: server persistence, manual assessment, and two printable layouts
   that follow the partner's paper forms: the trial worksheet (Lembar Kerja Trial) and the
   stress-test report (Kertas Kerja I-V). Every printed value comes from what people entered. */
(() => {
  const h = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const br = v => h(v).replace(/\r?\n/g, '<br>');
  const lines = v => String(v || '').split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const DAYS = ['0', '7', '14'];
  const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
  const CHECKS = ['Belum diverifikasi', 'Sesuai', 'Tidak sesuai'];
  const STATUSES = ['Belum dinilai', 'Memenuhi', 'Tidak memenuhi', 'Perlu tinjauan'];
  const SAMPLE = 'Data contoh ilustratif';
  const ORIGINS = ['Pengujian internal', 'Transkripsi laporan sumber', SAMPLE];
  const LAYOUTS = [['lkt', 'Lembar Kerja Trial'], ['kus', 'Laporan Uji Stabilitas (Kertas Kerja I–V)']];

  // [key, label, maxlength, required]
  const FIELDS = [
    ['product', 'Nama produk', 160, true], ['batch', 'No. batch / formula', 80, true],
    ['document_no', 'No. dokumen / formulir', 80], ['revision', 'Nomor revisi', 20],
    ['effective_date', 'Tanggal berlaku', 40], ['test_date', 'Tanggal trial / pembuatan', 40],
    ['trial_type', 'Jenis trial', 60], ['lkt_no', 'No. LKT', 60],
    ['protocol', 'Protokol / metode', 160, true], ['batch_size', 'Jumlah per batch / botol', 40],
    ['criteria_reference', 'Referensi kriteria', 120], ['source', 'Sumber data / halaman', 240, true],
    ['analyst', 'Dilakukan oleh', 120, true], ['recorder', 'Dicatat oleh', 120], ['reviewer', 'Direview oleh', 120],
  ];
  const TEXTS = ['origin', 'background', 'objectives', 'notes', 'conclusion'];

  // Column: [key, label, maxlength, required, options, multiline]
  const LISTS = {
    materials: {title: 'Bahan baku', add: 'Tambah bahan', max: 30, cols: [
      ['code', 'Kode bahan', 40], ['name', 'Nama bahan', 120, 1], ['active_pct', '% zat aktif', 20],
      ['density', 'Berat jenis', 20], ['active_in_product', '% zat aktif dalam produk', 20],
      ['weight_pct', '% berat dalam produk', 20], ['amount', 'Jumlah', 40], ['batch_no', 'No. bets', 60],
      ['supplier', 'Supplier', 120]]},
    equipment: {title: 'Alat dan mesin', add: 'Tambah alat', max: 12, cols: [
      ['category', 'Kategori', 0, 1, ['Pembuatan', 'Penyimpanan', 'Pengujian']], ['name', 'Nama alat', 120, 1],
      ['function', 'Fungsi', 160], ['spec', 'Spesifikasi / merk / model / ID', 240, 0, null, 1],
      ['calibration', 'Kalibrasi', 40]]},
    procedure: {title: 'Prosedur trial', add: 'Tambah langkah', max: 30, cols: [
      ['instruction', 'Prosedur', 400, 1, null, 1], ['note', 'Catatan proses', 160]]},
    trial_results: {title: 'Hasil trial (IPC)', add: 'Tambah parameter', max: 20, cols: [
      ['parameter', 'Parameter', 80, 1], ['criterion', 'Kriteria penerimaan', 160], ['result', 'Hasil', 160]]},
    documents: {title: 'Verifikasi dokumen (Kertas Kerja I)', add: 'Tambah dokumen', max: 20, cols: [
      ['kind', 'Jenis', 0, 1, ['Produksi', 'Analisa']], ['name', 'Nama dokumen', 160, 1],
      ['number', 'Nomor dokumen', 60], ['verification', 'Verifikasi', 0, 1, CHECKS]]},
    schedule: {title: 'Tanggal dan kondisi ruang (Kertas Kerja IV)', fixed: true, cols: [
      ['day', 'Hari ke-', 0, 1, DAYS], ['date', 'Tanggal', 40], ['temperature', 'Suhu (°C)', 20],
      ['rh', 'RH (%)', 20], ['verification', 'Verifikasi', 0, 1, CHECKS]]},
    observations: {title: 'Hasil pengamatan stabilitas', add: 'Tambah baris', max: 40, cols: [
      ['condition', 'Kondisi', 80, 1], ['group', 'Kelompok', 60], ['parameter', 'Parameter', 80, 1],
      ['criterion', 'Kriteria', 160], ['day0', 'Hari 0', 240, 0, null, 1], ['day7', 'Hari 7', 240, 0, null, 1],
      ['day14', 'Hari 14', 240, 0, null, 1], ['assessment', 'Penilaian', 0, 1, STATUSES]]},
  };
  const KEYS = [...FIELDS.map(f => f[0]), ...TEXTS, ...Object.keys(LISTS), 'process'];

  let scope = '', user = null, provider = '', org = '', generation = 0, reports = [], draft = null;
  let selected = '', busy = false, error = '', dirty = false, layout = 'lkt';
  const opened = new Set(['ident', 'observations']);

  const blankRow = key => Object.fromEntries(LISTS[key].cols.map(([k, , , , opts]) => [k, opts ? opts[0] : '']));
  const row = (key, values) => ({...blankRow(key), ...values});
  function blank() {
    const conditions = ['Suhu Ruang 25 °C', 'Suhu Oven 60 °C'];
    const params = [['Organoleptis', 'Bentuk'], ['Organoleptis', 'Warna'], ['Organoleptis', 'Bau'], ['', 'pH'],
      ['', 'Refractive index'], ['', 'Bobot jenis'], ['Kemasan', 'Bentuk fisik'], ['Kemasan', 'Kebocoran']];
    const docs = [['Produksi', 'Prosedur Pengolahan Induk'], ['Produksi', 'Prosedur Pengemasan Induk'],
      ['Produksi', 'Lembar Kerja Trial'], ['Analisa', 'Spesifikasi Produk Jadi'],
      ['Analisa', 'Dokumen Acuan atau Referensi yang Digunakan'], ['Analisa', 'Data Hasil Pengujian dan Form Uji Organoleptis']];
    return {
      ...Object.fromEntries([...FIELDS.map(f => f[0]), ...TEXTS].map(k => [k, ''])),
      revision: '00', trial_type: 'Formula', protocol: 'Stress test 14 hari', origin: ORIGINS[0], analyst: user?.name || '',
      materials: [], equipment: [], procedure: [], process: [],
      trial_results: ['Warna', 'Bentuk', 'Bau', 'pH', 'Refractive index'].map(parameter => row('trial_results', {parameter})),
      documents: docs.map(([kind, name]) => row('documents', {kind, name})),
      schedule: DAYS.map(day => row('schedule', {day})),
      observations: conditions.flatMap(condition => params.map(([group, parameter]) => row('observations', {condition, group, parameter}))),
    };
  }
  // Older saved sheets lack the newer sections; fill them without touching saved values.
  function normalize(saved) {
    const d = {...blank(), ...JSON.parse(JSON.stringify(saved))};
    if (d.origin === 'Data contoh') d.origin = SAMPLE;
    for (const key of Object.keys(LISTS)) d[key] = (Array.isArray(d[key]) ? d[key] : []).map(r => row(key, r));
    d.schedule = DAYS.map(day => d.schedule.find(s => s.day === day) || row('schedule', {day}));
    d.process = Array.isArray(d.process) ? d.process : [];
    return d;
  }

  const writer = () => user && user.role !== 'viewer';
  const root = () => document.getElementById('lkpi-root');
  const options = (values, value) => values.map(v => `<option ${v === value ? 'selected' : ''}>${h(v)}</option>`).join('');
  async function api(id = '', body) {
    const response = await window.baylabFetch('/api/workspace/lab-reports' + (id ? '/' + encodeURIComponent(id) : ''), {
      method: body ? (id ? 'PUT' : 'POST') : 'GET', headers: body ? {'Content-Type': 'application/json'} : {},
      body: body ? JSON.stringify(body) : undefined, cache: 'no-store'});
    const data = await response.json();
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : (data.detail || []).map(x => x.msg).join('; ') || 'Tidak dapat memuat laporan.');
    return data;
  }

  /* ---------- Derived views (layout only, no inference) ---------- */
  const conditions = d => [...new Set(d.observations.map(o => o.condition).filter(Boolean))];
  function params(d) {
    const seen = new Map();
    for (const o of d.observations) {
      const key = o.group + '\u0000' + o.parameter, p = seen.get(key);
      if (!p) seen.set(key, {group: o.group, parameter: o.parameter, criterion: o.criterion});
      else if (!p.criterion && o.criterion) p.criterion = o.criterion;
    }
    return [...seen.values()];
  }
  const find = (d, c, p) => d.observations.find(o => o.condition === c && o.group === p.group && o.parameter === p.parameter);
  const sched = (d, day) => d.schedule.find(s => s.day === day) || {};
  function activities(d) {
    const out = [];
    for (const c of conditions(d)) {
      const units = new Map();
      for (const o of d.observations.filter(o => o.condition === c)) {
        const k = o.group || o.parameter;
        if (!units.has(k)) units.set(k, []);
        if (o.group) units.get(k).push(o.parameter.toLowerCase());
      }
      const acts = [...units].map(([k, m]) => ('Melakukan pengujian ' + (m.length ? k.toLowerCase() + ' (' + m.join(', ') + ')' : k)).slice(0, 240));
      for (const day of DAYS) for (const activity of acts) out.push({condition: c, day, activity});
    }
    return out.slice(0, 120);
  }
  const procValue = (d, a) => d.process.find(p => p.condition === a.condition && p.day === a.day && p.activity === a.activity)?.verification || CHECKS[0];

  /* ---------- Print layouts ---------- */
  const check = v => v && v !== CHECKS[0] ? h(v) : '';  // unverified prints blank, to be filled by hand
  function rep(v) {
    const parts = String(v || '').split(/\r?\n|\s\/\s/).map(s => s.trim()).filter(Boolean);
    if (parts.length < 2) return br(v);
    return '<table class="lk-rep"><tbody>' + parts.map((p, i) => `<tr><td>${ROMAN[i] || i + 1}</td><td>${h(p)}</td></tr>`).join('') + '</tbody></table>';
  }
  const strip = (v, u) => String(v || '').trim().replace(new RegExp('\\s*' + u + '$'), '');
  function condLine(s) {
    const t = strip(s.temperature, '°C'), r = strip(s.rh, '%');
    return [h(s.date), [t && 'Suhu ' + h(t) + '°C', r && 'RH ' + h(r) + '%'].filter(Boolean).join(' | ')].filter(Boolean).join('<br>');
  }
  function table(heads, rows, cls = '', foot = '') {
    const body = rows.length ? rows.map(r => '<tr>' + r.map(c => `<td>${c}</td>`).join('') + '</tr>').join('')
      : `<tr><td colspan="${heads.length}" class="lk-empty">Belum diisi</td></tr>`;
    return `<table class="lk-t ${cls}"><thead><tr>${heads.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${body}${foot}</tbody></table>`;
  }
  const kv = rows => '<table class="lk-kv"><tbody>' + rows.map(([k, v]) => `<tr><td>${k}</td><td>: ${h(v)}</td></tr>`).join('') + '</tbody></table>';
  const sampleMark = d => d.origin === SAMPLE ? '<p class="lk-sample">DATA CONTOH ILUSTRATIF — bukan hasil uji laboratorium</p>' : '';
  const page = (head, body) => `<section class="lk-page"><table class="lk-frame"><thead><tr><td>${head}</td></tr></thead><tbody><tr><td>${body}</td></tr></tbody></table></section>`;
  const prodLabel = d => `${d.product} formula ${d.batch}`;

  function signatures(d) {
    const rows = [['Dilakukan oleh', d.analyst], ['Dicatat oleh', d.recorder], ['Direview oleh', d.reviewer]];
    return table(['', 'Nama/Initial', 'Paraf', 'Tanggal'], rows.map(([r, n]) => [r, h(n), '', '']), 'lk-sign');
  }
  function closing(d) {
    const assessed = d.observations.filter(o => o.assessment !== STATUSES[0]);
    return (assessed.length ? '<h4>Penilaian terhadap kriteria penerimaan</h4>' + table(['Kondisi', 'Parameter', 'Kriteria', 'Penilaian'],
      assessed.map(o => [h(o.condition), h([o.group, o.parameter].filter(Boolean).join(' – ')), h(o.criterion), h(o.assessment)])) : '')
      + signatures(d)
      + `<p class="lk-src">Asal data: ${h(d.origin)}. Sumber: ${h(d.source)}. Protokol: ${h(d.protocol)}. Disusun di BAYLab AI; paraf dan tanggal diisi saat pemeriksaan.</p>`;
  }

  function kusHead(d) {
    return `<table class="lk-head"><tbody><tr><td rowspan="3" class="lk-logo">${h(org)}</td><td class="lk-dept">DEPARTEMEN RESEARCH AND DEVELOPMENT</td>`
      + `<td rowspan="3" class="lk-meta">${kv([['No. Dokumen', d.document_no], ['Nomor Revisi', d.revision], ['Tanggal Berlaku', d.effective_date]])}</td></tr>`
      + `<tr><td class="lk-title">LAPORAN UJI STABILITAS<br>${h(String(d.protocol).toUpperCase())}</td></tr>`
      + `<tr><td class="lk-prod">${h(d.product)}<br>Formula ${h(d.batch)}</td></tr></tbody></table>${sampleMark(d)}`;
  }
  function kus(d) {
    const head = kusHead(d), title = (n, t) => `<h2 class="lk-h">KERTAS KERJA ${n}</h2><h3 class="lk-u">${t}</h3>`;
    const docs = kind => table(['No', 'Nama Dokumen', 'Nomor Dokumen', 'Verifikasi'],
      d.documents.filter(x => x.kind === kind).map((x, i) => [i + 1, h(x.name), h(x.number || '-'), check(x.verification)]), 'lk-num');
    const tools = cat => table(['No', 'Nama Alat', 'Fungsi', 'Spesifikasi Alat', 'Kalibrasi'],
      d.equipment.filter(x => x.category === cat).map((x, i) => [i + 1, h(x.name), h(x.function), br(x.spec), h(x.calibration)]), 'lk-num');
    const total = d.batch_size ? `<tr><td colspan="3" class="lk-c"><b>Jumlah</b></td><td>${h(d.batch_size)}</td></tr>` : '';
    const na = d.materials.some(m => Object.values(m).includes('N/A')) ? '<p class="lk-note">* N/A : Not Available</p>' : '';
    const conds = conditions(d), ps = params(d), letter = i => String.fromCharCode(65 + i);

    const kk3 = conds.map((c, ci) => `<h4>${letter(ci)}. Pengujian Sampel Pada ${h(c)}</h4>` + DAYS.map(day => {
      const acts = activities(d).filter(a => a.condition === c && a.day === day);
      const rows = acts.map((a, i) => `<tr><td class="lk-c">${i + 1}</td><td>${h(a.activity + ' ' + prodLabel(d))}</td>`
        + (i ? '' : `<td rowspan="${acts.length}" class="lk-c">${h(sched(d, day).date)}</td>`) + `<td class="lk-c">${check(procValue(d, a))}</td></tr>`).join('');
      return `<table class="lk-t"><thead><tr><th>Tahap</th><th>Aktivitas</th><th>Hari ke-${day}</th><th>Verifikasi</th></tr></thead><tbody>${rows}</tbody></table>`;
    }).join('')).join('');

    const kk5 = DAYS.map(day => {
      const rows = [];
      let group = null;
      for (const p of ps) {
        if (p.group && p.group !== group) rows.push(`<td class="lk-grp">${h(p.group)}</td>` + conds.map(() => '<td></td>').join(''));
        group = p.group;
        const label = p.group ? `– ${h(p.parameter)} :${p.criterion ? '<br>' + h(p.criterion) : ''}`
          : `<b>${h(p.parameter)}</b>${p.criterion ? '<br><b>(' + h(p.criterion) + ')</b>' : ''}`;
        rows.push(`<td>${label}</td>` + conds.map(c => `<td>${rep(find(d, c, p)?.['day' + day])}</td>`).join(''));
      }
      return rows.map((r, i) => '<tr>' + (i ? '' : `<td rowspan="${rows.length}" class="lk-c">${day}</td><td rowspan="${rows.length}" class="lk-c">${h(sched(d, day).date)}</td>`) + r + '</tr>').join('');
    }).join('');

    return [
      page(head, title('I', 'VERIFIKASI DOKUMEN PRODUKSI DAN DOKUMEN ANALISA') + '<h4>A. Dokumen Produksi</h4>' + docs('Produksi') + '<h4>B. Dokumen Analisa</h4>' + docs('Analisa')),
      page(head, title('II', 'VERIFIKASI BAHAN DAN PERALATAN') + '<h4>A. VERIFIKASI BAHAN</h4>'
        + kv([['Nama produk / bahan', d.product], ['No. Batch', d.batch], ['Tanggal pembuatan', d.test_date]])
        + table(['Kode Bahan', 'Nomor Batch', 'Komposisi', 'Jumlah per Botol (Satuan Berat atau Volume)'], d.materials.map(m => [h(m.code), h(m.batch_no), h(m.name), h(m.amount)]), '', total)
        + na + '<h4>B. VERIFIKASI PERALATAN UJI STABILITAS</h4>' + tools('Penyimpanan') + '<h4>C. ALAT PENGUJIAN</h4>' + tools('Pengujian')),
      page(head, title('III', 'VERIFIKASI TAHAPAN PROSES') + kk3),
      page(head, title('IV', 'VERIFIKASI KONDISI RUANGAN UJI') + '<h4>A. Kondisi Ruang Laboratorium R&amp;D</h4>'
        + table(['Tahap', 'Tanggal', 'Suhu °C', 'RH (%)', 'Verifikasi'], d.schedule.map(s => ['Hari ke-' + s.day, h(s.date), h(strip(s.temperature, '°C')), h(strip(s.rh, '%')), check(s.verification)]), 'lk-center')),
      page(head, title('V', 'HASIL PENGUJIAN DAN PENGOLAHAN DATA') + `<h4>A. Formula ${h(d.batch)}</h4>`
        + `<table class="lk-t lk-results"><thead><tr><th rowspan="2">Lama Penyimpanan (Hari)</th><th rowspan="2">Tanggal Pengujian</th><th rowspan="2">Parameter</th><th colspan="${conds.length || 1}">Formula ${h(d.batch)}</th></tr>`
        + `<tr>${conds.map(c => `<th>${h(c)}</th>`).join('')}</tr></thead><tbody>${kk5}</tbody></table>` + closing(d)),
    ].join('');
  }

  function lktHead(d) {
    return `<table class="lk-head lk-head-lkt"><tbody><tr><td colspan="2" class="lk-c"><b>FORMULIR</b></td><td colspan="2"></td></tr>`
      + `<tr><td rowspan="3" class="lk-logo">${h(org)}</td><td rowspan="3" class="lk-title">LEMBAR KERJA TRIAL</td><td>No. Formulir</td><td>${h(d.document_no)}</td></tr>`
      + `<tr><td>No. Revisi</td><td>${h(d.revision)}</td></tr><tr><td>Tanggal Berlaku</td><td>${h(d.effective_date)}</td></tr>`
      + `<tr><td>Nama Produk</td><td>: ${h(d.product)}</td><td>Trial</td><td>: ${h(d.trial_type)}</td></tr>`
      + `<tr><td>No Batch/Formula</td><td>: ${h(d.batch)}</td><td>No. LKT</td><td>: ${h(d.lkt_no)}</td></tr>`
      + `<tr><td>Tanggal Trial</td><td>: ${h(d.test_date)}</td><td>Pembuat</td><td>: ${h(d.analyst)}</td></tr></tbody></table>${sampleMark(d)}`;
  }
  function lkt(d) {
    const ps = params(d).filter(p => p.criterion);
    const criteria = ps.map((p, i) => {
      const proc = p.group || p.parameter, span = i && (ps[i - 1].group || ps[i - 1].parameter) === proc ? 0 : ps.slice(i).findIndex(q => (q.group || q.parameter) !== proc);
      const n = span === -1 ? ps.length - i : span;
      return '<tr>' + (n ? `<td rowspan="${n}" class="lk-c">${h(proc)}</td>` : '') + `<td class="lk-c">${h(p.parameter)}</td><td class="lk-c">${h(p.criterion)}</td><td class="lk-c"><i>${h(d.criteria_reference)}</i></td></tr>`;
    }).join('');
    const stress = conditions(d).map(c => {
      const obs = d.observations.filter(o => o.condition === c);
      const unused = day => obs.every(o => !o['day' + day]) && obs.some(o => DAYS.some(x => o['day' + x]));
      const cells = f => DAYS.map(day => unused(day) ? '<td class="lk-na"></td>' : `<td>${f(day)}</td>`).join('');
      const rows = [`<td>Tanggal dan Kondisi Pengujian</td>${cells(day => condLine(sched(d, day)))}`,
        ...obs.map(o => `<td>${h(o.parameter)}</td>${cells(day => rep(o['day' + day]))}`)];
      return rows.map((r, i) => '<tr>' + (i ? '' : `<td rowspan="${rows.length}" class="lk-cond">${h(c)}</td>`) + r + '</tr>').join('');
    }).join('');
    const goals = lines(d.objectives), concl = lines(d.conclusion);
    const paras = v => String(v || '').split(/\r?\n\s*\r?\n|\r?\n/).map(s => s.trim()).filter(Boolean).map(p => `<p class="lk-p">${h(p)}</p>`).join('') || '<p class="lk-empty">Belum diisi</p>';
    const body = '<h3>I. Latar Belakang</h3>' + paras(d.background)
      + '<h3>II. Tujuan Trial</h3>' + (goals.length ? '<ol>' + goals.map(g => `<li>${h(g)}</li>`).join('') + '</ol>' : '<p class="lk-empty">Belum diisi</p>')
      + '<h3>III. Bahan dan Mesin</h3><h4>1. Bahan Baku</h4>'
      + table(['Nama Bahan', '% Zat Aktif', 'Berat Jenis', '% Zat Aktif Dalam Produk', '% Berat Dalam Produk', 'Jumlah' + (d.batch_size ? ' (' + h(d.batch_size) + ')' : ''), 'No. Bets', 'Supplier'],
        d.materials.map(m => [h(m.name), h(m.active_pct), h(m.density), h(m.active_in_product), h(m.weight_pct), h(m.amount), h(m.batch_no), h(m.supplier)]), 'lk-center')
      + '<h4>2. Mesin</h4>' + table(['Nama Mesin', 'Merk / Model / ID', 'Fungsi'], d.equipment.filter(x => x.category === 'Pembuatan').map(x => [h(x.name), br(x.spec), h(x.function)]))
      + '<h3>IV. Kriteria Penerimaan</h3>' + `<table class="lk-t"><thead><tr><th>Prosedur</th><th>Parameter yang Diamati</th><th>Kriteria Penerimaan</th><th>Reference</th></tr></thead><tbody>${criteria || '<tr><td colspan="4" class="lk-empty">Belum diisi</td></tr>'}</tbody></table>`
      + '<h3>V. Prosedur Trial</h3>' + table(['No', 'Prosedur', 'Catatan Proses', 'Paraf Pelaksana'], d.procedure.map((s, i) => [i + 1 + '.', br(s.instruction), h(s.note), '']), 'lk-proc')
      + '<h3>VI. Hasil Trial</h3>' + table(['Parameter yang Diamati', 'Kriteria Penerimaan', 'Hasil'], d.trial_results.map(r => [h(r.parameter), h(r.criterion), h(r.result)]), 'lk-center lk-narrow')
      + `<table class="lk-t lk-stress"><thead><tr><th colspan="5">HASIL UJI STABILITAS ${h(String(d.protocol).toUpperCase())}</th></tr><tr><th colspan="2">Jenis Pengujian</th>${DAYS.map(x => `<th>Hari ke-${x}</th>`).join('')}</tr></thead><tbody>${stress}</tbody></table>`
      + '<p class="lk-note">*beri skor 1 (sangat berubah), 2 (berubah), 3 (cukup berubah), 4 (sesuai spek), 5 (tidak terjadi perubahan)</p>'
      + '<h3>VII. Catatan/Pembahasan</h3>' + paras(d.notes)
      + '<h3>VIII. Kesimpulan dan Saran</h3>' + (concl.length > 1 ? '<ol>' + concl.map(c => `<li>${h(c)}</li>`).join('') + '</ol>' : paras(d.conclusion))
      + closing(d);
    return page(lktHead(d), body);
  }
  const render = d => d ? (layout === 'kus' ? kus(d) : lkt(d)) : '<p>Pilih laporan tersimpan atau buat lembar baru.</p>';

  // Page footers use CSS page-margin boxes, added only while this sheet is being printed.
  function pageStyle(d) {
    const q = s => '"' + String(s).replace(/[\\"]/g, '\\$&').replace(/[\r\n]+/g, ' ') + '"';
    const left = layout === 'kus'
      ? `@bottom-left{content:${q('Kertas Kerja Uji Stabilitas ' + prodLabel(d))};font:italic 8pt Arial,sans-serif}`
      : '@bottom-center{content:"CONFIDENTIAL";font:bold 9pt Arial,sans-serif}';
    return `@media print{@page{size:A4;margin:12mm 12mm 16mm;${left}@bottom-right{content:"Halaman " counter(page) " dari " counter(pages);font:8pt Arial,sans-serif}}}`;
  }
  function printSheet() {
    read();
    const area = document.getElementById('lkpi-preview-area');
    if (area) area.innerHTML = render(draft);
    const style = document.createElement('style');
    style.textContent = pageStyle(draft);
    document.head.append(style);
    window.addEventListener('afterprint', () => style.remove(), {once: true});
    window.print();
  }

  /* ---------- Editor ---------- */
  function control(name, value, max, req, opts, area, label) {
    const a = `name="${name}" aria-label="${h(label)}"`;
    if (opts) return `<select ${a}>${options(opts, value)}</select>`;
    if (area) return `<textarea ${a} maxlength="${max}" ${req ? 'required' : ''}>${h(value)}</textarea>`;
    return `<input ${a} value="${h(value)}" maxlength="${max}" ${req ? 'required' : ''}>`;
  }
  const section = (id, title, inner) => `<details class="card mb lk-sec" data-sec="${id}" ${opened.has(id) ? 'open' : ''}><summary><strong>${title}</strong></summary>${inner}</details>`;
  function listEditor(key, note = '') {
    const L = LISTS[key], rows = draft[key];
    const cells = (r, i) => L.cols.map(([k, label, max, req, opts, area]) => '<td>' + (L.fixed && k === 'day'
      ? `Hari ke-${h(r.day)}<input type="hidden" name="${key}-${i}-day" value="${h(r.day)}">`
      : control(`${key}-${i}-${k}`, r[k], max, req, opts, area, label + ' baris ' + (i + 1))) + '</td>').join('');
    return section(key, `${L.title} <span class="tiny">(${rows.length})</span>`, note
      + `<div class="table-wrap"><table class="lkpi-editor"><thead><tr>${L.cols.map(c => `<th>${c[1]}</th>`).join('')}${L.fixed ? '' : '<th></th>'}</tr></thead><tbody>`
      + rows.map((r, i) => `<tr>${cells(r, i)}${L.fixed ? '' : `<td><button type="button" data-del="${key}" data-i="${i}" aria-label="Hapus baris ${i + 1}">Hapus</button></td>`}</tr>`).join('')
      + `</tbody></table></div>${L.fixed || rows.length >= L.max ? '' : `<button type="button" data-add="${key}">${L.add}</button>`}`);
  }
  function processEditor() {
    const acts = activities(draft);
    return section('process', 'Verifikasi tahapan proses (Kertas Kerja III)', '<p class="tiny">Aktivitas disusun dari parameter pengamatan. Pilih <em>Sesuai</em> hanya setelah aktivitas benar-benar dilakukan sesuai prosedur.</p>'
      + '<div class="table-wrap"><table class="lkpi-editor"><thead><tr><th>Kondisi</th><th>Hari</th><th>Aktivitas</th><th>Verifikasi</th></tr></thead><tbody>'
      + acts.map(a => `<tr><td>${h(a.condition)}</td><td>${a.day}</td><td>${h(a.activity)}</td><td><select data-proc data-c="${h(a.condition)}" data-d="${a.day}" data-a="${h(a.activity)}" aria-label="Verifikasi ${h(a.activity)} ${h(a.condition)} hari ${a.day}">${options(CHECKS, procValue(draft, a))}</select></td></tr>`).join('')
      + '</tbody></table></div>');
  }
  function editor() {
    const area = (name, label, max, hint = '') => `<label class="field">${label}${hint ? ` <span class="tiny">${hint}</span>` : ''}<textarea name="${name}" maxlength="${max}">${h(draft[name])}</textarea></label>`;
    return `<form id="lkpi-form">`
      + section('ident', 'Identitas dokumen dan sampel', `<div class="form-grid">${FIELDS.map(([k, label, max, req]) => `<label class="field">${label}${control(k, draft[k], max, req, null, false, label)}</label>`).join('')}`
        + `<label class="field">Asal data${control('origin', draft.origin, 0, 1, ORIGINS, false, 'Asal data')}</label></div>`)
      + section('background', 'Latar belakang dan tujuan trial', area('background', 'Latar belakang', 3000) + area('objectives', 'Tujuan trial', 2000, 'satu tujuan per baris'))
      + listEditor('materials') + listEditor('equipment', '<p class="tiny">Pembuatan tampil sebagai Mesin di Lembar Kerja Trial; Penyimpanan dan Pengujian tampil di Kertas Kerja II.</p>')
      + listEditor('procedure') + listEditor('trial_results') + listEditor('documents') + listEditor('schedule')
      + listEditor('observations', '<p class="tiny">Ulangan ditulis per baris atau dipisah " / " (contoh: 4,45 / 4,45 / 4,44) dan dicetak sebagai I, II, III. Skor organoleptis ditulis dalam kurung, misalnya <em>Cairan (5)</em>: 1 sangat berubah, 2 berubah, 3 cukup berubah, 4 sesuai spek, 5 tidak berubah. Skor bukan persentase aroma tersisa. Kelompok mengelompokkan parameter (Organoleptis, Kemasan).</p>')
      + processEditor()
      + section('closing', 'Catatan, pembahasan, kesimpulan', area('notes', 'Catatan / pembahasan', 6000, 'pisahkan paragraf dengan baris baru') + area('conclusion', 'Kesimpulan dan saran', 4000, 'satu butir per baris'))
      + `<button class="primary" ${busy ? 'disabled' : ''}>Simpan laporan</button> <button id="lkpi-preview" type="button">Perbarui pratinjau</button></form>`;
  }

  function draw() {
    if (!root()) return;
    if (provider !== 'local') { root().innerHTML = '<section class="card">Lembar uji ini tersedia pada workspace lokal. <a href="#laporan">Kembali ke laporan</a></section>'; return; }
    root().innerHTML = `<div class="no-print"><div class="row between mb"><div><h1>Lembar Uji LKPI</h1><p>Lembar Kerja Trial dan Laporan Uji Stabilitas · hasil hari 0, 7, 14 · cetak A4</p></div><a href="#laporan">Laporan analisis</a></div>`
      + `<section class="card mb"><label class="field">Laporan tersimpan<select id="lkpi-select" ${busy ? 'disabled' : ''}><option value="">Pilih laporan</option>${reports.map(r => `<option value="${h(r.id)}" ${r.id === selected ? 'selected' : ''}>${h(r.product)} · ${h(r.batch)}</option>`).join('')}</select></label>`
      + `${writer() ? '<button id="lkpi-new" type="button">Buat lembar baru</button>' : ''}<p id="lkpi-status" role="status">${busy ? 'Memproses…' : h(error)}</p></section>`
      + (draft && writer() ? editor() : '')
      + (draft ? `<section class="card mb lk-print"><fieldset><legend>Format cetak</legend>${LAYOUTS.map(([v, label]) => `<label><input type="radio" name="lk-layout" value="${v}" ${layout === v ? 'checked' : ''}> ${label}</label>`).join(' ')}</fieldset>`
        + '<button id="lkpi-print" type="button" class="primary">Cetak / simpan PDF</button><p class="tiny">Di dialog cetak, matikan <em>Header dan footer</em> bawaan browser agar nomor halaman formulir terlihat rapi.</p></section>' : '')
      + `</div><div id="lkpi-preview-area" class="lk-doc">${render(draft)}</div>`;

    root().querySelector('#lkpi-new')?.addEventListener('click', () => {
      if (dirty && !confirm('Buang perubahan yang belum disimpan?')) return;
      selected = ''; draft = blank(); dirty = true; error = ''; draw();
    });
    root().querySelector('#lkpi-select').onchange = e => {
      if (dirty && !confirm('Buang perubahan yang belum disimpan?')) { e.target.value = selected; return; }
      selected = e.target.value; draft = selected ? normalize(reports.find(r => r.id === selected)) : null; dirty = false; error = ''; draw();
    };
    root().querySelectorAll('[name=lk-layout]').forEach(el => el.addEventListener('change', () => { layout = el.value; preview(); }));
    root().querySelector('#lkpi-print')?.addEventListener('click', printSheet);
    root().querySelectorAll('details[data-sec]').forEach(el => el.addEventListener('toggle', () => opened[el.open ? 'add' : 'delete'](el.dataset.sec)));
    const form = root().querySelector('#lkpi-form');
    if (!form) return;
    form.addEventListener('input', () => { read(); dirty = true; });
    form.addEventListener('submit', save);
    form.addEventListener('click', e => {
      const b = e.target.closest('[data-add],[data-del]');
      if (!b) return;
      read();
      if (b.dataset.add) {
        const key = b.dataset.add, last = draft[key][draft[key].length - 1];
        draft[key].push(key === 'observations' ? row(key, {condition: last?.condition || ''}) : blankRow(key));
      } else draft[b.dataset.del].splice(+b.dataset.i, 1);
      dirty = true; draw();
    });
    root().querySelector('#lkpi-preview').addEventListener('click', () => { read(); draw(); });
  }
  function read() {
    const form = root()?.querySelector('#lkpi-form');
    if (!form || !draft) return;
    const data = new FormData(form), get = n => String(data.get(n) ?? '');
    for (const k of [...FIELDS.map(f => f[0]), ...TEXTS]) if (data.has(k)) draft[k] = get(k);
    for (const [key, L] of Object.entries(LISTS)) draft[key].forEach((r, i) => {
      for (const [k] of L.cols) if (data.has(`${key}-${i}-${k}`)) r[k] = get(`${key}-${i}-${k}`);
    });
    draft.process = [...form.querySelectorAll('[data-proc]')]
      .map(el => ({condition: el.dataset.c, day: el.dataset.d, activity: el.dataset.a, verification: el.value}))
      .filter(p => p.verification !== CHECKS[0]);
  }
  function preview() { read(); const area = document.getElementById('lkpi-preview-area'); if (area) area.innerHTML = render(draft); }
  async function save(e) {
    e.preventDefault();
    if (busy) return;
    read();
    const payload = Object.fromEntries(KEYS.map(k => [k, draft[k]]));
    const token = generation;
    busy = true; error = ''; draw();
    try {
      const saved = await api(selected, payload);
      if (token !== generation) return;
      selected = saved.id; draft = normalize(saved); reports = [saved, ...reports.filter(r => r.id !== saved.id)]; dirty = false; error = 'Laporan tersimpan.';
    } catch (err) { if (token === generation) error = err.message; } finally { if (token === generation) { busy = false; draw(); } }
  }

  window.lkpiReports = {
    session(next, p) {
      const key = JSON.stringify([next?.organization?.slug, next?.email, p]);
      if (key !== scope) { scope = key; generation++; reports = []; draft = null; selected = ''; dirty = false; busy = false; error = ''; }
      user = next; provider = p; org = next?.organization?.name || '';
    },
    async mount() {
      draw();
      if (provider !== 'local') return;
      const token = generation;
      try { const list = await api(); if (token !== generation) return; reports = list; draw(); } catch (e) { if (token === generation) { error = e.message; draw(); } }
    },
  };
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  const style = document.createElement('style');
  style.textContent = '.lkpi-editor{width:100%;border-collapse:collapse}.lkpi-editor th,.lkpi-editor td{border:1px solid #ddd;padding:6px;vertical-align:top;text-align:left}.lkpi-editor input,.lkpi-editor select{width:100%;min-width:90px}.lkpi-editor textarea{width:100%;min-width:110px;min-height:60px}.lk-sec summary{cursor:pointer}.lk-sec[open] summary{margin-bottom:10px}.lk-print fieldset{border:0;padding:0;margin:0 0 12px;display:flex;gap:18px;flex-wrap:wrap}'
    + '.lk-doc{font-family:Arial,Helvetica,sans-serif;color:#000;font-size:12px;line-height:1.35}.lk-page{background:#fff;max-width:210mm;margin:0 auto 20px;padding:12mm;box-shadow:0 1px 6px rgba(0,0,0,.18)}'
    + '.lk-frame{width:100%;border-collapse:collapse}.lk-frame>thead>tr>td,.lk-frame>tbody>tr>td{padding:0;border:0;vertical-align:top}'
    + '.lk-head{width:100%;border-collapse:collapse;margin-bottom:12px}.lk-head td{border:1px solid #000;padding:3px 6px;vertical-align:middle;font-size:11px}.lk-logo{width:20%;text-align:center;font-weight:700;font-size:13px!important}.lk-dept{text-align:center;font-style:italic;font-weight:700;font-size:10px!important}.lk-title{text-align:center;font-weight:700;font-size:13px!important}.lk-prod{text-align:center;font-weight:700}.lk-meta{width:27%}.lk-head .lk-kv td{border:0;padding:1px 2px;font-size:10px}'
    + '.lk-kv{border-collapse:collapse;margin:4px 0 8px}.lk-kv td{padding:1px 6px 1px 0}'
    + '.lk-t{width:100%;border-collapse:collapse;margin:6px 0 12px}.lk-t th,.lk-t td{border:1px solid #000;padding:3px 6px;vertical-align:middle;text-align:left}.lk-t th{background:#d9d9d9;text-align:center}.lk-t.lk-center td,.lk-t .lk-c{text-align:center}.lk-num td:first-child{text-align:center;width:6%}.lk-results td.lk-c{width:12%}.lk-narrow{width:75%;margin-left:auto;margin-right:auto}'
    + '.lk-t td:has(>.lk-rep){padding:0}.lk-rep{width:100%;border-collapse:collapse}.lk-rep td{border:0!important;border-bottom:1px solid #000!important;padding:1px 6px}.lk-rep tr:last-child td{border-bottom:0!important}.lk-rep td:first-child{width:26px;border-right:1px solid #000!important}'
    + '.lk-na{background:#111}.lk-grp{font-weight:700}.lk-cond{font-weight:400;width:12%}.lk-proc td:nth-child(1){width:6%;text-align:center}.lk-proc td:nth-child(4){width:14%}'
    + '.lk-h{text-align:center;font-size:13px;margin:6px 0 0}.lk-u{text-align:center;text-decoration:underline;font-size:13px;margin:0 0 12px}.lk-doc h3{font-size:12.5px;margin:14px 0 4px}.lk-doc h4{font-size:12px;margin:10px 0 4px}.lk-doc ol{margin:4px 0;padding-left:22px}'
    + '.lk-p{text-align:justify;text-indent:2em;margin:4px 0}.lk-note{font-size:9.5px;margin:2px 0 10px}.lk-src{font-size:9px;color:#333;margin-top:10px}.lk-empty{text-align:center;color:#666;font-style:italic}'
    + '.lk-sample{border:2px solid #b00;color:#b00;text-align:center;font-weight:700;margin:0 0 10px;padding:2px}.lk-sign{width:75%;margin:18px auto 6px}.lk-sign td{height:26px}.lk-sign td:first-child{width:24%}'
    + '@media print{.lk-page{box-shadow:none;margin:0;padding:0;max-width:none}.lk-page+.lk-page{break-before:page}.lk-doc{font-size:9.5pt}.lk-t tr,.lk-rep{break-inside:avoid}.lk-doc h3,.lk-doc h4,.lk-h,.lk-u{break-after:avoid}.lk-t th,.lk-na,.lk-sample{-webkit-print-color-adjust:exact;print-color-adjust:exact}}';
  document.head.appendChild(style);
})();
