import { GAMENOTE_API_KEY } from '@/constants/env'
import {allowedContent, catalogId, catalogItem, screenshots, seriesItems} from "@/utils/catalog"

const BASE_URL = 'https://api.gamenote.eu/api'
const key = encodeURIComponent(GAMENOTE_API_KEY)

function catalogResults(items: unknown) {
  return Array.isArray(items) ? items.map(item => catalogItem(item)).filter(Boolean) : []
}

export async function searchGames(query: string, page = 1, signal?: AbortSignal) {
  const response = await fetch(
    `${BASE_URL}/games?key=${key}&search=${encodeURIComponent(query.trim())}&page=${page}&page_size=20`, {signal}
  )
  if (!response.ok) throw new Error("catalogSearch")
  const data = await response.json()
  if (!Array.isArray(data?.results)) throw new Error("catalogSearch")
  return {...data, results: catalogResults(data.results)}
}

async function fetchDetails(id: string, signal: AbortSignal) {
  const response = await fetch(BASE_URL + "/games/" + id + "?key=" + key, {signal})
  if (!response.ok) throw new Error("catalogDetails")
  const raw = await response.json()
  if (raw && !allowedContent(raw)) throw new Error("catalogRestricted")
  const game = catalogItem(raw)
  if (!game || String(game.id) !== id) throw new Error("catalogDetails")
  return game
}

type DetailRequest = {
  controller: AbortController
  result: ReturnType<typeof fetchDetails>
  readers: number
  expires: number
}

const details = new Map<string, DetailRequest>()

function sharedDetails(id: string) {
  const current = details.get(id)
  if (current && current.expires > Date.now()) return current
  const controller = new AbortController()
  const request: DetailRequest = {
    controller, result: fetchDetails(id, controller.signal), readers: 0, expires: Infinity,
  }
  details.set(id, request)
  void request.result.then(() => {
    request.expires = Date.now() + 15000
    for (const [key, item] of details) {
      if (item.expires !== Infinity && (item.expires <= Date.now() || details.size > 12)) details.delete(key)
    }
  }, () => {
    if (details.get(id) === request) details.delete(id)
  })
  return request
}

export async function getGameDetails(id: string, signal?: AbortSignal, reportFailure = false) {
  if (!catalogId(id)) return null
  try {
    signal?.throwIfAborted()
    const request = sharedDetails(id)
    request.readers++
    let cancel: (() => void) | undefined
    try {
      if (!signal) return await request.result
      const aborted = new Promise<never>((_, reject) => {
        cancel = () => reject(signal.reason ?? new Error("aborted"))
        signal.addEventListener("abort", cancel, {once: true})
      })
      return await Promise.race([request.result, aborted])
    } finally {
      if (cancel) signal?.removeEventListener("abort", cancel)
      request.readers--
      if (!request.readers && request.expires === Infinity && details.get(id) === request) {
        details.delete(id)
        request.controller.abort()
      }
    }
  } catch (error) {
    if (reportFailure) throw error
    return null
  }
}

export async function getGameScreenshots(id: string, signal?: AbortSignal) {
  if (!catalogId(id)) return []
  try {
    const response = await fetch(
      `${BASE_URL}/games/${id}/screenshots?key=${key}`, {signal}
    )

    if (!response.ok) {
      return []
    }

    const data = await response.json()
    return screenshots(data.results)
  } catch {
    return []
  }
}

export async function getGameAchievements(id: string) {
  try {
    const gameDetails = await getGameDetails(id)

    if (!gameDetails) {
      return { count: 0, results: [] }
    }

    let achievementCount = 0

    if (gameDetails.achievements_count && gameDetails.achievements_count > 0) {
      achievementCount = gameDetails.achievements_count
    }

    if (achievementCount === 0 && gameDetails.parent_achievements && gameDetails.parent_achievements.length > 0) {
      achievementCount = gameDetails.parent_achievements.length
    }


    return {
      count: achievementCount,
      results: gameDetails.parent_achievements || []
    }
  } catch {
    return { count: 0, results: [] }
  }
}

export async function getPopularGames() {
  try {
    const today = new Date()
    const oneYearAgo = new Date()
    oneYearAgo.setFullYear(today.getFullYear() - 1)

    const startDate = oneYearAgo.toISOString().split('T')[0] // YYYY-MM-DD format
    const endDate = today.toISOString().split('T')[0] // YYYY-MM-DD format

    const response = await fetch(
      `${BASE_URL}/games?key=${key}&dates=${startDate},${endDate}&metacritic=75,100&ordering=-metacritic&page_size=10`
    )

    if (!response.ok) {
      return []
    }

    const data = await response.json()
    return catalogResults(data.results)
  } catch {
    return []
  }
}

export async function getRecentGames() {
  try {
    const response = await fetch(
      `${BASE_URL}/games?key=${key}&ordering=-released&page_size=10`
    )

    if (!response.ok) {
      return []
    }

    const data = await response.json()
    return catalogResults(data.results)
  } catch {
    return []
  }
}

export async function getThisYearGames() {
  try {
    const today = new Date()
    const currentYear = today.getFullYear()
    const startOfYear = `${currentYear}-01-01`
    const todayFormatted = today.toISOString().split('T')[0] // YYYY-MM-DD format

    const response = await fetch(
      `${BASE_URL}/games?key=${key}&dates=${startOfYear},${todayFormatted}&ordering=-added&page_size=10`
    )

    if (!response.ok) {
      return []
    }

    const data = await response.json()
    return catalogResults(data.results)
  } catch {
    return []
  }
}

export async function getGameSeries(gameId: string, signal?: AbortSignal) {
  if (!catalogId(gameId)) return {results: []}
  try {
    const response = await fetch(`${BASE_URL}/games/${gameId}/game-series?key=${key}`, {signal})

    if (!response.ok) {
      return { results: [] }
    }

    return {results: seriesItems((await response.json()).results) ?? []}
  } catch {
    return { results: [] }
  }
}
