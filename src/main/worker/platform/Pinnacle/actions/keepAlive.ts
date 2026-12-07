import fetch from 'node-fetch'

import { AccountType } from '@shared/common/types'

import { accountLogToFile } from '@/worker/lib/accountLogToFile'
import { KEEP_ALIVE_INTERVAL_MS } from '@/worker/platform/Pinnacle/common/contants'
import {
  buildApiUrl,
  buildProxyAgent,
  buildSessionHeaders,
  formatProblem,
  parseSession
} from '@/worker/platform/Pinnacle/helper'

const lastKeepAliveAt = new Map<string, number>()

export const keepAlivePinnacle = async (account: AccountType) => {
  const now = Date.now()
  if (now - (lastKeepAliveAt.get(account.id) ?? 0) < KEEP_ALIVE_INTERVAL_MS) {
    return { ErrorCode: 0, Message: 'Skipped' }
  }

  const session = parseSession(account.token)
  if (!session?.sessionToken) {
    return { ErrorCode: 107, Message: 'Pinnacle session not found' }
  }

  const { proxyAgent } = buildProxyAgent(account)

  try {
    const res = await fetch(buildApiUrl(session, `sessions/${session.sessionToken}`), {
      method: 'PUT',
      headers: buildSessionHeaders(session, account),
      ...(proxyAgent && { agent: proxyAgent })
    })

    const raw = await res.text()

    if (!res.ok) {
      await accountLogToFile(
        account.platformName,
        account.loginID,
        `Keep alive failed (status ${res.status}): ${raw.slice(0, 500)}`,
        'Program'
      )
      return {
        ErrorCode: res.status === 401 || res.status === 403 || res.status === 404 ? 107 : -1,
        Message: `Keep alive failed: ${formatProblem(raw, res.status)}`
      }
    }

    lastKeepAliveAt.set(account.id, now)
    return { ErrorCode: 0, Message: 'OK' }
  } catch (error) {
    return {
      ErrorCode: -1,
      Message: `Keep alive failed: ${error instanceof Error ? error.message : String(error)}`
    }
  }
}
