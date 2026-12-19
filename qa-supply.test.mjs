import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { setImmediate } from 'node:timers/promises';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

const source = readFileSync(new URL('./frontend/public/supply.js', import.meta.url), 'utf8');
const stock = [{id:'available',name:'Bahan A <uji>',category:'Contoh',location:'Rak A',code:'A-001',cas:'1',unit:'kg',stock:1,minimum:2,batches:[]},{id:'empty',name:'Bahan B',category:'Contoh',location:'Rak B',code:'B-001',unit:'kg',stock:0,minimum:1,batches:[]}];

function setup() {
  const calls=[];
  const root={dataset:{view:'stock'},innerHTML:'',querySelector:()=>null};
  const user={role:'formulator',email:'formulator@example.test',organization:{slug:'test'}};
  let page = 'stok-gudang';
  const window={baylabFetch:async (path, options)=>{
    calls.push([path,options]);
    if(options.method==='POST') {
      const body=JSON.parse(options.body);
      return Response.json({...body,id:'req-test',status:'submitted',created_at:'2026-12-19T00:00:00Z',items:body.items.map(line=>({...line,name:line.name||'Bahan A',unit:line.unit||'kg'}))},{status:201});
    }
    return Response.json({items:path.endsWith('catalog')?stock:[],illustrative:true});
  }};
  const context={AbortSignal,window,document:{querySelector:selector=>selector==='#supply-root'?root:null},esc:s=>s.replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),go:route=>{
    page=route;root.dataset.view=route==='stok-gudang'?'stock':'request';window.baylabSupply.mount();
  }};
  runInNewContext(source,context);
  const ui=window.baylabSupply;
  const click=dataset=>root.onclick({target:{closest:()=>({dataset})}});
  const input=(value, options)=>root.oninput({target:{value,dataset:{},...options}});
  const send=()=>root.onsubmit({target:{id:'supply-form'},preventDefault(){}});
  return {root,user,calls,ui,click,input,send,route:()=>page};
}

test('catalog renders stock actions and opens the appropriate request type',async()=>{
  const {root,user,ui,click,route}=setup();
  ui.setSession(user,'local');ui.mount(); await setImmediate();
  assert.match(root.innerHTML,/Data contoh ilustratif/);
  assert.match(root.innerHTML,/Bahan A &lt;uji&gt;/);
  assert.match(root.innerHTML,/Di bawah minimum/);
  assert.match(root.innerHTML,/data-request="empty">Ajukan beli/);
  click({request:'available'});
  assert.equal(route(),'permintaan-bahan');
  assert.match(root.innerHTML,/data-type="distribution" aria-pressed="true"/);
  assert.match(root.innerHTML,/Jumlah bahan 1/);
});

test('an out-of-stock item opens procurement and free-text item can be requested',async()=>{
  const {root,user,ui,click,input,send,calls}=setup();
  ui.setSession(user,'local');ui.mount();await setImmediate();
  click({request:'empty'});
  assert.match(root.innerHTML,/data-type="procurement" aria-pressed="true"/);
  click({unlisted:''});
  input('2',{dataset:{line:'0',field:'quantity'}});
  input('Bahan baru',{dataset:{line:'1',field:'name'}});
  input('1.25',{dataset:{line:'1',field:'quantity'}});
  input('kg',{dataset:{line:'1',field:'unit'}});
  input('Evaluasi',{name:'purpose'});input('2027-01-02',{name:'needed_by'});input('Lab',{name:'destination'});
  send();await setImmediate();
  const body=JSON.parse(calls.at(-1)[1].body);
  assert.deepEqual(body.items,[{material_id:'empty',quantity:2},{name:'Bahan baru',quantity:1.25,unit:'kg'}]);
  assert.equal(body.type,'procurement');
  assert.match(root.innerHTML,/Permintaan berhasil diajukan/);
  assert.match(root.innerHTML,/aria-current="step">Diajukan/);
});

test('role check and organization change clear data in memory',async()=>{
  const {root,user,ui,calls}=setup();
  ui.setSession({...user,role:'viewer'},'local');ui.mount();
  assert.equal(calls.length,0);
  assert.match(ui.view('stok-gudang'),/Akses terbatas/);
  ui.setSession(user,'local');ui.mount();await setImmediate();
  ui.setSession({...user,organization:{slug:'new-org'}},'local');ui.mount();
  assert.doesNotMatch(root.innerHTML,/Bahan A/);
  assert.match(root.innerHTML,/Memuat data gudang/);
});
