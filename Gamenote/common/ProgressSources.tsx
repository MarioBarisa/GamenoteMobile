import {platformName} from "@/utils/catalog";

export const PROGRESS_MODES = [
  { key: 'completion_standard',     label: 'Completion %',       kind: 'percent', requiresTotal: true,  defaultUnit: '%',        badgeSource: 'standard' },
  { key: 'completion_nintendo',     label: 'Nintendo %',         kind: 'percent', requiresTotal: true,  defaultUnit: '%',        badgeSource: 'nintendo' },
  { key: 'achievements_steam',      label: 'Steam Achievements', kind: 'ratio',   requiresTotal: true,  defaultUnit: 'achv',     badgeSource: 'steam'    },
  { key: 'achievements_xbox',       label: 'Xbox Achievements',  kind: 'ratio',   requiresTotal: true,  defaultUnit: 'achv',     badgeSource: 'xbox'     },
  { key: 'achievements_gamecentre', label: 'Game Centre Achv.',  kind: 'ratio',   requiresTotal: true,  defaultUnit: 'achv',     badgeSource: 'apple'    },
  { key: 'trophies_psn',            label: 'PSN Trophies',       kind: 'count',   requiresTotal: true, defaultUnit: 'trophies', badgeSource: 'psn'      },
  { key: 'leaderboard_rank',        label: 'Leaderboard Rank',   kind: 'rank',    requiresTotal: true, defaultUnit: '#',        badgeSource: 'rank'     },
  { key: 'pokedex',                 label: 'Pokédex',            kind: 'ratio',   requiresTotal: true,  defaultUnit: 'caught',   badgeSource: 'nintendo' },
] as const;

type StandardMode = typeof PROGRESS_MODES[number]['key'];
export type LocalTracker = {key: `local_${string}`; label: string; color?: string};
export type ProgressModeKey = StandardMode | LocalTracker['key'];

export function validTrackerProgress(value?: number, total?: number) {
  return value !== undefined && total !== undefined && Number.isSafeInteger(value) && Number.isSafeInteger(total)
    && value >= 0 && total > 0 && value <= total;
}

export type ProgressModeKind = typeof PROGRESS_MODES[number]['kind'];

export const PROGRESS_MODE_MAP = Object.fromEntries(
  PROGRESS_MODES.map(m => [m.key, m])
) as Record<StandardMode, typeof PROGRESS_MODES[number]>;

export function progressLabel(  //HELPER FUNKCIJA ZA PROGRESS
  mode_key?: string,
  value?: number,
  total?: number
): string | null {
  if (!mode_key) return null;
  if (mode_key.startsWith('local_') && validTrackerProgress(value, total)) {
    return `${value}/${total} ( ${achievementPercent(value, total)}% )`;
  }
  const mode = PROGRESS_MODE_MAP[mode_key as StandardMode];
  if (!mode) return null;
  switch (mode.kind) {
    case 'count':   return value != null && total != null ? `${value}/${total} ( ${achievementPercent(value, total)}% )` : `${value ?? 0} ${mode.defaultUnit}`;
    case 'rank':    return value != null ? `#${value}` : null;
    case 'ratio':   return value != null && total != null ? `${value}/${total} ( ${achievementPercent(value, total)}% )` : null;
    case 'percent': {
      if (total && total > 0 && value != null)
        return `${value}/${total} ( ${achievementPercent(value, total)}% )`;
      return null;
    }
  }
}

export function isProgressModeKey(key: string): key is StandardMode {
  return Object.hasOwn(PROGRESS_MODE_MAP, key);
}

// Platforma -> zadani tip napretka
export const PLATFORM_PROGRESS_MODE: Record<string, ProgressModeKey> = {
  PlayStation: 'trophies_psn',
  'PlayStation 5': 'trophies_psn',
  'PlayStation 4': 'trophies_psn',
  Xbox: 'achievements_xbox',
  'Xbox Series X/S': 'achievements_xbox',
  'Xbox One': 'achievements_xbox',
  Nintendo: 'completion_nintendo',
  'Nintendo Switch': 'completion_nintendo',
  'Nintendo Switch 2': 'completion_nintendo',
  PC: 'achievements_steam',
  iOS: 'achievements_gamecentre',
  Android: 'completion_standard',
  Other: 'completion_standard',
};

export function achievementPercent(value?: number, total?: number): number {
  if (!value || !total || total <= 0) return 0
  if (value === total) return 100
  return Math.max(0, Math.min(99, Math.round((value / total) * 100)))
}

//BOJE PROGRESS BARA PREMA POSTOTKU PROLAZNOSTI
export function progressColor(value?: number, total?: number): string {
  const pct = achievementPercent(value, total)
  if (pct >= 100) return '#0d36f9'
  if (pct >= 98) return '#f90d74'
  if (pct >= 95) return '#12f90d'
  if (pct >= 90) return '#22C55E'
  if (pct >= 70) return '#84CC16'
  if (pct >= 45) return '#FACC15'
  if (pct >= 20) return '#F97316'
  if (pct >= 1) return '#EF4444'
  if (pct <= 1) return '#9A9898'
  return '#EF4444'
}
export function trackerFields(platform?: string, mode?: ProgressModeKey) {
  const standard = mode && isProgressModeKey(mode) ? PROGRESS_MODE_MAP[mode] : undefined;
  return {platform, progress_mode: mode, progress_source: platform || standard?.badgeSource,
    progress_unit: standard?.defaultUnit};
}

export function platformFields(platform: string) {
  return trackerFields(platform, Object.hasOwn(PLATFORM_PROGRESS_MODE, platform) ? PLATFORM_PROGRESS_MODE[platform] : undefined);
}

export function platformOptions(available: readonly string[], supported?: string[]) {
  if (!supported || !available.length) return {options: [...available], initial: undefined};
  const names = new Set(supported.map(name => platformName(name).toLowerCase()).filter(Boolean));
  const options = [...new Set(available)].filter(name => name.toLowerCase() !== "other" &&
    (!names.size || names.has(platformName(name).toLowerCase())));
  const initial = names.size && options.length === 1 ? options[0] : undefined;
  return {options: [...options, "Other"], initial};
}

export function trackerTotal(mode?: ProgressModeKey, achievements?: number) {
  if (!mode) return achievements;
  if (!isProgressModeKey(mode)) return;
  const unit = PROGRESS_MODE_MAP[mode].defaultUnit;
  if (unit === "%") return 100;
  if (unit === "achv" || unit === "trophies") return achievements;
}
