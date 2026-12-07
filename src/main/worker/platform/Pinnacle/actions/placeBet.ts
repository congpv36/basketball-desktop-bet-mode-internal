import { setTimeout as sleep } from 'timers/promises'

import fetch from 'node-fetch'
import { v4 as uuidv4 } from 'uuid'

import { AccountType, TicketInfoDataBetType } from '@shared/common/types'

import { accountLogToFile } from '@/worker/lib/accountLogToFile'
import { handleBetError, handleBetSuccess } from '@/worker/lib/handleLogBet'
import { isOddInRange } from '@/worker/lib/isOddInRange'
import { GetTicketData_Pinnacle } from '@/worker/platform/Pinnacle/actions/getTicket'
import {
  PLACE_BET_POLL_INTERVAL_MS,
  PLACE_BET_POLL_TIMEOUT_MS
} from '@/worker/platform/Pinnacle/common/contants'
import {
  PinnacleBetsResponse,
  PinnacleBetStatus,
  PinnaclePlaceBetResponse,
  PinnacleSession
} from '@/worker/platform/Pinnacle/common/types'
import {
  buildApiUrl,
  buildProxyAgent,
  buildSessionHeaders,
  formatProblem,
  parseSession
} from '@/worker/platform/Pinnacle/helper'

const ACCEPTED_STATUSES = ['unsettled', 'accepted', 'settled']

const rejectResult = async (accountInfo: AccountType, info: string) => {
  await accountLogToFile(accountInfo.platformName, accountInfo.loginID, info, 'BetList')
  return {
    ErrorCode: 400,
    Data: { info, receiptID: '', receiptStatus: '' }
  }
}

export const placeBet_Pinnacle = async (
  ticket: TicketInfoDataBetType,
  accountInfo: AccountType,
  dataGetTicketInfo: GetTicketData_Pinnacle | null
) => {
  if (!ticket.isBetAllowed) {
    return rejectResult(accountInfo, ticket.betRejectionReason)
  }

  if (ticket.checkOdd == 1 && !isOddInRange(ticket.oddFrom, ticket.oddTo, String(ticket.odd))) {
    return rejectResult(accountInfo, 'Error: CheckOdd setting do not match.')
  }

  const {
    ErrorCode: ErrorCode_ProcessBet,
    Info,
    receiptID
  } = await bettingProcessBet_Pinnacle(accountInfo, ticket, dataGetTicketInfo)

  return {
    ErrorCode: ErrorCode_ProcessBet,
    Data: {
      info: String(Info),
      receiptID: String(receiptID),
      receiptStatus: ErrorCode_ProcessBet == 0 ? 'Success' : 'Fail'
    }
  }
}

async function pollBetStatus(
  session: PinnacleSession,
  accountInfo: AccountType,
  requestId: string
): Promise<PinnacleBetStatus | null> {
  const { proxyAgent } = buildProxyAgent(accountInfo)
  const deadline = Date.now() + PLACE_BET_POLL_TIMEOUT_MS
  let last: PinnacleBetStatus | null = null

  while (Date.now() < deadline) {
    await sleep(PLACE_BET_POLL_INTERVAL_MS)

    try {
      const res = await fetch(
        buildApiUrl(session, `bets?requestIds=${encodeURIComponent(requestId)}`),
        {
          method: 'GET',
          headers: buildSessionHeaders(session, accountInfo),
          ...(proxyAgent && { agent: proxyAgent })
        }
      )
      if (!res.ok) continue

      const data = (await res.json()) as PinnacleBetsResponse
      const bet = data.bets?.find((b) => b.requestId === requestId)
      if (!bet) continue

      last = bet
      if (bet.status !== 'pending') return bet
    } catch {
      continue
    }
  }

  return last
}

async function bettingProcessBet_Pinnacle(
  accountInfo: AccountType,
  ticket: TicketInfoDataBetType,
  dataGetTicketInfo: GetTicketData_Pinnacle | null
) {
  const { platformName, loginID } = accountInfo

  try {
    const session = parseSession(accountInfo.token)
    if (!session?.sessionToken) throw new Error('Pinnacle session not found')

    const selection = dataGetTicketInfo?.selection
    if (!selection?.marketKey) throw new Error('Pinnacle ticket data not found')

    const stake = Number(ticket.betAmount_Standard)
    if (!stake || stake <= 0) throw new Error(`Invalid stake [${ticket.betAmount_Standard}]`)

    const requestId = uuidv4()
    const body = JSON.stringify({
      oddsFormat: 'american',
      requestId,
      acceptBetterPrices: true,
      class: 'Straight',
      selections: [
        {
          ...(selection.marketId != null ? { marketId: selection.marketId } : {}),
          matchupId: selection.matchupId,
          marketKey: selection.marketKey,
          designation: selection.designation,
          price: selection.price,
          ...(selection.points != null ? { points: selection.points } : {}),
          ...(selection.marketAltId != null ? { marketAltId: selection.marketAltId } : {})
        }
      ],
      stake,
      originTag: 'm:bsd',
      acceptBetterPrice: true
    })

    await accountLogToFile(
      platformName,
      loginID,
      `Betting Info: ${ticket.bet}, ${ticket.targetType} ${ticket.type}@${ticket.bet.trim() == ticket.nameAway.trim() ? -Number(ticket.hdp_point) : ticket.hdp_point}, Odd: ${ticket.odd}`,
      'BetList'
    )
    await accountLogToFile(platformName, loginID, `Payload: ${body}`, 'BetList')

    const { proxyAgent } = buildProxyAgent(accountInfo)
    const res = await fetch(buildApiUrl(session, 'bets/straight'), {
      method: 'POST',
      headers: buildSessionHeaders(session, accountInfo),
      body,
      ...(proxyAgent && { agent: proxyAgent })
    })

    const raw = await res.text()
    await accountLogToFile(
      platformName,
      loginID,
      `Response BET_PLACEMENT (status ${res.status}): ${raw.slice(0, 2000)}`,
      'BetList'
    )

    if (!res.ok) {
      return await handleBetError(platformName, loginID, formatProblem(raw, res.status))
    }

    const placed = JSON.parse(raw) as PinnaclePlaceBetResponse
    const placedStatus = String(placed.status ?? '').toLowerCase()

    if (ACCEPTED_STATUSES.includes(placedStatus)) {
      return await handleBetSuccess(
        platformName,
        loginID,
        placed.id ?? placed.requestId ?? requestId
      )
    }

    if (placedStatus !== 'pending_acceptance' && placedStatus !== 'pending') {
      return await handleBetError(platformName, loginID, `Bet status ${placed.status}`)
    }

    const bet = await pollBetStatus(session, accountInfo, placed.requestId ?? requestId)
    await accountLogToFile(
      platformName,
      loginID,
      `Bet Status: ${JSON.stringify(bet ? { ...bet, selections: undefined } : null)}`,
      'BetList'
    )

    if (!bet || bet.status === 'pending') {
      return await handleBetError(
        platformName,
        loginID,
        `Bet still pending after ${PLACE_BET_POLL_TIMEOUT_MS / 1000}s, please check bet history (requestId ${requestId})`
      )
    }

    if (!ACCEPTED_STATUSES.includes(bet.status)) {
      return await handleBetError(
        platformName,
        loginID,
        `Bet ${bet.status}${bet.rejectionReason || bet.reason ? `: ${bet.rejectionReason ?? bet.reason}` : ''}`
      )
    }

    return await handleBetSuccess(platformName, loginID, bet.id ?? requestId)
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    console.error('Pinnacle BET_PLACEMENT Fail:', errorMessage)
    return await handleBetError(platformName, loginID, errorMessage)
  }
}
