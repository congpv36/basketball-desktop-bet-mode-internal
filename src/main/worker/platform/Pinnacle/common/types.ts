export type PinnacleSite = {
  siteUrl: string
  apiRoot: string
  guestRoot: string
  apiKey: string
  recaptchaSiteKey: string | null
  recaptchaV2SiteKey: string | null
  recaptchaLoginEnabled: boolean
  clientVersion: string
}

export type PinnacleSession = PinnacleSite & {
  deviceUuid: string
  sessionToken: string
  trustCode: string
  expiresAt: string
}

export type PinnacleAppConfig = {
  version?: string
  api?: {
    haywire?: {
      apiKey?: string
      apiVersion?: string
      routes?: Record<string, { root?: string; guestRoot?: string }>
    }
  }
  features?: {
    recaptcha?: {
      v3SiteKey?: string
      v2SiteKey?: string
      enabled?: {
        global?: boolean
        versions?: { v3?: boolean }
        targetFeatures?: { login?: boolean }
      }
    }
  }
}

export type PinnacleSessionResponse = {
  token?: string
  trustCode?: string
  username?: string
  expiresAt?: string
  timeoutAt?: string
  scopes?: string[]
  constraints?: unknown[]
}

export type PinnacleProblem = {
  title?: string
  detail?: string
  status?: number
  type?: string
}

export type PinnacleParticipant = {
  alignment: 'home' | 'away' | 'neutral'
  name: string
  order: number
  state?: { score?: number }
  stats?: { period: number; score?: number }[]
}

export type PinnacleMatchup = {
  id: number
  type: 'matchup' | 'special'
  units: string
  parentId: number | null
  isLive: boolean
  startTime: string
  status: string
  league: { id: number; name: string; group?: string }
  participants: PinnacleParticipant[]
  periods?: { period: number; status: string; cutoffAt: string }[]
  state?: { minutes?: number; state?: number }
  liveMode?: string | null
}

export type PinnaclePrice = {
  designation: 'home' | 'away' | 'over' | 'under' | 'draw'
  points?: number
  price: number
}

export type PinnacleMarket = {
  matchupId: number
  key: string
  type: 'spread' | 'total' | 'moneyline' | 'team_total' | string
  period: number
  isAlternate: boolean
  status: string
  side?: string
  cutoffAt: string
  version: number
  limits?: { amount: number; type: string }[]
  prices: PinnaclePrice[]
}

export type PinnacleQuoteSelection = {
  matchupId: number
  marketKey: string
  designation: string
  price: number
  points?: number
}

export type PinnacleQuoteResponse = PinnacleProblem & {
  classes?: { name: string; price: number }[]
  limits?: { amount: number; type: string }[]
  selections?: (PinnacleQuoteSelection & {
    marketId?: number | null
    marketAltId?: number | null
  })[]
}

export type PinnaclePlaceBetSelection = {
  marketId?: number | null
  matchupId: number
  marketKey: string
  designation: string
  price: number
  points?: number
  marketAltId?: number | null
}

export type PinnaclePlaceBetResponse = PinnacleProblem & {
  id?: number
  requestId?: string
  status?: string
  price?: number
  stake?: number
}

export type PinnacleBetStatus = {
  requestId: string
  status: string
  outcome?: string
  id?: number
  price?: number
  stake?: number
  toWin?: number
  rejectionReason?: string
  reason?: string
}

export type PinnacleBetsResponse = PinnacleProblem & {
  bets?: PinnacleBetStatus[]
}

export type PinnacleBalanceResponse = PinnacleProblem & {
  amount?: number
  currency?: string
}
