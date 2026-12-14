import { getSupabaseBrowserClient } from '../supabase/client'

export interface ProjectSummary {
  id: string
  orgId: string
  name: string
  clientName: string | null
  createdAt: string
  updatedAt: string
}

interface ProjectRow {
  id: string
  org_id: string
  name: string
  client_name: string | null
  created_at: string
  updated_at: string
}

function toSummary(row: ProjectRow): ProjectSummary {
  return {
    id: row.id,
    orgId: row.org_id,
    name: row.name,
    clientName: row.client_name,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

/** アクセス可能な案件の一覧（RLSがロール・アサインに応じて絞り込む） */
export async function fetchProjects(orgId: string): Promise<ProjectSummary[]> {
  const supabase = getSupabaseBrowserClient()
  const { data, error } = await supabase
    .from('projects')
    .select('id, org_id, name, client_name, created_at, updated_at')
    .eq('org_id', orgId)
    .order('updated_at', { ascending: false })
  if (error) throw new Error(`案件一覧の取得に失敗しました: ${error.message}`)
  return (data as ProjectRow[]).map(toSummary)
}

export async function fetchProject(projectId: string): Promise<ProjectSummary | null> {
  const supabase = getSupabaseBrowserClient()
  const { data, error } = await supabase
    .from('projects')
    .select('id, org_id, name, client_name, created_at, updated_at')
    .eq('id', projectId)
    .maybeSingle()
  if (error) throw new Error(`案件の取得に失敗しました: ${error.message}`)
  return data ? toSummary(data as ProjectRow) : null
}

export async function createProject(
  orgId: string,
  name: string,
  clientName?: string
): Promise<string> {
  const supabase = getSupabaseBrowserClient()
  const { data, error } = await supabase.rpc('create_project', {
    p_org: orgId,
    p_name: name,
    p_client_name: clientName ?? null,
  })
  if (error) throw new Error(`案件の作成に失敗しました: ${error.message}`)
  return data as string
}

// ストレージで一度に消せるオブジェクト数の上限より小さくまとめて消す
const STORAGE_REMOVE_CHUNK = 500

export async function deleteProject(project: ProjectSummary): Promise<void> {
  const supabase = getSupabaseBrowserClient()

  // **戸籍の原本（ストレージの実体）を先に消す。**案件の行を消すとファイルの行も連鎖して消え、
  // 実体を消す権限の判定材料（行・案件）が無くなる。以前は行だけを消しており、
  // 「完全に削除」と表示しながら原本がストレージに残り、誰も消せなくなっていた
  const { data: files, error: listError } = await supabase
    .from('koseki_files')
    .select('storage_path')
    .eq('project_id', project.id)
  if (listError) throw new Error(`案件の削除に失敗しました（原本の一覧を取得できません）: ${listError.message}`)

  const paths = (files ?? []).map(file => file.storage_path as string)
  for (let i = 0; i < paths.length; i += STORAGE_REMOVE_CHUNK) {
    const { error: storageError } = await supabase.storage
      .from('koseki')
      .remove(paths.slice(i, i + STORAGE_REMOVE_CHUNK))
    // 原本を消せなかったら案件は消さない（消すと原本だけが残り、もう消せなくなる）
    if (storageError) throw new Error(`案件の削除に失敗しました（原本を削除できません）: ${storageError.message}`)
  }

  const { error } = await supabase.from('projects').delete().eq('id', project.id)
  if (error) throw new Error(`案件の削除に失敗しました: ${error.message}`)
}

/** この案件を現在のユーザーが編集できるか（RLSと同じ判定をRPCで問い合わせる） */
export async function fetchCanEditProject(projectId: string): Promise<boolean> {
  const supabase = getSupabaseBrowserClient()
  const { data, error } = await supabase.rpc('can_edit_project', { p_project: projectId })
  if (error) return false
  return data === true
}

// ---- 案件へのアサイン管理 ----

export async function fetchProjectMemberIds(projectId: string): Promise<string[]> {
  const supabase = getSupabaseBrowserClient()
  const { data, error } = await supabase
    .from('project_members')
    .select('user_id')
    .eq('project_id', projectId)
  if (error) throw new Error(`アサイン情報の取得に失敗しました: ${error.message}`)
  return (data as { user_id: string }[]).map(r => r.user_id)
}

export async function assignProjectMember(
  orgId: string,
  projectId: string,
  userId: string
): Promise<void> {
  const supabase = getSupabaseBrowserClient()
  const { error } = await supabase
    .from('project_members')
    .insert({ project_id: projectId, user_id: userId })
  if (error) throw new Error(`アサインに失敗しました: ${error.message}`)
}

export async function unassignProjectMember(
  orgId: string,
  projectId: string,
  userId: string
): Promise<void> {
  const supabase = getSupabaseBrowserClient()
  const { error } = await supabase
    .from('project_members')
    .delete()
    .eq('project_id', projectId)
    .eq('user_id', userId)
  if (error) throw new Error(`アサイン解除に失敗しました: ${error.message}`)
}
