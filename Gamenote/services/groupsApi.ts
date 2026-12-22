import type {GameGroup, Group} from '@/common/groups'
import { supabase } from './supabase'

async function readPages<T extends GameGroup | Group>(table: string, userId: string, signal: AbortSignal) {
  const rows: T[] = []
  const ids = new Set<string>()
  let total: number | undefined
  for (;;) {
    signal.throwIfAborted()
    const query = supabase.from(table).select('*', {count: 'exact'}).eq('user_id', userId).order('id').limit(500)
    const cursor = rows.at(-1)?.id
    const {data, error, count} = cursor
      ? await query.gt('id', cursor).abortSignal(signal)
      : await query.abortSignal(signal)
    signal.throwIfAborted()
    if (error) throw error
    if (!Array.isArray(data) || count === null || !Number.isSafeInteger(count)) throw new Error('incomplete')
    total ??= count
    if (rows.length + count !== total || data.length > count || (count && !data.length)) throw new Error('incomplete')
    for (const row of data) {
      if (!row?.id || ids.has(row.id) || (cursor && row.id <= cursor) || row.user_id !== userId) throw new Error('incomplete')
      ids.add(row.id)
      rows.push(row as T)
    }
    if (rows.length === total) return rows
  }
}

export async function listGroups(userId: string, signal = new AbortController().signal) {
  const groups = await readPages<Group>('groups', userId, signal)
  return groups.sort((a, b) => (b.created_at ?? '').localeCompare(a.created_at ?? ''))
}

export function listMemberships(userId: string, signal: AbortSignal) {
  return readPages<GameGroup>('game_groups', userId, signal)
}

export function watchGroups(userId: string, refresh: () => void, hasRow: (table: 'groups' | 'game_groups', id: string) => boolean) {
  const channel = supabase.channel('groups:' + userId, {
    config: {postgres_changes_options: {wait: true}},
  })
  let timer: ReturnType<typeof setTimeout>
  let active = true
  const schedule = () => {
    if (!active) return
    clearTimeout(timer)
    timer = setTimeout(refresh, 250)
  }
  for (const table of ['groups', 'game_groups'] as const) {
    const filter = 'user_id=eq.' + userId
    channel.on('postgres_changes', {schema: 'public', event: 'INSERT', table, filter}, schedule)
    channel.on('postgres_changes', {schema: 'public', event: 'UPDATE', table, filter}, schedule)
    channel.on('postgres_changes', {schema: 'public', event: 'DELETE', table}, ({old}) => {
      if (!active || !old?.id) return
      // DELETE često vraća samo primarni ključ.
      if (old.user_id ? old.user_id === userId : hasRow(table, old.id)) schedule()
    })
  }
  channel.subscribe(status => {
    if (status === 'SUBSCRIBED') schedule()
  })
  return () => {
    active = false
    clearTimeout(timer)
    void supabase.removeChannel(channel)
  }
}

export type MembershipField = 'game_id' | 'group_id'

export async function saveMemberships(userId: string, field: MembershipField, id: string, values: string[], add: boolean) {
  const ids = [...new Set(values)]
  if (!id || ids.some(value => !value)) throw new Error('missingId')
  if (!ids.length) return []
  const other = field === 'game_id' ? 'group_id' : 'game_id'
  if (!add) {
    const {error} = await supabase.from('game_groups').delete().eq('user_id', userId).eq(field, id).in(other, ids)
    if (error) throw error
    return []
  }
  const links = ids.map(value => ({user_id: userId, [field]: id, [other]: value}))
  const {data, error} = await supabase.from('game_groups').insert(links).select()
  if (error?.code === '23505') {
    // Prekid veze nakon uspješnog spremanja.
    const existing = await supabase.from('game_groups').select().eq('user_id', userId).eq(field, id).in(other, ids)
    if (existing.error) throw existing.error
    const saved: GameGroup[] = existing.data
    const found = new Set(saved.map(link => link[other]))
    const missing = ids.filter(value => !found.has(value))
    if (missing.length === ids.length) throw error
    const remaining: GameGroup[] = await saveMemberships(userId, field, id, missing, true)
    return [...saved, ...remaining]
  }
  if (error) throw error
  if (data.length !== ids.length) throw new Error('incomplete')
  return data as GameGroup[]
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
