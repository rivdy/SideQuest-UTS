-- BAYLab cloud lab worksheets (Lembar Uji LKPI). Run AFTER 202611040002_cloud_workspace.sql.
-- Mirrors backend/app/workspace/lab_reports.py. Values are entered by people; nothing is inferred.
-- Lab worksheets are a separate record kind and are never read as model training data.
begin;

alter table public.baylab_records drop constraint if exists baylab_records_kind_check;
alter table public.baylab_records add constraint baylab_records_kind_check
  check (kind in ('formulation','experiment','model_run','lab_report'));

-- Validate one object against a spec: {"field": {"min":0,"max":80}} for text,
-- {"field": {"enum":[...], "default":"..."}} for choices (no default = required).
-- Unknown keys are rejected; text is trimmed; missing optional text becomes ''.
create or replace function baylab_private.lab_object(v jsonb, spec jsonb, label text)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare result jsonb := '{}'::jsonb; k text; rule jsonb; val text;
begin
  if v is null or jsonb_typeof(v) <> 'object' then
    raise exception using errcode='22023', message='Baris '||label||' harus berupa objek.';
  end if;
  if exists(select 1 from jsonb_object_keys(v) x where not spec ? x) then
    raise exception using errcode='22023', message='Field '||label||' tidak dikenal.';
  end if;
  for k, rule in select key, value from jsonb_each(spec) loop
    if rule ? 'enum' then
      if not v ? k then
        if not rule ? 'default' then
          raise exception using errcode='22023', message='Pilihan '||k||' wajib diisi.';
        end if;
        val := rule->>'default';
      elsif jsonb_typeof(v->k) <> 'string' or not (rule->'enum') ? (v->>k) then
        raise exception using errcode='22023', message='Pilihan '||k||' tidak valid.';
      else
        val := v->>k;
      end if;
    else
      if not v ? k then
        if (rule->>'min')::int > 0 then
          raise exception using errcode='22023', message='Isian '||k||' wajib diisi.';
        end if;
        val := '';
      elsif jsonb_typeof(v->k) <> 'string' then
        raise exception using errcode='22023', message='Isian '||k||' harus berupa teks.';
      else
        val := btrim(v->>k, E' \t\r\n');
        if length(val) < (rule->>'min')::int or length(val) > (rule->>'max')::int then
          raise exception using errcode='22023', message='Panjang isian '||k||' tidak sesuai.';
        end if;
      end if;
    end if;
    result := result || jsonb_build_object(k, val);
  end loop;
  return result;
end;
$$;

create or replace function baylab_private.lab_list(v jsonb, k text, spec jsonb, lo int, hi int)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare result jsonb := '[]'::jsonb; item jsonb;
begin
  if not v ? k then
    if lo > 0 then raise exception using errcode='22023', message='Daftar '||k||' wajib diisi.'; end if;
    return result;
  end if;
  if jsonb_typeof(v->k) <> 'array' or jsonb_array_length(v->k) not between lo and hi then
    raise exception using errcode='22023', message='Jumlah baris '||k||' tidak sesuai.';
  end if;
  for item in select value from jsonb_array_elements(v->k) loop
    result := result || jsonb_build_array(baylab_private.lab_object(item, spec, k));
  end loop;
  return result;
end;
$$;

create or replace function public.baylab_lab_report_save(
  p_organization text, p_payload jsonb, p_record_id uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  actor uuid := auth.uid(); member_role text; report jsonb; obs jsonb;
  saved_id uuid; saved_at timestamptz;
  t0 jsonb := '{"min":0}'::jsonb;
  checks jsonb := '{"enum":["Belum diverifikasi","Sesuai","Tidak sesuai"],"default":"Belum diverifikasi"}';
  days jsonb := '{"enum":["0","7","14"]}';
  lists text[] := array['materials','equipment','procedure','trial_results','documents','schedule','process','observations'];
begin
  if actor is null then
    raise exception using errcode='42501', message='Silakan masuk dengan akun organisasi.';
  end if;
  select m.role into member_role from public.baylab_memberships m
    where m.organization_slug=p_organization and m.user_id=actor and m.active for share;
  if member_role is null then
    raise exception using errcode='42501', message='Keanggotaan organisasi tidak aktif.';
  end if;
  if member_role not in ('admin','formulator') then
    raise exception using errcode='42501', message='Akun pembaca tidak dapat mengubah data.';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' or octet_length(p_payload::text) > 131072 then
    raise exception using errcode='22023', message='Payload kosong atau terlalu besar.';
  end if;

  report := baylab_private.lab_object(p_payload - lists, jsonb_build_object(
    'product', t0||'{"min":2,"max":160}', 'batch', '{"min":1,"max":80}'::jsonb,
    'document_no', t0||'{"max":80}', 'revision', t0||'{"max":20}', 'effective_date', t0||'{"max":40}',
    'test_date', t0||'{"max":40}', 'trial_type', t0||'{"max":60}', 'lkt_no', t0||'{"max":60}',
    'protocol', '{"min":2,"max":160}'::jsonb, 'source', '{"min":3,"max":240}'::jsonb,
    'origin', '{"enum":["Pengujian internal","Transkripsi laporan sumber","Data contoh ilustratif"]}'::jsonb,
    'analyst', '{"min":2,"max":120}'::jsonb, 'recorder', t0||'{"max":120}', 'reviewer', t0||'{"max":120}',
    'background', t0||'{"max":3000}', 'objectives', t0||'{"max":2000}', 'batch_size', t0||'{"max":40}',
    'criteria_reference', t0||'{"max":120}', 'conclusion', t0||'{"max":4000}', 'notes', t0||'{"max":6000}'
  ), 'laporan');

  report := report || jsonb_build_object(
    'materials', baylab_private.lab_list(p_payload, 'materials', jsonb_build_object(
      'code', t0||'{"max":40}', 'name', '{"min":1,"max":120}'::jsonb, 'active_pct', t0||'{"max":20}',
      'density', t0||'{"max":20}', 'active_in_product', t0||'{"max":20}', 'weight_pct', t0||'{"max":20}',
      'amount', t0||'{"max":40}', 'batch_no', t0||'{"max":60}', 'supplier', t0||'{"max":120}'), 0, 30),
    'equipment', baylab_private.lab_list(p_payload, 'equipment', jsonb_build_object(
      'category', '{"enum":["Pembuatan","Penyimpanan","Pengujian"]}'::jsonb, 'name', '{"min":1,"max":120}'::jsonb,
      'function', t0||'{"max":160}', 'spec', t0||'{"max":240}', 'calibration', t0||'{"max":40}'), 0, 12),
    'procedure', baylab_private.lab_list(p_payload, 'procedure', jsonb_build_object(
      'instruction', '{"min":1,"max":400}'::jsonb, 'note', t0||'{"max":160}'), 0, 30),
    'trial_results', baylab_private.lab_list(p_payload, 'trial_results', jsonb_build_object(
      'parameter', '{"min":1,"max":80}'::jsonb, 'criterion', t0||'{"max":160}', 'result', t0||'{"max":160}'), 0, 20),
    'documents', baylab_private.lab_list(p_payload, 'documents', jsonb_build_object(
      'kind', '{"enum":["Produksi","Analisa"]}'::jsonb, 'name', '{"min":1,"max":160}'::jsonb,
      'number', t0||'{"max":60}', 'verification', checks), 0, 20),
    'schedule', baylab_private.lab_list(p_payload, 'schedule', jsonb_build_object(
      'day', days, 'date', t0||'{"max":40}', 'temperature', t0||'{"max":20}', 'rh', t0||'{"max":20}',
      'verification', checks), 0, 3),
    'process', baylab_private.lab_list(p_payload, 'process', jsonb_build_object(
      'condition', '{"min":1,"max":80}'::jsonb, 'day', days, 'activity', '{"min":1,"max":240}'::jsonb,
      'verification', checks), 0, 120),
    'observations', baylab_private.lab_list(p_payload, 'observations', jsonb_build_object(
      'condition', '{"min":1,"max":80}'::jsonb, 'group', t0||'{"max":60}', 'parameter', '{"min":1,"max":80}'::jsonb,
      'criterion', t0||'{"max":160}', 'day0', t0||'{"max":240}', 'day7', t0||'{"max":240}', 'day14', t0||'{"max":240}',
      'assessment', '{"enum":["Belum dinilai","Memenuhi","Tidak memenuhi","Perlu tinjauan"],"default":"Belum dinilai"}'::jsonb), 1, 40));

  for obs in select value from jsonb_array_elements(report->'observations') loop
    if obs->>'assessment' <> 'Belum dinilai' and (obs->>'criterion' = ''
       or (obs->>'day0' = '' and obs->>'day7' = '' and obs->>'day14' = '')) then
      raise exception using errcode='22023', message='Penilaian memerlukan kriteria dan hasil pengamatan.';
    end if;
  end loop;
  if (select count(*) <> count(distinct x->>'day') from jsonb_array_elements(report->'schedule') x) then
    raise exception using errcode='22023', message='Setiap hari pengujian hanya boleh dicatat sekali.';
  end if;

  if p_record_id is null then
    insert into public.baylab_records(organization_slug, kind, data, created_by)
      values (p_organization, 'lab_report', report, actor) returning id, created_at into saved_id, saved_at;
  else
    update public.baylab_records set data = report
      where id = p_record_id and organization_slug = p_organization and kind = 'lab_report' and not archived
      returning id, created_at into saved_id, saved_at;
    if saved_id is null then
      raise exception using errcode='P0002', message='Data tidak ditemukan dalam organisasi ini.';
    end if;
  end if;
  insert into public.baylab_audit_events(organization_slug, actor, action, record_id)
    values (p_organization, actor, case when p_record_id is null then 'create_lab_report' else 'update_lab_report' end, saved_id);
  return report || jsonb_build_object('id', saved_id, 'created', extract(epoch from saved_at));
end;
$$;

revoke all on function baylab_private.lab_object(jsonb,jsonb,text) from public,anon,authenticated;
revoke all on function baylab_private.lab_list(jsonb,text,jsonb,int,int) from public,anon,authenticated;
revoke all on function public.baylab_lab_report_save(text,jsonb,uuid) from public,anon,authenticated;
grant execute on function public.baylab_lab_report_save(text,jsonb,uuid) to authenticated;
notify pgrst, 'reload schema';
commit;
