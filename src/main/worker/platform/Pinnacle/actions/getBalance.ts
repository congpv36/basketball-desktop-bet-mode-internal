import fetch from 'node-fetch'

import { AccountType } from '@shared/common/types'

import { accountLogToFile } from '@/worker/lib/accountLogToFile'
import { PinnacleBalanceResponse } from '@/worker/platform/Pinnacle/common/types'
import {
  buildApiUrl,
  buildProxyAgent,
  buildSessionHeaders,
  formatProblem,
  parseSession
} from '@/worker/platform/Pinnacle/helper'

const emptyBalance = (ErrorCode: number, Message: string) => ({
  ErrorCode,
  Message,
  cashBalance: '',
  outstanding: '',
  givenCredit: '',
  credit: '',
  currency: ''
})

export const getBalancePinnacle = async (account: AccountType) => {
  const session = parseSession(account.token)
  if (!session?.sessionToken) {
    return emptyBalance(107, 'EXCEPTION in DoSpiderTask: Account has been logged out.')
  }

  const { proxyAgent } = buildProxyAgent(account)

  try {
    const res = await fetch(buildApiUrl(session, 'wallet/balance'), {
      method: 'GET',
      headers: buildSessionHeaders(session, account),
      ...(proxyAgent && { agent: proxyAgent })
    })

    const raw = await res.text()

    await accountLogToFile(
      account.platformName,
      account.loginID,
      `Response Balance (status ${res.status}): ${raw.slice(0, 2000)}`,
      'Program'
    )

    if (res.status === 401 || res.status === 403) {
      return emptyBalance(107, `Session expired: ${formatProblem(raw, res.status)}`)
    }

    if (!res.ok) {
      return emptyBalance(-1, `Error Res Balance: ${formatProblem(raw, res.status)}`)
    }

    let data: PinnacleBalanceResponse
    try {
      data = JSON.parse(raw)
    } catch {
      return emptyBalance(-1, `Invalid JSON response Balance (status ${res.status})`)
    }

    if (typeof data.amount !== 'number') {
      return emptyBalance(107, 'EXCEPTION in DoSpiderTask: Account has been logged out.')
    }

    return {
      ErrorCode: 0,
      Message: 'OK',
      cashBalance: String(data.amount),
      outstanding: '0',
      givenCredit: String(data.amount),
      credit: String(data.amount),
      currency: String(data.currency ?? '')
    }
  } catch (error) {
    console.error('Error fetching balance Pinnacle:', error)
    return emptyBalance(
      -1,
      `Error Res Balance: ${
        error instanceof Error ? error.message : 'Unstable network, proxy or server-side issue.'
      }`
    )
  }
}
