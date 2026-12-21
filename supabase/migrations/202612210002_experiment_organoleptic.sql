-- BAYLab cloud: organoleptic observations on experiments. Run AFTER 202611040002_cloud_workspace.sql.
-- Mirrors Organoleptic in backend/app/workspace/schemas.py. Observations are recorded by people;
-- the software never predicts them. Wraps the existing create_experiment action in one transaction.
begin;

create or replace function baylab_private.organoleptic(v jsonb)
returns jsonb language plpgsql immutable set search_path = '' as $$
declare result jsonb := '{}'::jsonb;
begin
  if v is null or v = 'null'::jsonb then return null; end if;
  perform baylab_private.check_object(v,
    array['color','clarity','sediment','phase_separation','odor_note','panelists'], '{}'::text[]);
  result := jsonb_build_object(
    'color', baylab_private.text_field(v,'color',0,60,''),
    'odor_note', baylab_private.text_field(v,'odor_note',0,240,''));
  if v->'clarity' is null or v->'clarity' = 'null'::jsonb then
    result := result || '{"clarity":null}';
  elsif jsonb_typeof(v->'clarity') <> 'string' or v->>'clarity' not in ('jernih','opalesen','keruh') then
    raise exception using errcode='22023', message='Kejernihan tidak valid.';
  else result := result || jsonb_build_object('clarity', v->>'clarity'); end if;
  if v->'sediment' is null or v->'sediment' = 'null'::jsonb then
    result := result || '{"sediment":null}';
  elsif jsonb_typeof(v->'sediment') <> 'string' or v->>'sediment' not in ('tidak ada','sedikit','banyak') then
    raise exception using errcode='22023', message='Endapan tidak valid.';
  else result := result || jsonb_build_object('sediment', v->>'sediment'); end if;
  if v->'phase_separation' is null or v->'phase_separation' = 'null'::jsonb then
    result := result || '{"phase_separation":null}';
  elsif jsonb_typeof(v->'phase_separation') <> 'boolean' then
    raise exception using errcode='22023', message='Pemisahan fase harus berupa boolean.';
  else result := result || jsonb_build_object('phase_separation', v->'phase_separation'); end if;
  if v->'panelists' is null or v->'panelists' = 'null'::jsonb then
    result := result || '{"panelists":null}';
  elsif jsonb_typeof(v->'panelists') <> 'number' or (v->>'panelists')::numeric <> trunc((v->>'panelists')::numeric)
     or (v->>'panelists')::numeric not between 1 and 100 then
    raise exception using errcode='22023', message='Jumlah panelis harus bilangan bulat 1-100.';
  else result := result || jsonb_build_object('panelists', (v->>'panelists')::int); end if;
  return result;
end;
$$;

create or replace function public.baylab_experiment_create(p_organization text, p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare observed jsonb; created jsonb;
begin
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception using errcode='22023', message='Payload harus berupa objek.';
  end if;
  observed := baylab_private.organoleptic(p_payload->'organoleptic');
  -- Membership, role, validation, duplicate checks and audit stay in the reviewed action.
  created := public.baylab_workspace_action(p_organization, 'create_experiment', p_payload - 'organoleptic', null);
  update public.baylab_records set data = data || jsonb_build_object('organoleptic', observed)
    where id = (created->>'id')::uuid and organization_slug = p_organization and kind = 'experiment';
  return created || jsonb_build_object('organoleptic', observed);
end;
$$;

revoke all on function baylab_private.organoleptic(jsonb) from public,anon,authenticated;
revoke all on function public.baylab_experiment_create(text,jsonb) from public,anon,authenticated;
grant execute on function public.baylab_experiment_create(text,jsonb) to authenticated;
notify pgrst, 'reload schema';
commit;
