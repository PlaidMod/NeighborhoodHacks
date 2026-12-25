// How each body's board is chosen, for /app/districts/[id]. Keyed by catalog ID (data/bodies.yaml, where each
// row's elected_or_appointed text and source are) and by the /app demo IDs (lib/prototype/bodies.ts). A body with
// no verified answer is "unknown": the page says so and links its official site instead of guessing.

export type BoardChoice =
  /** Voters elect the members. */
  | 'elected'
  /** Other public bodies or officials choose the members. */
  | 'appointed'
  /** Some members are elected and some are not. */
  | 'mixed'
  /** Emergency services districts: appointed or elected, depending on the district (Harris County OCA). */
  | 'varies'
  /** No board of its own: Commissioners Court governs it. */
  | 'commissionersCourt'
  | 'unknown'

const CHOICES: Readonly<Record<string, BoardChoice>> = {
  commissioners_court: 'elected',
  houston_city_council: 'elected',
  cfisd_board: 'elected',
  hcc_board: 'elected',
  lone_star_board: 'elected',
  san_jacinto_college_board: 'elected',
  lee_college_board: 'elected',
  nhcrwa: 'elected',
  hisd_board: 'appointed',
  port_houston: 'appointed',
  whcrwa: 'appointed',
  chcrwa: 'appointed',
  nfbwa: 'appointed',
  metro: 'appointed',
  hcad: 'mixed',
  flood_control: 'commissionersCourt',
  // Demo IDs
  hisd: 'appointed',
  'harris-health': 'appointed',
  hcfcd: 'commissionersCourt',
  'houston-council': 'elected',
  'harris-court': 'elected',
  'fortbend-court': 'elected',
  cyfair: 'elected',
  hcc: 'elected',
  lonestar: 'elected',
  sanjac: 'elected',
}

export function boardChoice(bodyId: string): BoardChoice {
  if (Object.hasOwn(CHOICES, bodyId)) return CHOICES[bodyId]!
  return /^hc_esd_\d+$/.test(bodyId) ? 'varies' : 'unknown'
}
