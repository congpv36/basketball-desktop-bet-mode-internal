import { HDP_FH, HDP_FT, OU_FH, OU_FT, SPREAD, TARGET_TYPE, TOTAL } from '@shared/common/constants'

export const BASKETBALL_SPORT_ID = 4

export const API_VERSION = '0.1'

export const RECAPTCHA_ACTION_LOGIN = 'loginRecaptcha'

export const RECAPTCHA_TIMEOUT_MS = 60_000

export const RECAPTCHA_V2_TIMEOUT_MS = 180_000

export const INVALID_CAPTCHA = 'INVALID_CAPTCHA'

export const LOGIN_ERROR_MESSAGES: Record<string, string> = {
  AUTH_FAILED: 'Invalid username or password.',
  UPSTREAM_ERROR: 'Invalid username or password.',
  INVALID_CAPTCHA: 'Captcha verification failed. Please try again.'
}

export const KEEP_ALIVE_INTERVAL_MS = 5 * 60_000

export const SESSION_REUSE_MIN_REMAINING_MS = 10 * 60_000

export const PLACE_BET_POLL_INTERVAL_MS = 1_000

export const PLACE_BET_POLL_TIMEOUT_MS = 30_000

export const DEFAULT_CLIENT_VERSION = '8.4.42-rel'

export const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36'

export const MARKET_CONFIGS = [
  {
    period: 0,
    marketType: 'spread',
    targetType: TARGET_TYPE.FULL_TIME,
    type: 'HDP',
    typeOdd: SPREAD,
    betType: HDP_FT,
    sides: ['home', 'away']
  },
  {
    period: 0,
    marketType: 'total',
    targetType: TARGET_TYPE.FULL_TIME,
    type: 'OU',
    typeOdd: TOTAL,
    betType: OU_FT,
    sides: ['over', 'under']
  },
  {
    period: 1,
    marketType: 'spread',
    targetType: TARGET_TYPE.FIRST_TIME,
    type: 'HDP',
    typeOdd: SPREAD,
    betType: HDP_FH,
    sides: ['home', 'away']
  },
  {
    period: 1,
    marketType: 'total',
    targetType: TARGET_TYPE.FIRST_TIME,
    type: 'OU',
    typeOdd: TOTAL,
    betType: OU_FH,
    sides: ['over', 'under']
  },
  {
    period: 3,
    marketType: 'spread',
    targetType: TARGET_TYPE.FIRST_QUARTER,
    type: 'HDP',
    typeOdd: SPREAD,
    betType: HDP_FT,
    sides: ['home', 'away']
  },
  {
    period: 3,
    marketType: 'total',
    targetType: TARGET_TYPE.FIRST_QUARTER,
    type: 'OU',
    typeOdd: TOTAL,
    betType: OU_FT,
    sides: ['over', 'under']
  },
  {
    period: 4,
    marketType: 'spread',
    targetType: TARGET_TYPE.SECOND_QUARTER,
    type: 'HDP',
    typeOdd: SPREAD,
    betType: HDP_FT,
    sides: ['home', 'away']
  },
  {
    period: 4,
    marketType: 'total',
    targetType: TARGET_TYPE.SECOND_QUARTER,
    type: 'OU',
    typeOdd: TOTAL,
    betType: OU_FT,
    sides: ['over', 'under']
  },
  {
    period: 5,
    marketType: 'spread',
    targetType: TARGET_TYPE.THIRD_QUARTER,
    type: 'HDP',
    typeOdd: SPREAD,
    betType: HDP_FT,
    sides: ['home', 'away']
  },
  {
    period: 5,
    marketType: 'total',
    targetType: TARGET_TYPE.THIRD_QUARTER,
    type: 'OU',
    typeOdd: TOTAL,
    betType: OU_FT,
    sides: ['over', 'under']
  },
  {
    period: 6,
    marketType: 'spread',
    targetType: TARGET_TYPE.FOURTH_QUARTER,
    type: 'HDP',
    typeOdd: SPREAD,
    betType: HDP_FT,
    sides: ['home', 'away']
  },
  {
    period: 6,
    marketType: 'total',
    targetType: TARGET_TYPE.FOURTH_QUARTER,
    type: 'OU',
    typeOdd: TOTAL,
    betType: OU_FT,
    sides: ['over', 'under']
  }
] as const

export const PERIOD_BY_TARGET_TYPE: Record<string, number> = Object.fromEntries(
  MARKET_CONFIGS.map((config) => [config.targetType, config.period])
)

export const buildHeadersPinnacle = (
  site: { siteUrl: string; apiKey: string; deviceUuid: string; sessionToken?: string },
  account: { customIP?: string | null }
) => ({
  accept: 'application/json',
  'accept-language': 'en-US,en;q=0.9',
  'content-type': 'application/json',
  origin: site.siteUrl,
  referer: `${site.siteUrl}/`,
  'sec-ch-ua': '"Not?A_Brand";v="99", "Chromium";v="130"',
  'sec-ch-ua-mobile': '?0',
  'sec-ch-ua-platform': '"Windows"',
  'sec-fetch-dest': 'empty',
  'sec-fetch-mode': 'cors',
  'sec-fetch-site': 'same-site',
  'user-agent': USER_AGENT,
  'x-api-key': site.apiKey,
  'x-device-uuid': site.deviceUuid,
  ...(site.sessionToken ? { 'x-session': site.sessionToken } : {}),
  ...(account.customIP ? { 'X-Forwarded-For': account.customIP } : {})
})
