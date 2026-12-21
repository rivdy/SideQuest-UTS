-- BAYLab cloud supply chain and warehouse (Gudang) role. Run AFTER 202612210001_lab_reports.sql.
-- Mirrors backend/app/workspace/supply.py and warehouse.py. One write entrypoint checks the
-- caller's active membership and role inside PostgreSQL, even when called directly.
begin;

alter table public.baylab_memberships drop constraint if exists baylab_memberships_role_check;
alter table public.baylab_memberships add constraint baylab_memberships_role_check
  check (role in ('admin','formulator','viewer','warehouse'));
alter table public.baylab_records drop constraint if exists baylab_records_kind_check;
alter table public.baylab_records add constraint baylab_records_kind_check
  check (kind in ('formulation','experiment','model_run','lab_report','supply_stock','supply_request','warehouse_profile'));

create or replace function baylab_private.supply_key(v text)
returns text language sql immutable set search_path = '' as $$
  select lower(regexp_replace(btrim(v), '\s+', ' ', 'g'));
$$;

create or replace function baylab_private.positive_amount(v jsonb, k text, allow_zero boolean)
returns numeric language plpgsql immutable set search_path = '' as $$
declare result numeric;
begin
  if jsonb_typeof(v->k) is distinct from 'number' then
    raise exception using errcode='22023', message='Isian '||k||' harus berupa angka.';
  end if;
  result := (v->>k)::numeric;
  if result < 0 or (result = 0 and not allow_zero) or result > 1e9 then
    raise exception using errcode='22023', message='Nilai '||k||' di luar rentang.';
  end if;
  return result;
end;
$$;

create or replace function public.baylab_supply_action(
  p_organization text, p_action text, p_payload jsonb default '{}'::jsonb, p_record_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); member_role text; member_name text;
  row_data public.baylab_records; stock_row public.baylab_records;
  item jsonb; batch jsonb; normalized jsonb; items jsonb := '[]'::jsonb; batches jsonb := '[]'::jsonb;
  kind_name text; needed text; priority text; next_status text; current_status text; note text; key text; qty numeric; updated numeric;
  seen uuid[] := '{}'; registered text[] := '{}'; free_text text[] := '{}'; sign int;
  allowed jsonb := '{"distribution":{"submitted":["approved","rejected"],"approved":["prepared","rejected"],"prepared":["shipped"],"shipped":["received"]},"procurement":{"submitted":["approved","rejected"],"approved":["ordered","rejected"],"ordered":["received"]}}';
begin
  if actor is null then
    raise exception using errcode='42501', message='Silakan masuk dengan akun organisasi.';
  end if;
  select m.role, m.display_name into member_role, member_name from public.baylab_memberships m
    where m.organization_slug=p_organization and m.user_id=actor and m.active for share;
  if member_role is null then
    raise exception using errcode='42501', message='Keanggotaan organisasi tidak aktif.';
  end if;
  if p_action is null or p_action not in ('create_request','save_stock','save_profile','set_status') then
    raise exception using errcode='22023', message='Operasi supply tidak dikenal.';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 32768 then
    raise exception using errcode='22023', message='Payload kosong atau terlalu besar.';
  end if;
  if p_action in ('save_stock','save_profile') and member_role not in ('admin','warehouse') then
    raise exception using errcode='42501', message='Akses ini hanya untuk petugas gudang atau admin.';
  end if;
  if p_action = 'create_request' and member_role <> 'formulator' then
    raise exception using errcode='42501', message='Akses ini hanya untuk formulator.';
  end if;

  if p_action = 'save_profile' then
    perform baylab_private.check_object(p_payload,
      array['name','address','person_in_charge','contact','operating_hours','storage_notes'], array['name']);
    normalized := jsonb_build_object(
      'name', baylab_private.text_field(p_payload,'name',2,120),
      'address', baylab_private.text_field(p_payload,'address',0,300,''),
      'person_in_charge', baylab_private.text_field(p_payload,'person_in_charge',0,120,''),
      'contact', baylab_private.text_field(p_payload,'contact',0,120,''),
      'operating_hours', baylab_private.text_field(p_payload,'operating_hours',0,120,''),
      'storage_notes', baylab_private.text_field(p_payload,'storage_notes',0,1000,''));
    select * into row_data from public.baylab_records r where r.organization_slug=p_organization
      and r.kind='warehouse_profile' and not r.archived order by r.created_at limit 1 for update;
    if found then
      update public.baylab_records set data=normalized where id=row_data.id returning * into row_data;
    else
      insert into public.baylab_records(organization_slug,kind,data,created_by)
        values(p_organization,'warehouse_profile',normalized,actor) returning * into row_data;
    end if;
    insert into public.baylab_audit_events(organization_slug,actor,action,record_id)
      values(p_organization,actor,'warehouse_profile.save',row_data.id);
    return row_data.data || jsonb_build_object('id',row_data.id);

  elsif p_action = 'save_stock' then
    perform baylab_private.check_object(p_payload,
      array['code','name','cas','category','location','unit','stock','minimum','batches'],
      array['code','name','category','location','unit','stock','minimum']);
    if p_payload ? 'batches' then
      if jsonb_typeof(p_payload->'batches') <> 'array' or jsonb_array_length(p_payload->'batches') > 20 then
        raise exception using errcode='22023', message='Daftar batch tidak valid.';
      end if;
      for batch in select value from jsonb_array_elements(p_payload->'batches') loop
        perform baylab_private.check_object(batch, array['number','expiry','coa'], array['number']);
        if batch->'coa' is not null and batch->'coa' <> 'null'::jsonb and jsonb_typeof(batch->'coa') <> 'boolean' then
          raise exception using errcode='22023', message='Status CoA harus berupa boolean.';
        end if;
        key := null;
        if batch->'expiry' is not null and batch->'expiry' <> 'null'::jsonb then
          key := baylab_private.text_field(batch,'expiry',10,10);
          if key !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char(key::date,'YYYY-MM-DD') <> key then
            raise exception using errcode='22023', message='Tanggal kedaluwarsa tidak valid.';
          end if;
        end if;
        batches := batches || jsonb_build_array(jsonb_build_object(
          'number', baylab_private.text_field(batch,'number',1,80), 'expiry', key,
          'coa', case when batch->'coa' is null or batch->'coa'='null'::jsonb then null else batch->'coa' end));
      end loop;
    end if;
    normalized := jsonb_build_object(
      'code', baylab_private.text_field(p_payload,'code',1,40),
      'name', baylab_private.text_field(p_payload,'name',1,200),
      'cas', baylab_private.text_field(p_payload,'cas',0,40,''),
      'category', baylab_private.text_field(p_payload,'category',1,80),
      'location', baylab_private.text_field(p_payload,'location',1,120),
      'unit', baylab_private.text_field(p_payload,'unit',1,20),
      'stock', baylab_private.positive_amount(p_payload,'stock',true),
      'minimum', baylab_private.positive_amount(p_payload,'minimum',true),
      'batches', batches);
    if exists(select 1 from public.baylab_records r where r.organization_slug=p_organization
      and r.kind='supply_stock' and not r.archived and r.id is distinct from p_record_id
      and lower(r.data->>'code') = lower(normalized->>'code')) then
      raise exception using errcode='23505', message='Kode bahan sudah dipakai di gudang ini.';
    end if;
    if p_record_id is null then
      insert into public.baylab_records(organization_slug,kind,data,created_by)
        values(p_organization,'supply_stock',normalized,actor) returning * into row_data;
      key := 'supply_stock.create';
    else
      update public.baylab_records set data=normalized where id=p_record_id and organization_slug=p_organization
        and kind='supply_stock' and not archived returning * into row_data;
      if not found then raise exception using errcode='P0002', message='Bahan tidak ditemukan di gudang organisasi ini.'; end if;
      key := 'supply_stock.update';
    end if;
    insert into public.baylab_audit_events(organization_slug,actor,action,record_id) values(p_organization,actor,key,row_data.id);
    return row_data.data || jsonb_build_object('id',row_data.id);

  elsif p_action = 'create_request' then
    perform baylab_private.check_object(p_payload,
      array['type','items','purpose','needed_by','priority','destination','note'],
      array['type','items','purpose','needed_by','priority','destination']);
    kind_name := baylab_private.text_field(p_payload,'type',1,20);
    if kind_name not in ('distribution','procurement') then raise exception using errcode='22023', message='Jenis permintaan tidak valid.'; end if;
    needed := baylab_private.text_field(p_payload,'needed_by',10,10);
    if needed !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' or to_char(needed::date,'YYYY-MM-DD') <> needed then
      raise exception using errcode='22023', message='Tanggal dibutuhkan harus berformat YYYY-MM-DD.';
    end if;
    priority := baylab_private.text_field(p_payload,'priority',1,10);
    if priority not in ('normal','high') then
      raise exception using errcode='22023', message='Prioritas tidak valid.';
    end if;
    if jsonb_typeof(p_payload->'items') <> 'array' or jsonb_array_length(p_payload->'items') not between 1 and 50 then
      raise exception using errcode='22023', message='Permintaan memerlukan 1 sampai 50 bahan.';
    end if;
    for item in select value from jsonb_array_elements(p_payload->'items') loop
      perform baylab_private.check_object(item, array['material_id','name','quantity','unit'], array['quantity']);
      qty := baylab_private.positive_amount(item,'quantity',false);
      if item->'material_id' is not null and item->'material_id' <> 'null'::jsonb then
        key := baylab_private.text_field(item,'material_id',36,36);
        if key !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
          raise exception using errcode='22023', message='Bahan tidak terdaftar pada katalog gudang.';
        end if;
        select * into stock_row from public.baylab_records r where r.id=key::uuid and r.organization_slug=p_organization
          and r.kind='supply_stock' and not r.archived;
        if not found then raise exception using errcode='22023', message='Bahan tidak terdaftar pada katalog gudang.'; end if;
        if stock_row.id = any(seen) or baylab_private.supply_key(stock_row.data->>'name') = any(free_text) then
          raise exception using errcode='22023', message='Bahan yang sama tidak boleh diajukan lebih dari sekali.';
        end if;
        if item->'unit' is not null and item->'unit' <> 'null'::jsonb
           and baylab_private.text_field(item,'unit',1,200) <> stock_row.data->>'unit' then
          raise exception using errcode='22023', message='Satuan pengajuan harus sama dengan satuan katalog.';
        end if;
        if kind_name = 'distribution' and qty > (stock_row.data->>'stock')::numeric then
          raise exception using errcode='BL409', message='Jumlah pengajuan melebihi stok saat ini.';
        end if;
        seen := seen || stock_row.id;
        registered := registered || baylab_private.supply_key(stock_row.data->>'name');
        items := items || jsonb_build_array(jsonb_build_object('material_id',stock_row.id,
          'name',stock_row.data->>'name','quantity',qty,'unit',stock_row.data->>'unit'));
      else
        if kind_name = 'distribution' then
          raise exception using errcode='22023', message='Distribusi hanya untuk bahan yang terdaftar di gudang.';
        end if;
        if item->'name' is null or item->'name'='null'::jsonb or item->'unit' is null or item->'unit'='null'::jsonb then
          raise exception using errcode='22023', message='Nama dan satuan wajib diisi untuk bahan baru.';
        end if;
        key := baylab_private.supply_key(baylab_private.text_field(item,'name',1,200));
        if key = any(free_text) or key = any(registered) then
          raise exception using errcode='22023', message='Bahan yang sama tidak boleh diajukan lebih dari sekali.';
        end if;
        free_text := free_text || key;
        items := items || jsonb_build_array(jsonb_build_object('material_id',null,
          'name',baylab_private.text_field(item,'name',1,200),'quantity',qty,
          'unit',baylab_private.text_field(item,'unit',1,200)));
      end if;
    end loop;
    normalized := jsonb_build_object('type',kind_name,'items',items,
      'purpose',baylab_private.text_field(p_payload,'purpose',1,1000),
      'needed_by',needed,'priority',priority,
      'destination',baylab_private.text_field(p_payload,'destination',1,200),
      'note',baylab_private.text_field(p_payload,'note',0,2000,''),
      'status','submitted','history','[]'::jsonb,'requester',member_name);
    insert into public.baylab_records(organization_slug,kind,data,created_by)
      values(p_organization,'supply_request',normalized,actor) returning * into row_data;
    insert into public.baylab_audit_events(organization_slug,actor,action,record_id)
      values(p_organization,actor,'supply_request.create',row_data.id);
    return row_data.data || jsonb_build_object('id',row_data.id,'created_at',row_data.created_at);

  else -- set_status
    perform baylab_private.check_object(p_payload, array['status','note'], array['status']);
    next_status := baylab_private.text_field(p_payload,'status',1,20);
    note := baylab_private.text_field(p_payload,'note',0,500,'');
    select * into row_data from public.baylab_records r where r.id=p_record_id and r.organization_slug=p_organization
      and r.kind='supply_request' and not r.archived for update;
    if not found then raise exception using errcode='P0002', message='Permintaan tidak ditemukan dalam organisasi ini.'; end if;
    kind_name := row_data.data->>'type'; current_status := row_data.data->>'status';
    if not coalesce(allowed->kind_name->current_status ? next_status, false) then
      raise exception using errcode='BL409', message='Status tidak dapat diubah dari tahap saat ini.';
    end if;
    if member_role not in ('admin','warehouse') and not (member_role='formulator' and row_data.created_by=actor
       and kind_name='distribution' and next_status='received') then
      raise exception using errcode='42501', message='Akses ini hanya untuk petugas gudang atau admin.';
    end if;
    if next_status = 'rejected' and note = '' then
      raise exception using errcode='22023', message='Alasan penolakan wajib diisi.';
    end if;
    if (kind_name='distribution' and next_status='shipped') or (kind_name='procurement' and next_status='received') then
      sign := case when kind_name='distribution' then -1 else 1 end;
      for item in select value from jsonb_array_elements(row_data.data->'items') loop
        continue when item->'material_id' is null or item->'material_id'='null'::jsonb;
        select * into stock_row from public.baylab_records r where r.id=(item->>'material_id')::uuid
          and r.organization_slug=p_organization and r.kind='supply_stock' and not r.archived for update;
        if not found then raise exception using errcode='BL409', message='Bahan '||(item->>'name')||' tidak lagi ada di gudang.'; end if;
        updated := round((stock_row.data->>'stock')::numeric + sign*(item->>'quantity')::numeric, 6);
        if updated < 0 then raise exception using errcode='BL409', message='Stok '||(item->>'name')||' tidak mencukupi untuk dikirim.'; end if;
        update public.baylab_records set data=data||jsonb_build_object('stock',updated) where id=stock_row.id;
        insert into public.baylab_audit_events(organization_slug,actor,action,record_id) values(p_organization,actor,'supply_stock.move',stock_row.id);
      end loop;
    end if;
    update public.baylab_records set data=data||jsonb_build_object('status',next_status,
      'history',coalesce(data->'history','[]'::jsonb)||jsonb_build_array(jsonb_build_object('status',next_status,
        'at',to_char(now() at time zone 'utc','YYYY-MM-DD"T"HH24:MI:SS"+00:00"'),'role',member_role,'by',member_name,'note',note)))
      where id=row_data.id returning * into row_data;
    insert into public.baylab_audit_events(organization_slug,actor,action,record_id)
      values(p_organization,actor,'supply_request.'||next_status,row_data.id);
    return row_data.data || jsonb_build_object('id',row_data.id,'created_at',row_data.created_at);
  end if;
end;
$$;

revoke all on function baylab_private.supply_key(text) from public,anon,authenticated;
revoke all on function baylab_private.positive_amount(jsonb,text,boolean) from public,anon,authenticated;
revoke all on function public.baylab_supply_action(text,text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.baylab_supply_action(text,text,jsonb,uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
