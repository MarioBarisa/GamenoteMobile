import type {GameGroup} from '@/common/groups'
import { supabase } from './supabase'

// Minimal groups API wrapper
// Tables expected:
// groups(id, user_id, name, type, rating, created_at)
// game_groups(id, user_id, game_id, group_id)

export async function listGroups(userId: string, signal?: AbortSignal) {
  const query = supabase.from('groups').select('*').eq('user_id', userId).order('created_at', { ascending: false })
  const { data, error } = await (signal ? query.abortSignal(signal) : query)
  if (error) throw error
  return data || []
}

export async function listMemberships(userId: string, signal: AbortSignal): Promise<GameGroup[]> {
  const links: GameGroup[] = []
  const pageSize = 500
  for (;;) {
    signal.throwIfAborted()
    const query = supabase.from('game_groups').select('*').eq('user_id', userId).order('id').limit(pageSize)
    if (links.length) query.gt('id', links[links.length - 1].id)
    const {data, error} = await query.abortSignal(signal)
    if (error) throw error
    if (!data?.length) return links
    links.push(...data)
    if (data.length < pageSize) return links
  }
}

export async function getGroup(groupId: string, userId: string) {
  const { data, error } = await supabase
    .from('groups')
    .select('*')
    .eq('id', groupId)
    .eq('user_id', userId)
    .single()
  if (error) throw error
  return data
}

export async function createGroup({ user_id, name, type, rating = null }: { user_id: string; name: string; type: string; rating?: number | null }) {
  const { data, error } = await supabase
    .from('groups')
    .insert([{ user_id, name, type: type || 'collection', rating }])
    .select()
    .single()
  if (error) throw error
  return data
}

export async function updateGroup(groupId: string, userId: string, payload: Record<string, any>) {
  const { data, error } = await supabase
    .from('groups')
    .update(payload)
    .eq('id', groupId)
    .eq('user_id', userId)
    .select()
    .single()
  if (error) throw error
  return data
}

export async function deleteGroup(groupId: string, userId: string) {
  const { error } = await supabase
    .from('groups')
    .delete()
    .eq('id', groupId)
    .eq('user_id', userId)
  if (error) throw error
}

export async function listGroupGames(groupId: string, userId: string) {
  const { data, error } = await supabase
    .from('game_groups')
    .select('*, games:game_id(*)')
    .eq('group_id', groupId)
    .eq('user_id', userId)
  if (error) throw error
  return data || []
}

export async function listGameGroups(gameId: string, userId: string) {
  const { data, error } = await supabase
    .from('game_groups')
    .select('*, groups:group_id(*)')
    .eq('game_id', gameId)
    .eq('user_id', userId)
  if (error) throw error
  return data || []
}

export async function addGameToGroup({ user_id, group_id, game_id }: { user_id: string; group_id: string; game_id: string }) {
  const { data, error } = await supabase
    .from('game_groups')
    .insert([{ user_id, group_id, game_id }])
    .select()
    .single()
  if (error?.code === "23505") {
    const existing = await supabase.from('game_groups').select().match({user_id, group_id, game_id}).single()
    if (!existing.error) return existing.data
  }
  if (error) throw error
  return data
}

export async function removeGameFromGroup({ user_id, group_id, game_id }: { user_id: string; group_id: string; game_id: string }) {
  const { error } = await supabase
    .from('game_groups')
    .delete()
    .eq('user_id', user_id)
    .eq('group_id', group_id)
    .eq('game_id', game_id)
  if (error) throw error
}
