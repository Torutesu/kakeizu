-- ============================================================================
-- 自動生成ファイル: supabase/migrations/*.sql を番号順に結合したもの。
-- 新規Supabaseプロジェクトのセットアップ時に、SQL Editorへこのファイルを
-- 1回貼り付けて実行する。個別のマイグレーションを編集したら pnpm db:bundle で再生成。
-- ============================================================================

-- ----- supabase/migrations/0001_init.sql -----
-- ============================================================================
-- 家系図SaaS 初期スキーマ
--
-- ID階層:
--   organizations (テナント)
--     └ memberships (admin / worker / viewer)
--         └ projects (案件 = 家系図)
--             └ project_members (作業者のアサイン)
--
-- アクセス制御はすべてRLS (Row Level Security) でDB層で強制する。
-- worker_access_mode:
--   all_projects  = 作業者・閲覧者は組織内の全案件にアクセス可能
--   assigned_only = 作業者・閲覧者はアサインされた案件のみ（管理者は常に全案件）
-- ============================================================================

create type public.org_role as enum ('admin', 'worker', 'viewer');
create type public.worker_access_mode as enum ('all_projects', 'assigned_only');

-- ---------------------------------------------------------------------------
-- テーブル
-- ---------------------------------------------------------------------------

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  worker_access_mode public.worker_access_mode not null default 'all_projects',
  created_at timestamptz not null default now()
);

-- auth.users のミラー（メンバー一覧表示用。auth スキーマは直接参照できないため）
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  display_name text,
  created_at timestamptz not null default now()
);

create table public.memberships (
  org_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.org_role not null default 'worker',
  created_at timestamptz not null default now(),
  primary key (org_id, user_id)
);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  email text not null,
  role public.org_role not null default 'worker',
  invited_by uuid references public.profiles(id) on delete set null,
  accepted_at timestamptz,
  created_at timestamptz not null default now(),
  unique (org_id, email)
);

create table public.projects (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references public.organizations(id) on delete cascade,
  name text not null,
  client_name text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.project_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (project_id, user_id)
);

-- 家系図データ本体。アプリのエクスポート形式(people/families)をそのままjsonbで保持し、
-- versionによる楽観ロックで同時編集の上書きを防ぐ。
create table public.tree_revisions (
  project_id uuid primary key references public.projects(id) on delete cascade,
  data jsonb not null default '{"people": [], "families": []}'::jsonb,
  version integer not null default 0,
  updated_by uuid,
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  org_id uuid not null,
  user_id uuid,
  action text not null,
  target_type text,
  target_id text,
  detail jsonb,
  created_at timestamptz not null default now()
);

create index audit_logs_org_idx on public.audit_logs (org_id, created_at desc);
create index projects_org_idx on public.projects (org_id);
create index invitations_email_idx on public.invitations (lower(email));

-- ---------------------------------------------------------------------------
-- ヘルパー関数（security definer: RLSの再帰評価を避けつつ権限判定を一元化）
-- ---------------------------------------------------------------------------

create or replace function public.current_org_role(p_org uuid)
returns public.org_role
language sql stable security definer set search_path = public as $$
  select role from memberships where org_id = p_org and user_id = auth.uid()
$$;

create or replace function public.is_org_member(p_org uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from memberships where org_id = p_org and user_id = auth.uid())
$$;

create or replace function public.is_org_admin(p_org uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from memberships
    where org_id = p_org and user_id = auth.uid() and role = 'admin'
  )
$$;

create or replace function public.project_org(p_project uuid)
returns uuid
language sql stable security definer set search_path = public as $$
  select org_id from projects where id = p_project
$$;

-- 閲覧可否: 管理者は常に可 / それ以外はworker_access_modeとアサインで判定
create or replace function public.can_view_project(p_project uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from projects p
    join memberships m on m.org_id = p.org_id and m.user_id = auth.uid()
    join organizations o on o.id = p.org_id
    where p.id = p_project
      and (
        m.role = 'admin'
        or o.worker_access_mode = 'all_projects'
        or exists (
          select 1 from project_members pm
          where pm.project_id = p.id and pm.user_id = auth.uid()
        )
      )
  )
$$;

-- 編集可否: 閲覧可否に加えてviewerを除外
create or replace function public.can_edit_project(p_project uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from projects p
    join memberships m on m.org_id = p.org_id and m.user_id = auth.uid()
    join organizations o on o.id = p.org_id
    where p.id = p_project
      and m.role in ('admin', 'worker')
      and (
        m.role = 'admin'
        or o.worker_access_mode = 'all_projects'
        or exists (
          select 1 from project_members pm
          where pm.project_id = p.id and pm.user_id = auth.uid()
        )
      )
  )
$$;

-- 同じ組織に所属しているか（profilesの閲覧制御用）
create or replace function public.shares_org_with(p_user uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from memberships m1
    join memberships m2 on m1.org_id = m2.org_id
    where m1.user_id = auth.uid() and m2.user_id = p_user
  )
$$;

-- ---------------------------------------------------------------------------
-- RPC（複数テーブルをまたぐ操作をアトミックに行う）
-- ---------------------------------------------------------------------------

-- 組織の新規作成（作成者がadminになる）。セルフサインアップの入口。
create or replace function public.create_organization(p_name text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'organization name is required';
  end if;

  insert into organizations (name) values (trim(p_name)) returning id into v_org;
  insert into memberships (org_id, user_id, role) values (v_org, auth.uid(), 'admin');
  insert into audit_logs (org_id, user_id, action, target_type, target_id)
  values (v_org, auth.uid(), 'organization.create', 'organization', v_org::text);
  return v_org;
end $$;

-- ログイン後に呼び出し、自分宛の未承諾の招待をメンバーシップに変換する
create or replace function public.accept_pending_invitations()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  v_count integer := 0;
  r record;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  select email into v_email from auth.users where id = auth.uid();

  for r in
    select * from invitations
    where lower(email) = lower(v_email) and accepted_at is null
  loop
    insert into memberships (org_id, user_id, role)
    values (r.org_id, auth.uid(), r.role)
    on conflict (org_id, user_id) do nothing;

    update invitations set accepted_at = now() where id = r.id;

    insert into audit_logs (org_id, user_id, action, target_type, target_id)
    values (r.org_id, auth.uid(), 'invitation.accept', 'invitation', r.id::text);

    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- 案件の作成（作成者を自動でアサインする）
create or replace function public.create_project(p_org uuid, p_name text, p_client_name text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_role public.org_role;
begin
  v_role := current_org_role(p_org);
  if v_role is null or v_role = 'viewer' then
    raise exception 'permission denied';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'project name is required';
  end if;

  insert into projects (org_id, name, client_name, created_by)
  values (p_org, trim(p_name), nullif(trim(coalesce(p_client_name, '')), ''), auth.uid())
  returning id into v_id;

  insert into project_members (project_id, user_id)
  values (v_id, auth.uid())
  on conflict do nothing;

  insert into audit_logs (org_id, user_id, action, target_type, target_id)
  values (p_org, auth.uid(), 'project.create', 'project', v_id::text);

  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- トリガー
-- ---------------------------------------------------------------------------

-- auth.usersの新規作成をprofilesへミラーする
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id, email, display_name)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name')
  )
  on conflict (id) do update set email = excluded.email;
  return new;
end $$;

create trigger on_auth_user_created
after insert on auth.users
for each row execute function public.handle_new_user();

-- 案件作成時に空の家系図リビジョンを用意する
create or replace function public.handle_new_project()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.tree_revisions (project_id, updated_by)
  values (new.id, auth.uid());
  return new;
end $$;

create trigger on_project_created
after insert on public.projects
for each row execute function public.handle_new_project();

-- ---------------------------------------------------------------------------
-- RLSポリシー
-- ---------------------------------------------------------------------------

alter table public.organizations enable row level security;
alter table public.profiles enable row level security;
alter table public.memberships enable row level security;
alter table public.invitations enable row level security;
alter table public.projects enable row level security;
alter table public.project_members enable row level security;
alter table public.tree_revisions enable row level security;
alter table public.audit_logs enable row level security;

-- organizations: メンバーのみ閲覧、adminのみ設定変更。作成はcreate_organization RPC経由のみ
create policy "org members can view organization"
  on public.organizations for select
  using (public.is_org_member(id));

create policy "org admins can update organization"
  on public.organizations for update
  using (public.is_org_admin(id))
  with check (public.is_org_admin(id));

-- profiles: 自分自身と、同じ組織のメンバーのみ閲覧可能
create policy "own or same-org profiles are visible"
  on public.profiles for select
  using (id = auth.uid() or public.shares_org_with(id));

create policy "users can update own profile"
  on public.profiles for update
  using (id = auth.uid())
  with check (id = auth.uid());

-- memberships: メンバーは組織内の一覧を閲覧可能、変更はadminのみ
create policy "org members can view memberships"
  on public.memberships for select
  using (public.is_org_member(org_id));

create policy "org admins can add memberships"
  on public.memberships for insert
  with check (public.is_org_admin(org_id));

create policy "org admins can update memberships"
  on public.memberships for update
  using (public.is_org_admin(org_id))
  with check (public.is_org_admin(org_id));

create policy "org admins can remove memberships"
  on public.memberships for delete
  using (public.is_org_admin(org_id));

-- invitations: adminのみ（承諾はaccept_pending_invitations RPC経由）
create policy "org admins can view invitations"
  on public.invitations for select
  using (public.is_org_admin(org_id));

create policy "org admins can create invitations"
  on public.invitations for insert
  with check (public.is_org_admin(org_id));

create policy "org admins can delete invitations"
  on public.invitations for delete
  using (public.is_org_admin(org_id));

-- projects: 閲覧はcan_view_project、更新は編集権限、削除はadmin、作成はcreate_project RPC経由
create policy "accessible projects are visible"
  on public.projects for select
  using (public.can_view_project(id));

create policy "editors can update projects"
  on public.projects for update
  using (public.can_edit_project(id))
  with check (public.can_edit_project(id));

create policy "org admins can delete projects"
  on public.projects for delete
  using (public.is_org_admin(org_id));

-- project_members: 案件が見えれば閲覧可能、変更はadminのみ
create policy "project members are visible to project viewers"
  on public.project_members for select
  using (public.can_view_project(project_id));

create policy "org admins can assign project members"
  on public.project_members for insert
  with check (public.is_org_admin(public.project_org(project_id)));

create policy "org admins can unassign project members"
  on public.project_members for delete
  using (public.is_org_admin(public.project_org(project_id)));

-- tree_revisions: 閲覧はcan_view_project、更新はcan_edit_project（作成はトリガー経由のみ）
create policy "tree data is visible to project viewers"
  on public.tree_revisions for select
  using (public.can_view_project(project_id));

create policy "editors can update tree data"
  on public.tree_revisions for update
  using (public.can_edit_project(project_id))
  with check (public.can_edit_project(project_id));

-- audit_logs: 閲覧はadminのみ、書き込みは本人のアクションとしてメンバーなら可能
create policy "org admins can view audit logs"
  on public.audit_logs for select
  using (public.is_org_admin(org_id));

create policy "org members can write own audit logs"
  on public.audit_logs for insert
  with check (user_id = auth.uid() and public.is_org_member(org_id));

-- ----- supabase/migrations/0002_koseki_files.sql -----
-- ============================================================================
-- 戸籍ファイルの保存（Supabase Storage + メタデータテーブル）
--
-- 戸籍PDFは案件に紐づけてプライベートバケットに保存し、閲覧は署名付きURLで行う。
-- ストレージのパスは {project_id}/{file_id}.pdf 形式とし、RLSで案件の
-- can_view_project / can_edit_project を適用してテナント・権限を強制する。
-- ============================================================================

-- パスから取り出した文字列がUUIDでない場合にポリシー評価を失敗させないための安全なキャスト
create or replace function public.try_cast_uuid(p text)
returns uuid
language plpgsql immutable as $$
begin
  return p::uuid;
exception when others then
  return null;
end $$;

create table public.koseki_files (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  storage_path text not null unique,
  file_name text not null,
  file_size integer not null,
  uploaded_by uuid references public.profiles(id) on delete set null,
  -- pending: 未解析 / success: 解析成功 / failed: 解析失敗
  analysis_status text not null default 'pending'
    check (analysis_status in ('pending', 'success', 'failed')),
  analysis_error text,
  analyzed_at timestamptz,
  person_count integer,
  family_count integer,
  created_at timestamptz not null default now()
);

create index koseki_files_project_idx on public.koseki_files (project_id, created_at desc);

alter table public.koseki_files enable row level security;

create policy "koseki files are visible to project viewers"
  on public.koseki_files for select
  using (public.can_view_project(project_id));

create policy "editors can add koseki files"
  on public.koseki_files for insert
  with check (public.can_edit_project(project_id));

create policy "editors can update koseki files"
  on public.koseki_files for update
  using (public.can_edit_project(project_id))
  with check (public.can_edit_project(project_id));

create policy "editors can delete koseki files"
  on public.koseki_files for delete
  using (public.can_edit_project(project_id));

-- ---------------------------------------------------------------------------
-- ストレージバケット（非公開・PDFのみ・20MB上限）
-- ---------------------------------------------------------------------------

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('koseki', 'koseki', false, 20971520, array['application/pdf'])
on conflict (id) do nothing;

create policy "koseki objects are readable by project viewers"
  on storage.objects for select
  using (
    bucket_id = 'koseki'
    and public.can_view_project(public.try_cast_uuid((storage.foldername(name))[1]))
  );

create policy "koseki objects are writable by project editors"
  on storage.objects for insert
  with check (
    bucket_id = 'koseki'
    and public.can_edit_project(public.try_cast_uuid((storage.foldername(name))[1]))
  );

create policy "koseki objects are deletable by project editors"
  on storage.objects for delete
  using (
    bucket_id = 'koseki'
    and public.can_edit_project(public.try_cast_uuid((storage.foldername(name))[1]))
  );

-- ---------------------------------------------------------------------------
-- 監査ログの操作者をprofilesと結合できるようにする（監査ログ閲覧UI用）
-- ---------------------------------------------------------------------------

alter table public.audit_logs
  add constraint audit_logs_user_id_fkey
  foreign key (user_id) references public.profiles(id) on delete set null;

-- ----- supabase/migrations/0003_koseki_images.sql -----
-- ============================================================================
-- 戸籍書類の画像対応（JPEG / PNG / WebP）
--
-- 複数枚の画像に分かれた戸籍（スマホ撮影など）をアップロードできるようにする。
-- ============================================================================

-- ファイルのMIMEタイプを保持する（解析時にGeminiへ正しい形式を伝えるため）
alter table public.koseki_files
  add column mime_type text not null default 'application/pdf'
  check (mime_type in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp'));

-- ストレージバケットの許可タイプを拡張する
update storage.buckets
set allowed_mime_types = array['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
where id = 'koseki';

-- ----- supabase/migrations/0004_analysis_model.sql -----
-- ============================================================================
-- 解析に使用したAIプロバイダ・モデルの記録
--
-- マルチプロバイダ対応（Gemini / Claude / GPT + 自動フォールバック）に伴い、
-- どのモデルで解析されたかをファイルごとに残す（精度検証・監査用）。
-- ============================================================================

alter table public.koseki_files
  add column analysis_model text;

-- ----- supabase/migrations/0005_invite_only.sql -----
-- ============================================================================
-- 招待制の強制（invite-only）
--
-- 戸籍という機微情報を扱うため、招待された人以外はアカウント自体を作れないようにする。
-- 判定はDB層（auth.usersへのINSERTトリガー）で行うため、アプリのバグや直接APIを
-- 叩く経路があっても迂回できない。
--
-- 許可される登録は次のいずれか:
--   1. app_settings.signup_mode = 'open'（将来SaaSとして開放する場合）
--   2. ブートストラップ期（組織がまだ1つも存在しない = 最初の管理者）
--   3. そのメールアドレス宛に未承諾の招待が存在する
--
-- ⚠ ブートストラップ期は誰でも登録できるため、デプロイ後は速やかに
--    最初のアカウントを作成し、組織を作ってゲートを閉じること。
-- ============================================================================

-- 単一行の設定テーブル（id=trueで1行に固定）
create table public.app_settings (
  id boolean primary key default true check (id),
  signup_mode text not null default 'invite_only'
    check (signup_mode in ('invite_only', 'open')),
  updated_at timestamptz not null default now()
);

insert into public.app_settings (id) values (true) on conflict (id) do nothing;

alter table public.app_settings enable row level security;

-- 閲覧のみ許可（UIの分岐に使う）。
-- 更新ポリシーは意図的に作らない → APIからは変更不可。
-- 開放へ切り替える場合はダッシュボードのSQL Editorから:
--   update public.app_settings set signup_mode = 'open', updated_at = now();
create policy "authenticated users can read app settings"
  on public.app_settings for select
  to authenticated
  using (true);

-- ---------------------------------------------------------------------------
-- 判定用ヘルパー
-- ---------------------------------------------------------------------------

create or replace function public.signup_is_open()
returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select signup_mode = 'open' from app_settings where id), false)
$$;

-- 組織が1つも無い状態（最初の管理者を受け入れるための期間）
create or replace function public.is_bootstrap_phase()
returns boolean
language sql stable security definer set search_path = public as $$
  select not exists (select 1 from organizations)
$$;

create or replace function public.email_has_pending_invitation(p_email text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from invitations
    where lower(email) = lower(p_email) and accepted_at is null
  )
$$;

-- UIで「組織を作れるか」を判定するための公開関数
create or replace function public.can_create_organization()
returns boolean
language sql stable security definer set search_path = public as $$
  select public.signup_is_open() or public.is_bootstrap_phase()
$$;

-- ---------------------------------------------------------------------------
-- 登録ゲート（auth.usersへのINSERTを検査）
-- ---------------------------------------------------------------------------

create or replace function public.enforce_invite_only()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if public.signup_is_open() then
    return new;
  end if;
  if public.is_bootstrap_phase() then
    return new;
  end if;
  if new.email is not null and public.email_has_pending_invitation(new.email) then
    return new;
  end if;

  raise exception 'signup_not_invited'
    using hint = 'このアプリは招待制です。管理者から招待を受けたメールアドレスでご登録ください。';
end $$;

-- 既存ユーザーのログインには影響しない（新規INSERTのみを検査する）
drop trigger if exists before_auth_user_created_enforce_invite on auth.users;
create trigger before_auth_user_created_enforce_invite
before insert on auth.users
for each row execute function public.enforce_invite_only();

-- ---------------------------------------------------------------------------
-- 組織作成も同じルールで制限する（招待された作業者が勝手に別組織を作れないように）
-- ---------------------------------------------------------------------------

create or replace function public.create_organization(p_name text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not public.can_create_organization() then
    raise exception 'organization_creation_disabled'
      using hint = 'このアプリは招待制です。新しい組織の作成は許可されていません。';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'organization name is required';
  end if;

  insert into organizations (name) values (trim(p_name)) returning id into v_org;
  insert into memberships (org_id, user_id, role) values (v_org, auth.uid(), 'admin');
  insert into audit_logs (org_id, user_id, action, target_type, target_id)
  values (v_org, auth.uid(), 'organization.create', 'organization', v_org::text);
  return v_org;
end $$;

-- ----- supabase/migrations/0006_rate_limit.sql -----
-- ============================================================================
-- 解析APIのレート制限（分散対応）
--
-- 従来はNode.jsプロセス内のメモリで数えていたため、Vercelのようにインスタンスが
-- 複数起動する環境では実質すり抜けられた。カウンタをPostgresに置くことで、
-- どのインスタンスから来ても同一の上限が効くようにする（新しい外部サービス不要）。
--
-- 方式は固定ウィンドウ。現在時刻をウィンドウ幅で切り捨てたものをキーにして、
-- UPSERTで原子的にインクリメントする（同時実行でも数え漏れが起きない）。
-- ============================================================================

create table public.analysis_rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  window_start timestamptz not null,
  request_count integer not null default 0,
  primary key (user_id, window_start)
);

alter table public.analysis_rate_limits enable row level security;
-- ポリシーは意図的に作らない → APIから直接読み書きできない。
-- 更新は下のsecurity definer関数経由のみ（利用者がカウンタを消せないようにする）。

create or replace function public.check_analysis_rate_limit(
  p_max_requests integer default 20,
  p_window_seconds integer default 600
)
returns table (allowed boolean, retry_after_seconds integer)
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_window_start timestamptz;
  v_count integer;
begin
  if v_user is null then
    return query select false, p_window_seconds;
    return;
  end if;
  if p_max_requests < 1 or p_window_seconds < 1 then
    raise exception 'invalid rate limit parameters';
  end if;

  -- 現在時刻をウィンドウ幅で切り捨て（例: 600秒なら10分刻みの境界）
  v_window_start := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into analysis_rate_limits as arl (user_id, window_start, request_count)
  values (v_user, v_window_start, 1)
  on conflict (user_id, window_start)
  do update set request_count = arl.request_count + 1
  returning arl.request_count into v_count;

  -- 自分の古いウィンドウを掃除（テーブルの肥大化防止）
  delete from analysis_rate_limits
   where user_id = v_user and window_start < v_window_start;

  if v_count > p_max_requests then
    return query select
      false,
      greatest(
        1,
        ceil(
          extract(epoch from (v_window_start + make_interval(secs => p_window_seconds) - now()))
        )::integer
      );
  else
    return query select true, 0;
  end if;
end $$;

-- ----- supabase/migrations/0007_drop_audit_logs.sql -----
-- ============================================================================
-- 監査ログの廃止
--
-- 操作記録は要件から外れたため、テーブルと書き込み経路をすべて削除する。
-- audit_logs へ insert している SECURITY DEFINER 関数を先に作り直してから
-- テーブルを落とす（順序を逆にすると関数が壊れる）。
--
-- 関数の中身は 0001_init.sql / 0005_invite_only.sql の定義から
-- audit_logs への insert のみを取り除いたもので、他の挙動は変えていない。
-- ============================================================================

-- ---------------------------------------------------------------------------
-- 1. 書き込み元の関数を作り直す
-- ---------------------------------------------------------------------------

-- 組織の作成（招待制のゲートは 0005 のまま維持する）
create or replace function public.create_organization(p_name text)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_org uuid;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  if not public.can_create_organization() then
    raise exception 'organization_creation_disabled'
      using hint = 'このアプリは招待制です。新しい組織の作成は許可されていません。';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'organization name is required';
  end if;

  insert into organizations (name) values (trim(p_name)) returning id into v_org;
  insert into memberships (org_id, user_id, role) values (v_org, auth.uid(), 'admin');
  return v_org;
end $$;

-- 自分宛の未承諾の招待をメンバーシップに変換する
create or replace function public.accept_pending_invitations()
returns integer
language plpgsql security definer set search_path = public as $$
declare
  v_email text;
  v_count integer := 0;
  r record;
begin
  if auth.uid() is null then
    raise exception 'not authenticated';
  end if;
  select email into v_email from auth.users where id = auth.uid();

  for r in
    select * from invitations
    where lower(email) = lower(v_email) and accepted_at is null
  loop
    insert into memberships (org_id, user_id, role)
    values (r.org_id, auth.uid(), r.role)
    on conflict (org_id, user_id) do nothing;

    update invitations set accepted_at = now() where id = r.id;

    v_count := v_count + 1;
  end loop;
  return v_count;
end $$;

-- 案件の作成（作成者を自動でアサインする）
create or replace function public.create_project(p_org uuid, p_name text, p_client_name text default null)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_id uuid;
  v_role public.org_role;
begin
  v_role := current_org_role(p_org);
  if v_role is null or v_role = 'viewer' then
    raise exception 'permission denied';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'project name is required';
  end if;

  insert into projects (org_id, name, client_name, created_by)
  values (p_org, trim(p_name), nullif(trim(coalesce(p_client_name, '')), ''), auth.uid())
  returning id into v_id;

  insert into project_members (project_id, user_id)
  values (v_id, auth.uid())
  on conflict do nothing;

  return v_id;
end $$;

-- ---------------------------------------------------------------------------
-- 2. テーブルを削除する
--
-- 0002 で追加したポリシーもテーブルと一緒に落ちる。
-- 記録済みのログは戸籍に関する個人情報を含みうるため、残さず削除する。
-- ---------------------------------------------------------------------------
drop table if exists public.audit_logs cascade;

-- ----- supabase/migrations/0008_generic_rate_limit.sql -----
-- ============================================================================
-- レート制限を解析以外にも使えるように一般化する
--
-- 招待メールの送信にも回数制限が要るため、操作の種類（action）を持たせた
-- 汎用のテーブルへ移行する。方式は 0006 と同じ固定ウィンドウ＋原子的UPSERT。
--
-- 解析用の check_analysis_rate_limit は呼び出し側（lib/security/rateLimit.ts）が
-- 使い続けるため、汎用関数へ委譲する薄いラッパとして残す。
-- ============================================================================

create table public.rate_limits (
  user_id uuid not null references auth.users(id) on delete cascade,
  -- 操作の種類。'analysis' / 'invitation' など
  action text not null,
  window_start timestamptz not null,
  request_count integer not null default 0,
  primary key (user_id, action, window_start)
);

alter table public.rate_limits enable row level security;
-- ポリシーは意図的に作らない → APIから直接読み書きできない。
-- 更新は下のsecurity definer関数経由のみ（利用者がカウンタを消せないようにする）。

create or replace function public.check_rate_limit(
  p_action text,
  p_max_requests integer,
  p_window_seconds integer
)
returns table (allowed boolean, retry_after_seconds integer)
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_window_start timestamptz;
  v_count integer;
begin
  if v_user is null then
    return query select false, p_window_seconds;
    return;
  end if;
  if p_action is null or length(trim(p_action)) = 0 then
    raise exception 'action is required';
  end if;
  if p_max_requests < 1 or p_window_seconds < 1 then
    raise exception 'invalid rate limit parameters';
  end if;

  -- 現在時刻をウィンドウ幅で切り捨て（例: 3600秒なら1時間刻みの境界）
  v_window_start := to_timestamp(
    floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds
  );

  insert into rate_limits as rl (user_id, action, window_start, request_count)
  values (v_user, p_action, v_window_start, 1)
  on conflict (user_id, action, window_start)
  do update set request_count = rl.request_count + 1
  returning rl.request_count into v_count;

  -- 自分の古いウィンドウを掃除（テーブルの肥大化防止）
  delete from rate_limits
   where user_id = v_user and action = p_action and window_start < v_window_start;

  if v_count > p_max_requests then
    return query select
      false,
      greatest(
        1,
        ceil(
          extract(epoch from (v_window_start + make_interval(secs => p_window_seconds) - now()))
        )::integer
      );
  else
    return query select true, 0;
  end if;
end $$;

-- ---------------------------------------------------------------------------
-- 解析用は汎用関数への委譲に置き換える（呼び出し側の変更は不要）
-- ---------------------------------------------------------------------------
create or replace function public.check_analysis_rate_limit(
  p_max_requests integer default 20,
  p_window_seconds integer default 600
)
returns table (allowed boolean, retry_after_seconds integer)
language sql security definer set search_path = public as $$
  select * from public.check_rate_limit('analysis', p_max_requests, p_window_seconds);
$$;

-- 旧テーブルは不要になる。カウンタは短命（ウィンドウ幅の間だけ）なので移行しない
drop table if exists public.analysis_rate_limits;

-- ----- supabase/migrations/0009_default_assigned_only.sql -----
-- ============================================================================
-- 案件へのアクセス既定を assigned_only に変更する
--
-- worker_access_mode の既定が all_projects だったため、
-- **作業者・閲覧者が担当していない案件まで閲覧・編集できる**状態だった。
-- 要件（案件へのアクセス: 担当者として割り当てられていない案件のデータには
-- 到達できない）と食い違っており、RLSの実地検証で検出した。
--
-- 戸籍という個人情報を扱う以上、既定は制限の強い側であるべき。
-- 緩い設定を既定にすると、新しい事務所が常に最も緩い状態から始まる。
-- 全案件を共有したい事務所は、明示的に all_projects へ変更する。
-- ============================================================================

alter table public.organizations
  alter column worker_access_mode set default 'assigned_only';

-- 既存の組織も制限側へ寄せる。
-- 意図して全案件共有にしていた組織は、設定画面から戻せる
update public.organizations
   set worker_access_mode = 'assigned_only'
 where worker_access_mode = 'all_projects';

-- ----- supabase/migrations/0010_koseki_retention.sql -----
-- ============================================================================
-- 戸籍の保管と閲覧期間（要件v1.1 4.8）
--
-- 作業者は取り込みから30日を過ぎた戸籍の原本を閲覧・削除できない。管理者は無期限。
-- 対象は「原本の実体」であり、読み取った家系図データと、ファイルの一覧（存在・名前・
-- 取り込み日）は引き続き見える。一覧から消すと「上げたはずの書類が無い」となり、
-- 再アップロードを誘発して期間が振り出しに戻るため、理由を示すほうが安全側になる。
--
-- 判定は1つの関数に集約し、テーブルとストレージの双方のポリシーから呼ぶ。
-- 画面だけの制御にはしない（実体はstorage.objects側にあるため、そちらが本丸）。
--
-- あわせて保存パスを {事務所ID}/{案件ID}/{ファイルID} に変更する（将来、事務所ごとに
-- 保管場所を分ける必要が出た場合に、パスの変更を伴う移行をしなくて済むようにする）。
-- 既存のオブジェクトは {案件ID}/{ファイルID} のまま残るため、閲覧・削除の判定は
-- パスの形ではなく koseki_files.storage_path との突き合わせで行う。
-- ============================================================================

-- 保持期間。変更はこの1か所で済ませる
create or replace function public.koseki_retention_days()
returns integer language sql immutable as $$ select 30 $$;

-- 原本を閲覧できるか。管理者は無期限、それ以外は取り込みから保持期間内に限る
create or replace function public.can_read_koseki_file(p_file uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from koseki_files f
    join projects p on p.id = f.project_id
    where f.id = p_file
      and public.can_view_project(f.project_id)
      and (
        public.is_org_admin(p.org_id)
        or f.created_at > now() - (public.koseki_retention_days() || ' days')::interval
      )
  )
$$;

-- 原本を変更・削除できるか。読めない期間は消すこともできない
-- （読めないが消せる状態は不整合で、誤って消しても気づけないため）
create or replace function public.can_modify_koseki_file(p_file uuid)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from koseki_files f
    where f.id = p_file and public.can_edit_project(f.project_id)
  ) and public.can_read_koseki_file(p_file)
$$;

-- ストレージ上のオブジェクト名から判定する。パスの形に依存させないため、
-- 保存済みのパスとの完全一致でファイルを引く（旧形式のパスもそのまま通る）
create or replace function public.can_read_koseki_object(p_name text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from koseki_files f
    where f.storage_path = p_name and public.can_read_koseki_file(f.id)
  )
$$;

create or replace function public.can_modify_koseki_object(p_name text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from koseki_files f
    where f.storage_path = p_name and public.can_modify_koseki_file(f.id)
  )
$$;

-- ---------------------------------------------------------------------------
-- メタデータ側のポリシー
--
-- SELECT は据え置く（一覧には残す）。UPDATE・DELETE を保持期間で閉じる。
-- ---------------------------------------------------------------------------

drop policy if exists "editors can update koseki files" on public.koseki_files;
create policy "editors can update koseki files"
  on public.koseki_files for update
  using (public.can_modify_koseki_file(id))
  with check (public.can_modify_koseki_file(id));

drop policy if exists "editors can delete koseki files" on public.koseki_files;
create policy "editors can delete koseki files"
  on public.koseki_files for delete
  using (public.can_modify_koseki_file(id));

-- ---------------------------------------------------------------------------
-- ストレージ側のポリシー
--
-- 従来はパスの先頭（案件ID）だけを見ていたため、経過日数を判定できなかった。
-- INSERT だけは行がまだ存在しないため、引き続きパスから判定する。
-- ---------------------------------------------------------------------------

drop policy if exists "koseki objects are readable by project viewers" on storage.objects;
create policy "koseki objects are readable by project viewers"
  on storage.objects for select
  using (bucket_id = 'koseki' and public.can_read_koseki_object(name));

drop policy if exists "koseki objects are deletable by project editors" on storage.objects;
create policy "koseki objects are deletable by project editors"
  on storage.objects for delete
  using (bucket_id = 'koseki' and public.can_modify_koseki_object(name));

-- 新しいパス {事務所ID}/{案件ID}/{ファイルID} を前提にする。
-- 事務所IDが案件のものと一致することも確かめる（他事務所のIDを先頭に付けた
-- パスで保存し、一覧の見え方を混乱させることを防ぐ）
drop policy if exists "koseki objects are writable by project editors" on storage.objects;
create policy "koseki objects are writable by project editors"
  on storage.objects for insert
  with check (
    bucket_id = 'koseki'
    and array_length(storage.foldername(name), 1) = 2
    and public.can_edit_project(public.try_cast_uuid((storage.foldername(name))[2]))
    and public.project_org(public.try_cast_uuid((storage.foldername(name))[2]))
        = public.try_cast_uuid((storage.foldername(name))[1])
  );

-- ----- supabase/migrations/0011_realtime_tree_revisions.sql -----
-- ============================================================================
-- 家系図の同時編集（要件v1.1 4.5）
--
-- 他の利用者の保存を画面へ自動反映するため、tree_revisions の変更を
-- Realtime で配信できるようにする。publication に入れないと購読しても何も届かない。
--
-- 配信内容にもRLSが適用されるため、担当外の案件の更新は届かない
-- （Supabase の Realtime は購読者の権限で行を評価する）。
-- ============================================================================

do $$
begin
  -- supabase_realtime はSupabaseが用意する publication。
  -- 検証用のPostgresには存在しないため、無い場合は何もしない
  if not exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    raise notice 'publication supabase_realtime が無いため、Realtimeの設定をスキップします';
    return;
  end if;

  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'tree_revisions'
  ) then
    return;
  end if;

  alter publication supabase_realtime add table public.tree_revisions;
end $$;

-- ----- supabase/migrations/0012_koseki_documents.sql -----
-- ============================================================================
-- 複数枚で1通の戸籍（要件v1.1 4.3）
--
-- 戸籍をスマホで撮ると、1通が複数枚の画像に分かれる。1枚ずつ解析して後から
-- 名寄せすると、ページをまたぐ続柄・改製の関係が読めず、同一人物が分裂する。
-- まとめて1回の解析に渡せるよう、ファイルを「1通の書類」として束ねる。
--
-- 束ねる単位は document_group_id。既定では1ファイルが1通（自分だけの束）になる
-- ため、従来どおりの取り込みは何も変わらない。
-- ============================================================================

alter table public.koseki_files
  add column document_group_id uuid not null default gen_random_uuid(),
  -- 束の中での順番。ページ順に並べて渡さないと、読み取りの手掛かりが崩れる
  add column page_number integer not null default 1
    check (page_number >= 1);

-- 既存の行はそれぞれ別の束になる（default により行ごとに異なるUUIDが入る）

-- 束の取り出しは「同じ案件の同じ束をページ順に」で行う
create index koseki_files_group_idx
  on public.koseki_files (project_id, document_group_id, page_number);

-- 同じ束の中でページ番号が重複すると順序が定まらない
create unique index koseki_files_group_page_uniq
  on public.koseki_files (document_group_id, page_number);

-- ----- supabase/migrations/0013_koseki_object_policies.sql -----
-- ============================================================================
-- ストレージのポリシー修正（0010の取りこぼし）
--
-- 0010では、オブジェクトの閲覧・削除の可否を koseki_files の行から判定するように
-- した。しかし**行が無い瞬間**が実際には存在する。
--
--   1. アップロード直後、メタデータの行を作る前
--      （storage-api が RETURNING を伴う場合、挿入直後のSELECTもここで弾かれる）
--   2. 行の作成に失敗して、アップロード済みの実体を消す巻き戻しのとき
--   3. 先に行を消してから実体を消す削除のとき
--
-- 1では取り込みそのものが失敗し、2と3では**実体が消せないまま残る**。
-- 残った実体は行が無いため閲覧も削除もできず、戸籍が消せないまま溜まっていく。
-- 4.8で「管理者が任意の時点で削除できる」としている趣旨にも反する。
--
-- 対応: 行がある場合は従来どおり保持期間で判定し、**行が無い場合は
-- パス上の案件に対する編集権限で判定する**（行が無い＝まだ／もう管理下にない実体）。
-- 保持期間の制御は「行のある正規のファイル」に対して従来どおり効く。
-- ============================================================================

create or replace function public.koseki_object_row_exists(p_name text)
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from koseki_files where storage_path = p_name)
$$;

-- パスから案件を取り出す。{事務所ID}/{案件ID}/{ファイルID} と、
-- 0012より前の {案件ID}/{ファイルID} の両方を受ける
create or replace function public.koseki_object_project(p_name text)
returns uuid
language sql immutable as $$
  select case
    when array_length(storage.foldername(p_name), 1) >= 2
      then public.try_cast_uuid((storage.foldername(p_name))[2])
    else public.try_cast_uuid((storage.foldername(p_name))[1])
  end
$$;

drop policy if exists "koseki objects are readable by project viewers" on storage.objects;
create policy "koseki objects are readable by project viewers"
  on storage.objects for select
  using (
    bucket_id = 'koseki'
    and (
      public.can_read_koseki_object(name)
      -- 行がまだ無い（アップロードの最中）オブジェクト
      or (
        not public.koseki_object_row_exists(name)
        and public.can_edit_project(public.koseki_object_project(name))
      )
    )
  );

drop policy if exists "koseki objects are deletable by project editors" on storage.objects;
create policy "koseki objects are deletable by project editors"
  on storage.objects for delete
  using (
    bucket_id = 'koseki'
    and (
      public.can_modify_koseki_object(name)
      -- 行が無い実体（巻き戻し・削除の途中）は、案件の編集権限で消せるようにする。
      -- ここを閉じると、消えない戸籍が残り続ける
      or (
        not public.koseki_object_row_exists(name)
        and public.can_edit_project(public.koseki_object_project(name))
      )
    )
  );

-- ----- supabase/migrations/0014_realtime_health.sql -----
-- ============================================================================
-- 同時編集の配信が有効かを、画面から確かめられるようにする。
--
-- Realtime が無効でも**保存は動く**ため、設定漏れに気づきにくい。
-- 「他の人の変更が入ってこない」という形でしか現れず、しかもそれは
-- 「誰も編集していないだけ」と見分けがつかない。
--
-- /api/health から真偽値で確認できるようにして、公開前の確認項目にする。
-- 返すのは設定の有無だけで、データは一切含まない。
-- ============================================================================

create or replace function public.realtime_enabled_for_trees()
returns boolean
language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'tree_revisions'
  )
$$;

-- ヘルスチェックは未ログインでも叩けるようにしている（設定漏れの確認用）
grant execute on function public.realtime_enabled_for_trees() to anon, authenticated;

-- ----- supabase/migrations/0015_immutable_columns.sql -----
-- ============================================================================
-- 利用者が書き換えてはいけない列を、トリガで固定する
--
-- RLS の WITH CHECK は「書き換えた後の行」を判定するが、判定に使う関数
-- （can_edit_project など）は文の開始時点のスナップショットを読む。そのため
--   - projects:       with check (can_edit_project(id)) は id が変わらない限り通り、
--                     org_id を他の事務所へ付け替えられた（担当の作業者でも）
--   - koseki_files:   with check (can_modify_koseki_file(id)) は created_at を見ない。
--                     取り込み日時を未来にずらせば、30日の閲覧期間（要件v1.1 4.8）を
--                     作業者が自分で延ばせた
-- といった抜け道があった。ポリシーの式で「変更前と同じ」を表すことはできないため、
-- BEFORE トリガで列そのものを固定する。
--
-- 対象は API から直接来る利用者（authenticated / anon）だけにする。
-- security definer の関数（案件の作成など）の中では current_user が所有者になるため
-- 影響しない。確認用環境で保管期間を再現する scripts/qa-fixtures.mjs は
-- service_role で取り込み日時を書き換えるので、これも通す（本番では使わない）。
-- ============================================================================

create or replace function public.is_api_user()
returns boolean language sql stable as $$
  select current_user in ('authenticated', 'anon')
$$;

-- ---------------------------------------------------------------------------
-- projects: 所属する事務所は作成後に変えない
-- ---------------------------------------------------------------------------
create or replace function public.guard_project_columns()
returns trigger language plpgsql as $$
begin
  if public.is_api_user() and new.org_id is distinct from old.org_id then
    raise exception '案件の事務所は変更できません' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists guard_project_columns on public.projects;
create trigger guard_project_columns
  before update on public.projects
  for each row execute function public.guard_project_columns();

-- ---------------------------------------------------------------------------
-- tree_revisions: 家系図を別の案件へ付け替えない
-- ---------------------------------------------------------------------------
create or replace function public.guard_tree_revision_columns()
returns trigger language plpgsql as $$
begin
  if public.is_api_user() and new.project_id is distinct from old.project_id then
    raise exception '家系図の案件は変更できません' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists guard_tree_revision_columns on public.tree_revisions;
create trigger guard_tree_revision_columns
  before update on public.tree_revisions
  for each row execute function public.guard_tree_revision_columns();

-- ---------------------------------------------------------------------------
-- koseki_files: 取り込み日時・案件・保存場所・取り込んだ人
--
-- 取り込み日時は保管期間の起点なので、登録時はDBの時刻に揃え、以後は変えない。
-- 保存場所は原本の閲覧判定（can_read_koseki_object）がこの列との一致で行うため、
-- 他の案件・事務所のオブジェクトを指す行を作れると、その原本を読めてしまう。
-- 登録時は {事務所ID}/{案件ID}/ の下であることを確かめ、以後は変えない。
-- ---------------------------------------------------------------------------
create or replace function public.guard_koseki_file_columns()
returns trigger language plpgsql as $$
declare
  v_folders text[];
begin
  if not public.is_api_user() then
    return new;
  end if;

  if tg_op = 'INSERT' then
    new.created_at := now();
    v_folders := storage.foldername(new.storage_path);
    if array_length(v_folders, 1) is distinct from 2
       or public.try_cast_uuid(v_folders[2]) is distinct from new.project_id
       or public.try_cast_uuid(v_folders[1]) is distinct from public.project_org(new.project_id) then
      raise exception '保存場所が案件と一致しません' using errcode = '42501';
    end if;
    return new;
  end if;

  if new.created_at is distinct from old.created_at
     or new.project_id is distinct from old.project_id
     or new.storage_path is distinct from old.storage_path
     or new.uploaded_by is distinct from old.uploaded_by then
    raise exception '戸籍ファイルの取り込み日時・案件・保存場所は変更できません' using errcode = '42501';
  end if;
  return new;
end $$;

drop trigger if exists guard_koseki_file_columns on public.koseki_files;
create trigger guard_koseki_file_columns
  before insert or update on public.koseki_files
  for each row execute function public.guard_koseki_file_columns();

-- ----- supabase/migrations/0016_fixed_rate_limits.sql -----
-- ============================================================================
-- 回数制限の上限と時間幅を、呼び出し側から変えられないようにする
--
-- 0008 の check_rate_limit は上限（p_max_requests）と時間幅（p_window_seconds）を
-- 引数で受け取っていた。RPC は利用者が直接呼べるため、
--   rpc/check_rate_limit {"p_action":"invitation","p_max_requests":1000000,"p_window_seconds":1}
-- を投げると、1秒幅の新しい窓が作られ、同時に「古い窓の掃除」で本来の1時間幅の
-- カウンタが消えた。招待メール・解析の回数制限を、利用者が自分で戻せたことになる。
--
-- 上限と時間幅は操作の種類ごとにDB側で固定し、引数は互換のために受け取るだけで使わない
-- （アプリの呼び出し lib/security/rateLimit.ts を変えずに済ませるため）。
-- 値は lib/security/rateLimit.ts の定数と同じにする。変えるときは両方を直すこと。
-- 知らない種類は例外にする（任意の種類名で、制限のかからない窓を作らせないため）。
-- ============================================================================

create or replace function public.rate_limit_config(p_action text)
returns table (max_requests integer, window_seconds integer)
language sql immutable as $$
  select config.max_requests, config.window_seconds from (values
    ('analysis',   20, 600),
    ('invitation', 10, 3600)
  ) as config(action, max_requests, window_seconds)
  where config.action = p_action
$$;

create or replace function public.check_rate_limit(
  p_action text,
  p_max_requests integer default null,
  p_window_seconds integer default null
)
returns table (allowed boolean, retry_after_seconds integer)
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_max integer;
  v_window integer;
  v_window_start timestamptz;
  v_count integer;
begin
  -- 引数の上限・時間幅は使わない（上の説明のとおり）
  select c.max_requests, c.window_seconds into v_max, v_window
    from public.rate_limit_config(p_action) c;
  if v_max is null then
    raise exception 'unknown rate limit action: %', p_action;
  end if;

  if v_user is null then
    return query select false, v_window;
    return;
  end if;

  -- 現在時刻をウィンドウ幅で切り捨て（例: 3600秒なら1時間刻みの境界）
  v_window_start := to_timestamp(floor(extract(epoch from now()) / v_window) * v_window);

  insert into rate_limits as rl (user_id, action, window_start, request_count)
  values (v_user, p_action, v_window_start, 1)
  on conflict (user_id, action, window_start)
  do update set request_count = rl.request_count + 1
  returning rl.request_count into v_count;

  -- 自分の古いウィンドウを掃除（テーブルの肥大化防止）。時間幅が固定なので、
  -- 掃除で消えるのは本当に終わった窓だけになる
  delete from rate_limits
   where user_id = v_user and action = p_action and window_start < v_window_start;

  if v_count > v_max then
    return query select
      false,
      greatest(
        1,
        ceil(extract(epoch from (v_window_start + make_interval(secs => v_window) - now())))::integer
      );
  else
    return query select true, 0;
  end if;
end $$;

-- 旧版（引数3つ・既定値なし）と同じ型の並びなので create or replace で置き換わる。
-- 解析用のラッパも、引数を渡さない形にしておく（値は上の設定が正）
create or replace function public.check_analysis_rate_limit(
  p_max_requests integer default 20,
  p_window_seconds integer default 600
)
returns table (allowed boolean, retry_after_seconds integer)
language sql security definer set search_path = public as $$
  select * from public.check_rate_limit('analysis');
$$;

-- ----- supabase/migrations/0017_realtime_private_channels.sql -----
-- ============================================================================
-- Realtime のチャンネルを、案件を見られる人だけが購読できるようにする
--
-- 同時編集の在席表示と入力中の下書き（hooks/useProjectCollaboration.ts）は
-- broadcast / presence で流している。broadcast はテーブルを経由しないため RLS が
-- かからず、公開チャンネルのままだと、公開されている anon キーと案件ID
-- （URLに出る）さえあれば、ログインしていない人でも入力中の氏名・本籍などを
-- 受け取れる経路になっていた。
--
-- Supabase の Realtime Authorization（private チャンネル）を使い、
-- realtime.messages のポリシーで購読・送信を判定する。
--   collab:project:{案件ID}  … 購読と在席は案件を見られる人、下書きの送信は編集できる人
--   tree_revisions:{案件ID}  … 購読は案件を見られる人（中身は tree_revisions の RLS でも絞られる）
--
-- 公開チャンネルを残すと、同じ名前の公開チャンネルで盗み聞きできる余地が残るため、
-- 適用後に Supabase のダッシュボードで Realtime の「Allow public access」を切ること
-- （docs/DEPLOY.md）。
--
-- realtime スキーマは Supabase が用意する。無い環境（素の Postgres）では何もしない。
-- ============================================================================

-- チャンネル名から案件IDを取り出す。形が違えば null（どのポリシーも通らない）
create or replace function public.realtime_topic_project(p_topic text, p_prefix text)
returns uuid language sql immutable as $$
  select case
    when p_topic like p_prefix || '%' then public.try_cast_uuid(substr(p_topic, length(p_prefix) + 1))
  end
$$;

do $$
begin
  if to_regclass('realtime.messages') is null then
    raise notice 'realtime.messages が無いため、Realtime の権限設定をスキップします';
    return;
  end if;

  execute 'drop policy if exists "project viewers can receive realtime" on realtime.messages';
  execute $p$
    create policy "project viewers can receive realtime"
      on realtime.messages for select to authenticated
      using (
        public.can_view_project(public.realtime_topic_project(realtime.topic(), 'collab:project:'))
        or public.can_view_project(public.realtime_topic_project(realtime.topic(), 'tree_revisions:'))
      )
  $p$;

  execute 'drop policy if exists "project members can send realtime" on realtime.messages';
  execute $p$
    create policy "project members can send realtime"
      on realtime.messages for insert to authenticated
      with check (
        (realtime.messages.extension = 'presence'
          and public.can_view_project(public.realtime_topic_project(realtime.topic(), 'collab:project:')))
        or (realtime.messages.extension = 'broadcast'
          and public.can_edit_project(public.realtime_topic_project(realtime.topic(), 'collab:project:')))
      )
  $p$;
end $$;

-- ----- supabase/migrations/0018_analysis_jobs.sql -----
-- 画面を閉じても解析結果を失わず、再開時の二重課金を避ける。
-- 原本と同じ権限・保管期間で保護し、サービスロールは使わない。
create table public.koseki_analysis_jobs (
  file_id uuid primary key references public.koseki_files(id) on delete cascade,
  file_ids uuid[] not null,
  input_key text not null,
  status text not null check (status in ('running', 'success', 'failed')),
  started_by uuid not null references auth.users(id),
  lease_token uuid not null,
  lease_until timestamptz not null,
  result jsonb,
  error text,
  updated_at timestamptz not null default now()
);
alter table public.koseki_analysis_jobs enable row level security;
create policy "read analysis with all source permissions" on public.koseki_analysis_jobs
for select to authenticated using (
  public.can_read_koseki_file(file_id) and
  not exists (select 1 from unnest(file_ids) f where not public.can_read_koseki_file(f))
);
revoke all on public.koseki_analysis_jobs from anon, authenticated;
grant select on public.koseki_analysis_jobs to authenticated;

create function public.claim_koseki_analysis(p_file uuid, p_files uuid[], p_input_key text, p_force boolean default false)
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
    values(p_file,actual,p_input_key,'running',auth.uid(),token,now()+interval '14 minutes')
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
    started_by=auth.uid(),lease_token=token,lease_until=now()+interval '14 minutes',
    result=null,error=null,updated_at=now() where file_id=p_file returning * into j;
  return to_jsonb(j)||jsonb_build_object('claimed',true);
end $$;

create function public.finish_koseki_analysis(p_file uuid, p_token uuid, p_result jsonb, p_error text, p_model text default null)
returns boolean language plpgsql security definer set search_path=public as $$
declare j public.koseki_analysis_jobs;
begin
  select * into j from koseki_analysis_jobs where file_id=p_file for update;
  if j.file_id is null or j.started_by<>auth.uid() or auth.uid() is null
    or p_token is null or j.lease_token<>p_token or j.status<>'running' or j.lease_until<=now()
    or exists(select 1 from unnest(j.file_ids) f where not public.can_modify_koseki_file(f)) then
    return false;
  end if;
  update koseki_analysis_jobs set status=case when p_result is null then 'failed' else 'success' end,
    result=p_result,error=case when p_result is null then left(p_error,300) else null end,
    updated_at=now() where file_id=p_file;
  -- 結果と一覧の状態を同じトランザクションで確定する。途中停止や旧ワーカーの更新を残さない。
  update koseki_files set analysis_status=case when p_result is null then 'failed' else 'success' end,
    analysis_error=case when p_result is null then left(p_error,300) else null end,
    analyzed_at=now(), person_count=case when p_result is null then null else jsonb_array_length(p_result->'people') end,
    family_count=case when p_result is null then null else jsonb_array_length(p_result->'families') end,
    analysis_model=case when p_result is null then null else p_model end
    where id=any(j.file_ids);
  return true;
end $$;
revoke all on function public.claim_koseki_analysis(uuid,uuid[],text,boolean) from public;
revoke all on function public.finish_koseki_analysis(uuid,uuid,jsonb,text,text) from public;
grant execute on function public.claim_koseki_analysis(uuid,uuid[],text,boolean) to authenticated;
grant execute on function public.finish_koseki_analysis(uuid,uuid,jsonb,text,text) to authenticated;

-- ----- supabase/migrations/0019_analysis_segments.sql -----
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
