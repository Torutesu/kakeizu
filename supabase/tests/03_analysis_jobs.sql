\set ON_ERROR_STOP on
begin;
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$
declare
  f uuid := 'dddddddd-0000-0000-0000-000000000001';
  j jsonb; again jsonb;
begin
  j := public.claim_koseki_analysis(f,array[f],repeat('a',64));
  if not (j->>'claimed')::boolean then raise exception '初回claim失敗'; end if;
  again := public.claim_koseki_analysis(f,array[f],repeat('a',64));
  if (again->>'claimed')::boolean then raise exception '重複実行'; end if;
  if public.finish_koseki_analysis(f,gen_random_uuid(),'{"people":[],"families":[]}',null) then raise exception '他のリースで完了'; end if;
  if public.finish_koseki_analysis(f,null,'{}',null) then raise exception 'nullトークンで完了'; end if;
  if not public.finish_koseki_analysis(f,(j->>'lease_token')::uuid,'{"people":[],"families":[]}',null) then raise exception '完了保存失敗'; end if;
  again := public.claim_koseki_analysis(f,array[f],repeat('a',64));
  if (again->>'claimed')::boolean or again->'result' is null then raise exception '保存結果を再利用できない'; end if;
  -- 分割の途中結果と失敗領域を保存でき、強制再解析だけがそれを捨てる。
  j := public.claim_koseki_analysis(f,array[f],repeat('a',64),true);
  if not public.finish_koseki_analysis(f,(j->>'lease_token')::uuid,'{"people":[],"families":[]}',null,null,'{"remaining":[1]}',true) then raise exception '継続保存失敗'; end if;
  if (select status from koseki_analysis_jobs where file_id=f) <> 'queued' then raise exception '継続状態不正'; end if;
  if (select analysis_status from koseki_files where id=f) <> 'pending' then raise exception '原本状態不正'; end if;
  j := public.claim_koseki_analysis(f,array[f],repeat('a',64));
  if j->'progress' <> '{"remaining":[1]}'::jsonb then raise exception '進捗が消失'; end if;
  if not public.finish_koseki_analysis(f,(j->>'lease_token')::uuid,'{"people":[],"families":[]}','一部失敗',null,'{"failed":[1]}',false) then raise exception '部分結果保存失敗'; end if;
  j := public.claim_koseki_analysis(f,array[f],repeat('a',64),true);
  if j->'progress' <> 'null'::jsonb or j->'result' <> 'null'::jsonb then raise exception '強制再解析で過去結果が混入'; end if;
  perform public.finish_koseki_analysis(f,(j->>'lease_token')::uuid,'{"people":[],"families":[]}',null);
  begin
    perform public.claim_koseki_analysis(f,null,null);
    raise exception 'null入力が通った';
  exception when insufficient_privilege then null; end;
  -- 送ったファイルの組が実際の束と違えば拒む（別の原本を混ぜた入力で結果を作らせない）
  begin
    perform public.claim_koseki_analysis(f,array[f,'dddddddd-0000-0000-0000-000000000002'::uuid],repeat('a',64));
    raise exception '束と違うファイルの組で解析できた';
  exception when insufficient_privilege then null; end;
  begin
    perform public.claim_koseki_analysis('dddddddd-0000-0000-0000-000000000002',array['dddddddd-0000-0000-0000-000000000002'::uuid],repeat('b',64));
    raise exception '期限切れの原本で解析できた';
  exception when insufficient_privilege then null; end;
end $$;
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
do $$ begin
  if exists(select 1 from public.koseki_analysis_jobs) then raise exception '他事務所から結果が見える'; end if;
  begin
    perform public.claim_koseki_analysis('dddddddd-0000-0000-0000-000000000001',array['dddddddd-0000-0000-0000-000000000001'::uuid],repeat('a',64));
    raise exception '他事務所から実行できた';
  exception when insufficient_privilege then null; end;
end $$;
reset role;
-- 検証のためだけにリースを失効させる。旧ワーカーが結果を上書きできないことを確認。
update public.koseki_analysis_jobs set status='running', lease_until=now()-interval '1 minute';
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ declare old_token uuid; j jsonb; f uuid := 'dddddddd-0000-0000-0000-000000000001'; begin
  select lease_token into old_token from public.koseki_analysis_jobs where file_id=f;
  j := public.claim_koseki_analysis(f,array[f],repeat('a',64));
  if not (j->>'claimed')::boolean then raise exception '失効後に再開できない'; end if;
  if public.finish_koseki_analysis(f,old_token,'{}',null) then raise exception '旧リースが上書き'; end if;
end $$;
rollback;
\echo 'PASS 解析ジョブ: 再開・キャッシュ・リース・NULL・束の不一致・他事務所・保管期間'
