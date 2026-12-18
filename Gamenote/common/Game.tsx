import {SeriesGame} from "@/common/GameSeries";
import {ProgressModeKey} from "@/common/ProgressSources";
import {GameStatus} from  "@/common/StatusCommons"

export interface Game {
  title: string
  game_id: string
  db_id?: string
  created_at?: string
  catalog_id?: string
  platform?: string
  genre?: string
  status?: GameStatus //'playing' | 'paused' | 'completed' | 'dropped' | 'backlog' | 'wishlist'
  rating?: number
  metacriticScore: number
  esrbRating?: string
  releaseDate: string
  webPage: string
  about: string
  series?: SeriesGame[];
  notes?: string
  publisher?: string
  image_url?: string
  background_image?: string
  screenshot_urls?: string[]
  play_time?: number
  start_date?: string
  end_date?: string
  progress_value?: number
  progress_total?: number
  progress_mode?: ProgressModeKey
  progress_unit?: string
  progress_source?: string

}
