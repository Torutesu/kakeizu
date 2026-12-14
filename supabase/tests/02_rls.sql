-- ============================================================================
-- アクセス制御（RLS）の検証。
--
-- 要件のうち次の2点は「画面で出し分ける」のではなく「DB層で到達できない」ことを
-- 求めている。画面のテストでは確かめられないため、SQLで直接検証する。
--
--   N-01: 担当者として割り当てられていない案件のデータには到達できない
--   N-02: 他の事務所のデータは参照できない
--
-- 1件でも FAIL があれば、このスクリプトは終了コード1で失敗する。
-- ============================================================================

\set ON_ERROR_STOP off
\pset tuples_only on
\pset format unaligned

-- 検証結果の集計用。RLSは通常ロールにのみ適用されるため、
-- テーブル所有者（superuser）のままでは何も検証できない点に注意
create temp table rls_results (name text, passed boolean);
-- 検証中はロールを authenticated に切り替えるため、記録先にも権限が要る。
-- ここを忘れると記録だけが失敗し、検証をすり抜けたまま「成功」と出てしまう
grant all on rls_results to authenticated, anon;

-- 実行するはずの検証件数は、末尾のDOブロックに定数として書いている。
-- psqlの変数は $$ 〜 $$ の中で展開されないため、変数にはできない

set role authenticated;

-- ---- 1) 担当している案件は見える（制限しすぎていないこと） ----
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
insert into rls_results
select '作業者は担当案件を閲覧できる', count(*) = 1
  from projects where id = 'cccccccc-0000-0000-0000-000000000001';

-- ---- 2) 担当していない同一事務所の案件は見えない（N-01） ----
insert into rls_results
select '作業者は担当外の案件を閲覧できない', count(*) = 0
  from projects where id = 'cccccccc-0000-0000-0000-000000000002';

-- ---- 3) 担当外の家系図データも読めない（N-01） ----
insert into rls_results
select '作業者は担当外の家系図データを読めない', count(*) = 0
  from tree_revisions where project_id = 'cccccccc-0000-0000-0000-000000000002';

-- ---- 4) 他事務所の案件は一切見えない（N-02） ----
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
insert into rls_results
select '他事務所の案件は閲覧できない', count(*) = 0 from projects;

-- ---- 5) 他事務所のメンバー情報も見えない（N-02） ----
insert into rls_results
select '他事務所のメンバーは閲覧できない', count(*) = 0
  from memberships where org_id = 'aaaaaaaa-0000-0000-0000-000000000001';

-- ---- 6) 他事務所の家系図は書き換えられない（N-02） ----
update tree_revisions set version = 999
 where project_id = 'cccccccc-0000-0000-0000-000000000001';
reset role;
insert into rls_results
select '他事務所の家系図を書き換えられない', version = 1
  from tree_revisions where project_id = 'cccccccc-0000-0000-0000-000000000001';
set role authenticated;

-- ---- 7) 管理者は自事務所の全案件が見える ----
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into rls_results
select '管理者は自事務所の全案件を閲覧できる', count(*) = 2 from projects;

-- ---- 8) 作業者は自分を管理者に昇格できない（権限昇格の防止） ----
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
update memberships set role = 'admin'
 where user_id = '22222222-2222-2222-2222-222222222222';
insert into rls_results
select '作業者は自分を管理者に昇格できない', role = 'worker'
  from memberships where user_id = '22222222-2222-2222-2222-222222222222';

-- ---- 9) 作業者は招待を作れない（管理者のみ） ----
insert into invitations (org_id, email, role)
  values ('aaaaaaaa-0000-0000-0000-000000000001', 'x@example.com', 'admin');
insert into rls_results
select '作業者は招待を作成できない', count(*) = 0
  from invitations where email = 'x@example.com';

-- ---- 10) レート制限のカウンタは直接触れない ----
-- ポリシーを一切作っていないため、RPC経由以外では読み書きできないはず
insert into rls_results
select 'レート制限のカウンタは直接読めない', count(*) = 0 from rate_limits;

reset role;

-- ---- 11〜16) 戸籍の保管期間（要件v1.1 4.8） ----
-- 原本の実体は storage.objects 側にあるため、テーブルとストレージの両方を確かめる

set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

-- 一覧（メタデータ）は期間を過ぎても見える。見えなくすると再アップロードを誘発するため
insert into rls_results
select '作業者は期間を過ぎたファイルも一覧では見える', count(*) = 2
  from koseki_files where project_id = 'cccccccc-0000-0000-0000-000000000001';

-- 原本は期間内だけ読める
insert into rls_results
select '作業者は取り込み直後の原本を読める', count(*) = 1
  from storage.objects
 where name = 'aaaaaaaa-0000-0000-0000-000000000001/cccccccc-0000-0000-0000-000000000001/new.pdf';

insert into rls_results
select '作業者は30日を過ぎた原本を読めない', count(*) = 0
  from storage.objects
 where name = 'aaaaaaaa-0000-0000-0000-000000000001/cccccccc-0000-0000-0000-000000000001/old.pdf';

-- 読めない期間は消すこともできない（読めないが消せる状態は不整合のため）
insert into rls_results
select '作業者は30日を過ぎたファイルを削除できない',
       not public.can_modify_koseki_file('dddddddd-0000-0000-0000-000000000002');

insert into rls_results
select '作業者は期間内のファイルは削除できる',
       public.can_modify_koseki_file('dddddddd-0000-0000-0000-000000000001');

-- 管理者は無期限
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into rls_results
select '管理者は30日を過ぎた原本も読める', count(*) = 1
  from storage.objects
 where name = 'aaaaaaaa-0000-0000-0000-000000000001/cccccccc-0000-0000-0000-000000000001/old.pdf';

-- ---- 17〜19) 0013: 行が無いオブジェクトの扱い ----
-- アップロードの最中・巻き戻し・削除の途中には、メタデータの行が無い瞬間がある。
-- ここを閉じると、取り込みが失敗したり、消せない戸籍が残り続ける

set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

insert into rls_results
select '行が無いオブジェクトは、担当案件なら読める（取り込みの最中）',
       public.can_edit_project('cccccccc-0000-0000-0000-000000000001')
       and not public.koseki_object_row_exists(
         'aaaaaaaa-0000-0000-0000-000000000001/cccccccc-0000-0000-0000-000000000001/uploading.pdf');

insert into rls_results
select 'パスから案件を取り出せる（新旧どちらの形でも）',
       public.koseki_object_project(
         'aaaaaaaa-0000-0000-0000-000000000001/cccccccc-0000-0000-0000-000000000001/x.pdf'
       ) = 'cccccccc-0000-0000-0000-000000000001'
       and public.koseki_object_project('cccccccc-0000-0000-0000-000000000001/x.pdf')
         = 'cccccccc-0000-0000-0000-000000000001';

-- 担当外の案件のパスは、行が無くても触れない
insert into rls_results
select '行が無くても、担当外の案件のオブジェクトは扱えない',
       not public.can_edit_project(
         public.koseki_object_project(
           'aaaaaaaa-0000-0000-0000-000000000001/cccccccc-0000-0000-0000-000000000002/x.pdf'));

reset role;

-- ---- 20〜23) 0015: 書き換えてはいけない列 ----
-- WITH CHECK の関数は文の開始時点を読むため、ポリシーだけでは列の付け替えを止められない

set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';

-- 担当している案件でも、他の事務所へは移せない（移すと他事務所の管理者に見え、自分の事務所から消える）
update projects set org_id = 'bbbbbbbb-0000-0000-0000-000000000002'
 where id = 'cccccccc-0000-0000-0000-000000000001';
reset role;
insert into rls_results
select '作業者は案件を他の事務所へ移せない', org_id = 'aaaaaaaa-0000-0000-0000-000000000001'
  from projects where id = 'cccccccc-0000-0000-0000-000000000001';
-- 移せてしまった場合も元に戻す（以降の検証が「担当を外れた」ことで巻き添えに落ちないように）
update projects set org_id = 'aaaaaaaa-0000-0000-0000-000000000001'
 where id = 'cccccccc-0000-0000-0000-000000000001';
set role authenticated;

-- 取り込み日時をずらして、30日の閲覧期間を自分で延ばせない
update koseki_files set created_at = now() + interval '100 years'
 where id = 'dddddddd-0000-0000-0000-000000000001';
reset role;
insert into rls_results
select '作業者は取り込み日時を書き換えて閲覧期間を延ばせない', created_at <= now()
  from koseki_files where id = 'dddddddd-0000-0000-0000-000000000001';
set role authenticated;

-- 登録時に未来の取り込み日時を渡しても、DBの時刻になる
insert into koseki_files (id, project_id, storage_path, file_name, file_size, created_at)
values ('dddddddd-0000-0000-0000-000000000003', 'cccccccc-0000-0000-0000-000000000001',
        'aaaaaaaa-0000-0000-0000-000000000001/cccccccc-0000-0000-0000-000000000001/future.pdf',
        '未来.pdf', 1024, now() + interval '100 years');
reset role;
insert into rls_results
select '登録時の取り込み日時はDBの時刻になる', count(*) = 1
  from koseki_files
 where id = 'dddddddd-0000-0000-0000-000000000003' and created_at <= now();
set role authenticated;

-- 保存場所に他の案件のパスを書いた行は作れない（原本の閲覧判定は保存場所との一致で行うため）
insert into koseki_files (id, project_id, storage_path, file_name, file_size)
values ('dddddddd-0000-0000-0000-000000000004', 'cccccccc-0000-0000-0000-000000000001',
        'aaaaaaaa-0000-0000-0000-000000000001/cccccccc-0000-0000-0000-000000000002/other.pdf',
        '他案件.pdf', 1024);
reset role;
insert into rls_results
select '他の案件の保存場所を指す行は作れない', count(*) = 0
  from koseki_files where id = 'dddddddd-0000-0000-0000-000000000004';

-- ---- 24〜25) 0016: 回数制限は呼び出し側から変えられない ----
set role authenticated;
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  perform public.check_rate_limit('invitation', 10, 3600) from generate_series(1, 10);
  -- 1秒幅を指定して呼ぶと、以前は1時間幅のカウンタが掃除で消えた
  perform public.check_rate_limit('invitation', 1000000, 1);
end $$;
insert into rls_results
select '上限・時間幅を指定して呼んでも、招待の回数制限は戻らない', not allowed
  from public.check_rate_limit('invitation', 10, 3600);

-- 知らない種類名では、制限のかからない窓を作れない
do $$ begin
  perform public.check_rate_limit('anything', 1000000, 1);
  insert into rls_results values ('知らない種類の回数制限は使えない', false);
exception when others then
  insert into rls_results values ('知らない種類の回数制限は使えない', true);
end $$;

-- ---- 26〜30) 0017: Realtime の private チャンネル ----
-- 入力中の下書き（氏名・本籍など）は RLS のかからない broadcast で流れるため、
-- チャンネルに入れる人をここで絞る
set role authenticated;
set realtime.topic = 'collab:project:cccccccc-0000-0000-0000-000000000001';

set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
insert into rls_results
select '担当の作業者は案件のチャンネルを購読できる', count(*) > 0 from realtime.messages;

set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
insert into rls_results
select '他事務所の利用者は案件のチャンネルを購読できない', count(*) = 0 from realtime.messages;

do $$ begin
  insert into realtime.messages (topic, extension) values (realtime.topic(), 'broadcast');
  insert into rls_results values ('他事務所の利用者は案件のチャンネルへ送れない', false);
exception when others then
  insert into rls_results values ('他事務所の利用者は案件のチャンネルへ送れない', true);
end $$;

set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
set realtime.topic = 'collab:project:cccccccc-0000-0000-0000-000000000002';
insert into rls_results
select '作業者は担当外の案件のチャンネルを購読できない', count(*) = 0 from realtime.messages;

reset role;
set role anon;
set request.jwt.claim.sub = '';
set realtime.topic = 'collab:project:cccccccc-0000-0000-0000-000000000001';
insert into rls_results
select '未ログインでは案件のチャンネルを購読できない', count(*) = 0 from realtime.messages;
reset role;
reset realtime.topic;

reset role;

-- ---- 31〜37) 0018・0019: 解析ジョブ ----
-- 解析結果（読み取った人物・本籍）は原本と同じ機微情報。行の書き込みは関数だけに限り、
-- 原本を扱える人だけが始め・終え・読めることを確かめる。リース（token）で二重実行を防ぐ
create temp table job_tokens (who text, token uuid);
grant all on job_tokens to authenticated;

set role authenticated;
-- 他事務所の利用者は、担当外の原本の解析を始められない
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
do $$ begin
  perform public.claim_koseki_analysis('dddddddd-0000-0000-0000-000000000001',
    array['dddddddd-0000-0000-0000-000000000001']::uuid[], repeat('a', 64));
  insert into rls_results values ('他事務所の利用者は解析を始められない', false);
exception when others then
  insert into rls_results values ('他事務所の利用者は解析を始められない', true);
end $$;

-- 担当の作業者は始められる。送ったファイルの組が実際の束と違えば拒む（別の原本を混ぜさせない）
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
do $$ begin
  perform public.claim_koseki_analysis('dddddddd-0000-0000-0000-000000000001',
    array['dddddddd-0000-0000-0000-000000000001', 'dddddddd-0000-0000-0000-000000000002']::uuid[], repeat('a', 64));
  insert into rls_results values ('束と違うファイルの組では解析を始められない', false);
exception when others then
  insert into rls_results values ('束と違うファイルの組では解析を始められない', true);
end $$;

insert into job_tokens
select 'worker', (j->>'lease_token')::uuid
  from (select public.claim_koseki_analysis('dddddddd-0000-0000-0000-000000000001',
          array['dddddddd-0000-0000-0000-000000000001']::uuid[], repeat('a', 64)) as j) claimed
 where (j->>'claimed')::boolean;
insert into rls_results
select '担当の作業者は解析を始められる', count(*) = 1 from job_tokens where who = 'worker';

-- 実行中は、同じ事務所の別の人が始めても二重に走らない（課金を重ねない）
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into rls_results
select '実行中の解析は二重に始まらない',
       not (public.claim_koseki_analysis('dddddddd-0000-0000-0000-000000000001',
              array['dddddddd-0000-0000-0000-000000000001']::uuid[], repeat('a', 64))->>'claimed')::boolean;

-- 他事務所の利用者は解析結果を読めない
set request.jwt.claim.sub = '33333333-3333-3333-3333-333333333333';
insert into rls_results
select '他事務所の利用者は解析ジョブを読めない', count(*) = 0 from koseki_analysis_jobs;

-- リースを持たない人は終えられない（古い処理や他人が結果を上書きしない）
set request.jwt.claim.sub = '11111111-1111-1111-1111-111111111111';
insert into rls_results
select 'リースを持たない人は解析を終えられない',
       not public.finish_koseki_analysis('dddddddd-0000-0000-0000-000000000001', gen_random_uuid(),
             '{"people":[],"families":[]}'::jsonb, null, 'm');

-- リースを持つ作業者が終えると、ジョブとファイル一覧の状態が同時に確定する
set request.jwt.claim.sub = '22222222-2222-2222-2222-222222222222';
-- 終える呼び出しと確かめる読み取りは別の文にする（同じ文の中では、その文が書いた変更が見えない）
insert into job_tokens
select 'finished', case when public.finish_koseki_analysis('dddddddd-0000-0000-0000-000000000001', token,
         '{"people":[],"families":[]}'::jsonb, null, 'm') then token end
  from job_tokens where who = 'worker';
insert into rls_results
select '解析を終えると結果とファイル一覧の状態が同時に確定する',
       (select count(*) from job_tokens where who = 'finished' and token is not null) = 1
       and (select analysis_status from koseki_files where id = 'dddddddd-0000-0000-0000-000000000001') = 'success'
       and (select status from koseki_analysis_jobs where file_id = 'dddddddd-0000-0000-0000-000000000001') = 'success';

reset role;

-- ---- 結果の出力 ----
\echo ''
\echo '=== RLS 検証結果 ==='
select (case when passed then '  PASS  ' else '  FAIL  ' end) || name from rls_results;
\echo ''

select
  '合計 ' || count(*) || '件 / 成功 ' || count(*) filter (where passed) ||
  ' / 失敗 ' || count(*) filter (where not passed)
from rls_results;

-- 失敗、または記録漏れがあれば異常終了させる（CIで検出できるようにする）
\set ON_ERROR_STOP on
do $$
declare
  -- 上の検証の数と一致させること。検証を増やしたらこの値も更新する
  c_expected constant integer := 37;
  v_failed integer;
  v_total integer;
begin
  select count(*) filter (where not passed), count(*)
    into v_failed, v_total
    from rls_results;

  -- 件数の検証は必須。権限不足などで記録自体が落ちると、
  -- 失敗0件として「成功」に見えてしまう（実際にこれで偽の合格が出た）
  if v_total <> c_expected then
    raise exception
      'RLSの検証件数が想定と異なります（実行 % 件 / 想定 % 件）。記録に失敗した項目がある可能性があります',
      v_total, c_expected;
  end if;
  if v_failed > 0 then
    raise exception 'RLSの検証に失敗しました（% 件）', v_failed;
  end if;
end $$;
