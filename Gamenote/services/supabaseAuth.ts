import type { File } from 'expo-file-system'
import type { Session } from '@supabase/supabase-js'
import { requireSession, supabase } from './supabase'
import { sameSession } from './authSession'

function translateError(code?: string, fallback = 'ui.retry') {
  switch (code) {
    case 'invalid_credentials': return 'accountErrors.credentials'
    case 'weak_password': return 'register.passwordLength'
    case 'email_address_invalid': return 'register.emailInvalid'
    case 'over_request_rate_limit': return 'accountErrors.rateLimit'
    default: return fallback
  }
}

export async function signIn(email: string, password: string) {
  const { data, error } = await supabase.auth.signInWithPassword({
    email,
    password,
  })

  if (error) {
    return { success: false as const, error: translateError(error.code) }
  }

  return { success: true as const, user: data.user }
}

export async function signUp(email: string, password: string, name: string) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { name },
    },
  })

  if (error || !data?.session) {
    return { success: false as const, error: translateError(error?.code, 'accountErrors.registration') }
  }
  return { success: true as const }
}

export async function updateAvatar(source: string | File, expected: Session) {
  let avatarUrl: string
  if (typeof source === 'string') {
    avatarUrl = source.trim()
  } else {
    if (!source.size || source.size > 3 * 1024 * 1024) throw new Error('avatarSize')
    const image = await source.base64()
    const session = await requireSession(expected)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 25000)
    try {
      const response = await fetch('https://gamenote.eu/.netlify/functions/app-api', {
        method: 'POST',
        headers: {'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token},
        body: JSON.stringify({action: 'avatar', image}),
        signal: controller.signal,
      })
      if (!response.ok) throw new Error('avatarUpload')
      const data = await response.json()
      if (typeof data?.url !== 'string' || !data.url.startsWith('https://')) throw new Error('avatarUrl')
      avatarUrl = data.url
    } finally {
      clearTimeout(timeout)
    }
  }
  const url = new URL(avatarUrl)
  if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password || avatarUrl.length > 2048) {
    throw new Error('avatarUrl')
  }
  await requireSession(expected)
  const { error } = await supabase.auth.updateUser({ data: { avatar_url: avatarUrl } })
  if (error) {
    return { success: false as const, error: translateError(error.code) }
  }
  return { success: true as const }
}

export async function updateUsername(name: string) {
  const { error } = await supabase.auth.updateUser({ data: { name } })
  if (error) {
    return { success: false as const, error: translateError(error.code) }
  }
  return { success: true as const }
}

export type DeletionResult = 'deleted' | 'failed' | 'expired' | 'unknown'

export async function deleteAccount(expected: Session): Promise<DeletionResult> {
  let session: Session
  try {
    session = await requireSession(expected)
  } catch {
    return 'expired'
  }

  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 15000)
  try {
    // Veži brisanje uz potvrđenu sesiju.
    const { data, error, status } = await supabase.rpc('delete_user_account')
      .setHeader('Authorization', 'Bearer ' + session.access_token)
      .retry(false)
      .abortSignal(controller.signal)

    if (status === 401 || error?.code === 'PGRST301' || /jwt/i.test(error?.message ?? '')) return 'expired'
    if (error) return status >= 400 && status < 500 && status !== 408 ? 'failed' : 'unknown'
    if (data === false || data?.success === false) return 'failed'
    if (status === 204 && data === null) return 'deleted'
    if (status === 200 && (data === true || data?.success === true)) return 'deleted'
    return 'unknown'
  } catch {
    return 'unknown'
  } finally {
    clearTimeout(timeout)
  }
}

export async function clearAccountSession(expected: Session) {
  const before = await supabase.auth.getSession()
  if (before.error) throw before.error
  if (!sameSession(expected, before.data.session)) return

  const { error } = await supabase.auth.signOut({ scope: 'local' })
  // Mrežna pogreška može uslijediti nakon odjave.
  const after = await supabase.auth.getSession()
  if (after.error || sameSession(expected, after.data.session)) {
    throw after.error ?? error ?? new Error('session')
  }
}

export async function signOut() {
  const {error} = await supabase.auth.signOut({scope: 'local'})
  const result = await supabase.auth.getSession()
  return {success: !error && !result.error && result.data.session === null}
}

export async function updatePassword(newPassword: string, currentPassword: string) {
  const { error } = await supabase.auth.updateUser({ password: newPassword, current_password: currentPassword })
  if (error) {
    return { success: false as const, error: translateError(error.code) }
  }
  return { success: true as const, error: '' }
}
