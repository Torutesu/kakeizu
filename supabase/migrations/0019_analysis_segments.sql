-- 公開環境の300秒上限に合わせ、解析済み領域を保存して次の呼出しへ引き継ぐ。
alter table public.koseki_analysis_jobs add column progress jsonb;
alter table public.koseki_analysis_jobs drop constraint koseki_analysis_jobs_status_check;
alter table public.koseki_analysis_jobs add constraint koseki_analysis_jobs_status_check check(status in ('running','queued','success','failed'));
drop function public.finish_koseki_analysis(uuid,uuid,jsonb,text,text);
create or replace function public.claim_koseki_analysis(p_file uuid, p_files uuid[], p_input_key text, p_force boolean default false)
returns jsonb language plpgsql security definer set search_path = public as $$
declare j public.koseki_analysis_jobs; actual uuid[]; token uuid := gen_random_uuid();
begin
  select array_agg(f.id order by f.page_number, f.id) into actual from koseki_files f
  where f.project_id = (select project_id from koseki_files where id=p_file)
    and f.document_group_id = (select document_group_id from koseki_files where id=p_file);
  if auth.uid() is null or p_file is null or p_files is null or p_input_key is null or p_force is null or actual is null or actual <> p_files or actual[1] <> p_file
    or exists (select 1 from unnest(actual) f where not public.can_modify_koseki_file(f))
    or length(p_input_key) <> 64 then
    raise exception 'analysis access denied' using errcode='42501';
  end if;
  insert into koseki_analysis_jobs(file_id,file_ids,input_key,status,started_by,lease_token,lease_until)
    values(p_file,actual,p_input_key,'running',auth.uid(),token,now()+interval '6 minutes')
    on conflict do nothing;
  select * into j from koseki_analysis_jobs where file_id=p_file for update;
  if j.lease_token=token then return to_jsonb(j)||jsonb_build_object('claimed',true); end if;
  if j.status='running' and j.lease_until>now() then
    return to_jsonb(j)||jsonb_build_object('claimed',false);
  end if;
  if j.status='success' and j.input_key=p_input_key and not p_force then
    return to_jsonb(j)||jsonb_build_object('claimed',false);
  end if;
  update koseki_analysis_jobs set file_ids=actual,input_key=p_input_key,status='running',
    started_by=auth.uid(),lease_token=token,lease_until=now()+interval '6 minutes',
    result=case when input_key=p_input_key and not p_force then result else null end,
    progress=case when input_key=p_input_key and not p_force then progress else null end,error=null,updated_at=now() where file_id=p_file returning * into j;
  return to_jsonb(j)||jsonb_build_object('claimed',true);
end $$;

create or replace function public.finish_koseki_analysis(p_file uuid, p_token uuid, p_result jsonb, p_error text, p_model text default null, p_progress jsonb default null, p_continue boolean default false)
returns boolean language plpgsql security definer set search_path=public as $$
declare j public.koseki_analysis_jobs;
begin
  select * into j from koseki_analysis_jobs where file_id=p_file for update;
  if j.file_id is null or j.started_by<>auth.uid() or auth.uid() is null
    or p_continue is null or p_token is null or j.lease_token<>p_token or j.status<>'running' or j.lease_until<=now()
    or exists(select 1 from unnest(j.file_ids) f where not public.can_modify_koseki_file(f)) then
    return false;
  end if;
  update koseki_analysis_jobs set status=case when p_continue then 'queued' when p_error is not null or p_result is null then 'failed' else 'success' end,
    result=p_result,progress=p_progress,error=left(p_error,300),
    updated_at=now() where file_id=p_file;
  -- 結果と一覧の状態を同じトランザクションで確定する。途中停止や旧ワーカーの更新を残さない。
  update koseki_files set analysis_status=case when p_continue then 'pending' when p_error is not null or p_result is null then 'failed' else 'success' end,
    analysis_error=left(p_error,300),
    analyzed_at=now(), person_count=case when p_result is null then null else jsonb_array_length(p_result->'people') end,
    family_count=case when p_result is null then null else jsonb_array_length(p_result->'families') end,
    analysis_model=case when p_result is null then null else p_model end
    where id=any(j.file_ids);
  return true;
end $$;

revoke all on function public.finish_koseki_analysis(uuid,uuid,jsonb,text,text,jsonb,boolean) from public;
grant execute on function public.finish_koseki_analysis(uuid,uuid,jsonb,text,text,jsonb,boolean) to authenticated;
