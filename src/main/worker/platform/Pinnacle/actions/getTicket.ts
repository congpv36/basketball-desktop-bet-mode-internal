import fetch from 'node-fetch'

import { SPREAD } from '@shared/common/constants'
import { AccountType, TicketInfoDataBetType } from '@shared/common/types'

import { accountLogToFile } from '@/worker/lib/accountLogToFile'
import { getBalancePinnacle } from '@/worker/platform/Pinnacle/actions/getBalance'
import { PERIOD_BY_TARGET_TYPE } from '@/worker/platform/Pinnacle/common/contants'
import {
  PinnacleMarket,
  PinnaclePlaceBetSelection,
  PinnacleQuoteResponse,
  PinnacleQuoteSelection
} from '@/worker/platform/Pinnacle/common/types'
import {
  americanToMalayOdds,
  buildApiUrl,
  buildProxyAgent,
  buildSessionHeaders,
  formatProblem,
  parseSession
} from '@/worker/platform/Pinnacle/helper'

export type GetTicketData_Pinnacle = {
  selection: PinnaclePlaceBetSelection
  market: PinnacleMarket
  quote: PinnacleQuoteResponse
  americanPrice: number
  malayOdds: number
}

const buildResult = (
  ticket: TicketInfoDataBetType,
  ErrorCode: number,
  Message: string,
  extra: { Odds?: number; Data?: GetTicketData_Pinnacle | null; Min?: number; Max?: number } = {}
) => ({
  ErrorCode,
  Message,
  Hdp_point: ticket.hdp_point,
  HDP: ticket.HDP,
  Odds: extra.Odds ?? (ticket.odd || 0),
  Data: extra.Data ?? null,
  OldsOdd: ticket.odd,
  Min: extra.Min ?? 0,
  Max: extra.Max ?? 0
})

const findLimit = (limits: { amount: number; type: string }[] | undefined, pattern: RegExp) =>
  limits?.find((limit) => pattern.test(limit.type))?.amount

export const getTicket_Pinnacle = async (
  accountInfo: AccountType,
  ticket: TicketInfoDataBetType
) => {
  const { platformName, loginID } = accountInfo
  const log = (text: string) => accountLogToFile(platformName, loginID, text, 'BetList')

  if (!ticket.isBetAllowed) {
    await log(ticket.betRejectionReason)
    return buildResult(ticket, 400, 'No Bet By User')
  }

  const isSpread = ticket.typeOdd === SPREAD
  const isAwaySide = ticket.bet.trim() === ticket.nameAway.trim()
  const displayPoint = isAwaySide ? -Number(ticket.hdp_point) : ticket.hdp_point
  const halfLabel = ticket.targetType
  const period = PERIOD_BY_TARGET_TYPE[ticket.targetType]

  await log('')
  await log(
    `------------------------------------------------------------------------------------------------------------------------------------------`
  )
  await log(
    `--------------------[[GameType ${ticket.gameType}] ${ticket.nameHome} -vs- ${ticket.nameAway}: Bet ${ticket.bet}, ${halfLabel} ${ticket.type}@${displayPoint}, Odd: ${ticket.odd} ]--------------------`
  )
  await log('')

  try {
    if (period === undefined) {
      const message = `Error: TargetType ${ticket.targetType} not supported`
      await log(message)
      return buildResult(ticket, 1, message)
    }

    const session = parseSession(accountInfo.token)
    if (!session?.sessionToken) {
      return buildResult(ticket, 1, 'Error: Pinnacle session not found, please login again')
    }

    const { proxyAgent } = buildProxyAgent(accountInfo)
    const headers = buildSessionHeaders(session, accountInfo)

    const designation = isSpread
      ? ticket.bet.trim() === ticket.nameHome.trim()
        ? 'home'
        : 'away'
      : ticket.bet.trim() === 'Over'
        ? 'over'
        : 'under'

    await log(
      `Getting Ticket Data: ${ticket.bet}, ${halfLabel} ${ticket.type}@${displayPoint}, Odd: ${ticket.odd}`
    )

    const [balance, resMarkets] = await Promise.all([
      getBalancePinnacle(accountInfo),
      fetch(buildApiUrl(session, `matchups/${ticket.idEvent}/markets/related/straight`), {
        method: 'GET',
        headers,
        ...(proxyAgent && { agent: proxyAgent })
      })
    ])

    if (balance.ErrorCode !== 0) {
      await log(`Get Balance Fail: ${balance.Message}`)
      return buildResult(ticket, 1, `Error: ${balance.Message}`)
    }

    const betAmount = ticket.betAmount_Standard
    if (betAmount !== '' && +betAmount > Number(balance.credit)) {
      const message = `Error: Credit currently [${balance.credit}] less than bet amount setting [${betAmount}]`
      await log(message)
      return buildResult(ticket, 1, message)
    }

    const rawMarkets = await resMarkets.text()
    if (!resMarkets.ok) {
      const message = `Error: Get markets fail ${formatProblem(rawMarkets, resMarkets.status)}`
      await log(message)
      return buildResult(ticket, 1, message)
    }

    const markets = JSON.parse(rawMarkets) as PinnacleMarket[]
    const marketType = isSpread ? 'spread' : 'total'
    const homePoint = Number(ticket.hdp_point)

    const market = markets.find(
      (m) =>
        m.matchupId === Number(ticket.idEvent) &&
        m.period === period &&
        m.type === marketType &&
        m.prices.some(
          (p) => p.designation === (isSpread ? 'home' : 'over') && Number(p.points) === homePoint
        )
    )

    if (!market) {
      const message = `Error: Line ${marketType} ${halfLabel} @${homePoint} not found`
      await log(message)
      return buildResult(ticket, 1, message)
    }

    if (market.status !== 'open') {
      const message = `Error: Market status ${market.status}`
      await log(message)
      return buildResult(ticket, 1, message)
    }

    const price = market.prices.find((p) => p.designation === designation)
    if (!price) {
      const message = `Error: Price ${designation} not found in market ${market.key}`
      await log(message)
      return buildResult(ticket, 1, message)
    }

    const selection: PinnacleQuoteSelection = {
      matchupId: market.matchupId,
      marketKey: market.key,
      designation,
      price: price.price,
      ...(price.points !== undefined ? { points: price.points } : {})
    }

    const body = JSON.stringify({ oddsFormat: 'american', selections: [selection] })
    await log(`Payload Quote: ${body}`)

    const resQuote = await fetch(buildApiUrl(session, 'bets/straight/quote'), {
      method: 'POST',
      headers,
      body,
      ...(proxyAgent && { agent: proxyAgent })
    })

    const rawQuote = await resQuote.text()
    await log(`Response Quote (status ${resQuote.status}): ${rawQuote.slice(0, 3000)}`)

    if (!resQuote.ok) {
      return buildResult(ticket, 1, `Error: ${formatProblem(rawQuote, resQuote.status)}`)
    }

    const quote = JSON.parse(rawQuote) as PinnacleQuoteResponse
    const quotedSelection = quote.selections?.find((s) => s.marketKey === market.key)
    const americanPrice =
      quotedSelection?.price ??
      quote.classes?.find((c) => c.name === 'Straight')?.price ??
      price.price
    const odds = americanToMalayOdds(americanPrice)

    const limits = quote.limits ?? market.limits
    const min = findLimit(limits, /^minRiskStake$/) ?? findLimit(limits, /^min/i) ?? 0
    const max = findLimit(limits, /^maxRiskStake$/) ?? findLimit(limits, /^max/i) ?? 0

    const placeSelection: PinnaclePlaceBetSelection = {
      marketId: quotedSelection?.marketId,
      matchupId: market.matchupId,
      marketKey: market.key,
      designation,
      price: americanPrice,
      ...(price.points !== undefined ? { points: price.points } : {}),
      marketAltId: quotedSelection?.marketAltId
    }

    if (betAmount !== '' && +betAmount < min) {
      const message = `Error: Bet Amount [${betAmount}] less than Min Bet [${min}]`
      await log(message)
      return buildResult(ticket, 1, message)
    }

    return buildResult(ticket, 0, odds !== Number(ticket.odd) ? 'ODDS_CHANGE' : 'OK', {
      Odds: odds,
      Data: { selection: placeSelection, market, quote, americanPrice, malayOdds: odds },
      Min: min,
      Max: max
    })
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    console.log('Fetch Pinnacle Get Ticket Fail:', message)
    await log(`Get Ticket Fail: ${message}`)
    return buildResult(ticket, 1, `Error: Get Ticket Fail ${message}`)
  }
}
