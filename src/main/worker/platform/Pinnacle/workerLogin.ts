import { MessagePort, parentPort } from 'worker_threads'

import { Account, Setting } from '@db/model'
import { SettingSchemaType } from '@db/schema/setting'
import fetch from 'node-fetch'

import { AccountType } from '@shared/common/types'
import { STATUS_ACCOUNT, STATUS_LOGIN } from '@shared/main/constants'

import { accountLogToFile } from '@/worker/lib/accountLogToFile'
import { exitWithLog } from '@/worker/lib/exitWithLog'
import { updateAccountStatus } from '@/worker/lib/updateAccountStatus'
import { getBalancePinnacle } from '@/worker/platform/Pinnacle/actions/getBalance'
import {
  buildHeadersPinnacle,
  INVALID_CAPTCHA,
  LOGIN_ERROR_MESSAGES,
  RECAPTCHA_ACTION_LOGIN,
  RECAPTCHA_TIMEOUT_MS,
  RECAPTCHA_V2_TIMEOUT_MS,
  SESSION_REUSE_MIN_REMAINING_MS
} from '@/worker/platform/Pinnacle/common/contants'
import {
  PinnacleAppConfig,
  PinnacleProblem,
  PinnacleSession,
  PinnacleSessionResponse,
  PinnacleSite
} from '@/worker/platform/Pinnacle/common/types'
import {
  buildApiUrl,
  buildBrowserProxy,
  buildPinnacleSite,
  buildProxyAgent,
  formatProblem,
  generateDeviceUuid,
  parseSession
} from '@/worker/platform/Pinnacle/helper'

const port = parentPort
if (!port) throw new Error('IllegalState')

port.on('message', async (message: { account?: AccountType }) => {
  if (!message?.account) return

  const { account } = message

  try {
    await loginToPinnacle(port, account)
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error)
    console.error('Error login To Pinnacle:', errorMessage)
    await exitWithLog(port, account, `Login error: ${errorMessage}`)
  }
})

type SiteBrowserResult = { siteUrl: string; config: PinnacleAppConfig; token: string }

type ProxyAgent = ReturnType<typeof buildProxyAgent>['proxyAgent']

function openSiteInBrowser(
  port: MessagePort,
  account: AccountType,
  pageUrl: string,
  recaptchaVersion: 'v3' | 'v2'
): Promise<SiteBrowserResult> {
  const timeoutMs = recaptchaVersion === 'v2' ? RECAPTCHA_V2_TIMEOUT_MS : RECAPTCHA_TIMEOUT_MS

  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      port.off('message', handleMessage)
      reject(new Error(`Timeout while solving reCAPTCHA ${recaptchaVersion}`))
    }, timeoutMs + 10_000)

    const handleMessage = (message: {
      type?: string
      result?: SiteBrowserResult
      error?: string
    }) => {
      if (message?.type !== 'SubmitSiteBrowser') return
      clearTimeout(timer)
      port.off('message', handleMessage)
      if (message.result?.siteUrl && message.result.config) resolve(message.result)
      else reject(new Error(`Open Pinnacle site failed: ${message.error ?? 'empty result'}`))
    }

    port.on('message', handleMessage)
    port.postMessage({
      type: 'RequireSiteBrowser',
      data: {
        accountId: account.id,
        pageUrl,
        configPath: '/config/app.json',
        recaptchaVersion,
        recaptchaAction: RECAPTCHA_ACTION_LOGIN,
        partition: `persist:pinnacle-${account.id}`,
        proxy: buildBrowserProxy(account),
        title: `Pinnacle login - ${account.loginID}`,
        timeoutMs
      }
    })
  })
}

async function registerDevice(
  account: AccountType,
  site: PinnacleSite,
  deviceUuid: string,
  proxyAgent: ProxyAgent
) {
  const body = {
    clientVersion: site.clientVersion,
    country: '',
    language: 'en-US',
    osName: 'Windows',
    osVersion: 'N/A',
    tzOffset: -new Date().getTimezoneOffset() * 60,
    uuid: deviceUuid,
    browserName: 'Chrome',
    browserVersion: '130.0.0.0'
  }

  const res = await fetch(buildApiUrl({ apiRoot: site.guestRoot }, 'devices'), {
    method: 'POST',
    headers: buildHeadersPinnacle({ ...site, deviceUuid }, account),
    body: JSON.stringify(body),
    ...(proxyAgent && { agent: proxyAgent })
  })

  await accountLogToFile(
    account.platformName,
    account.loginID,
    `[Device] Response (status ${res.status}): ${(await res.text()).slice(0, 500)}`,
    'Program'
  )
}

async function requestSession(
  account: AccountType,
  site: PinnacleSite,
  deviceUuid: string,
  trustCode: string,
  captchaToken: string,
  proxyAgent: ProxyAgent
) {
  const payload = {
    username: account.loginID,
    password: account.password,
    captchaToken,
    trustCode,
    geolocation: '',
    queryFields: ''
  }

  const res = await fetch(buildApiUrl({ apiRoot: site.guestRoot }, 'sessions'), {
    method: 'POST',
    headers: buildHeadersPinnacle({ ...site, deviceUuid }, account),
    body: JSON.stringify(payload),
    ...(proxyAgent && { agent: proxyAgent })
  })

  const raw = await res.text()

  await accountLogToFile(
    account.platformName,
    account.loginID,
    `[Login] Request: ${JSON.stringify({ ...payload, password: '***', captchaToken: captchaToken ? `${captchaToken.slice(0, 12)}...` : '' })}`,
    'Program'
  )
  await accountLogToFile(
    account.platformName,
    account.loginID,
    `[Login] Response (status ${res.status}): ${raw.replace(/"token"\s*:\s*"[^"]*"/, '"token":"***"')}`,
    'Program'
  )

  let problem: PinnacleProblem = {}
  if (!res.ok) {
    try {
      problem = JSON.parse(raw)
    } catch {
      problem = {}
    }
  }

  return { ok: res.ok, status: res.status, raw, problem }
}

type BalanceResult = Awaited<ReturnType<typeof getBalancePinnacle>>

async function tryReuseSession(account: AccountType): Promise<BalanceResult | null> {
  const storedAccount = (Account.findOne({ id: account.id }) as AccountType | null) ?? account
  const previousSession = parseSession(storedAccount.token)
  if (!previousSession?.sessionToken) return null

  const expiresAt = Date.parse(previousSession.expiresAt)
  if (!Number.isFinite(expiresAt) || expiresAt - Date.now() < SESSION_REUSE_MIN_REMAINING_MS) {
    await accountLogToFile(
      account.platformName,
      account.loginID,
      `[Login] Saved session expired or expiring soon (expiresAt ${previousSession.expiresAt || 'unknown'}), full login required.`,
      'Program'
    )
    return null
  }

  const balance = await getBalancePinnacle(storedAccount)
  await accountLogToFile(
    account.platformName,
    account.loginID,
    balance.ErrorCode === 0
      ? `[Login] Reusing saved session (expiresAt ${previousSession.expiresAt}), captcha skipped.`
      : `[Login] Saved session is no longer valid (${balance.Message}), full login required.`,
    'Program'
  )
  return balance.ErrorCode === 0 ? balance : null
}

async function completeLogin(port: MessagePort, account: AccountType, balance: BalanceResult) {
  const { cashBalance, outstanding, givenCredit, credit, currency } = balance

  const setting = Setting.findAll()[0] as SettingSchemaType
  port.postMessage({
    type: 'DataUpdateAccount',
    data: Account.update(
      { id: account.id },
      {
        checkBoxBet: 1,
        checkBoxRefresh: 1,
        checkBoxAutoLogin: 1,
        autoLoginAttempts: 0,
        typeCrawl: setting.gameType,
        cashBalance,
        outstanding,
        givenCredit,
        credit,
        currency,
        status: STATUS_ACCOUNT.LOGOUT,
        statusLogin: STATUS_LOGIN.SUCCESS,
        textLog: `Login ${account.loginID} successfully!`
      }
    )
  })

  await accountLogToFile(
    account.platformName,
    account.loginID,
    `Login Status: Login ${account.loginID} successfully!`,
    'Program'
  )

  process.exit(0)
}

async function loginToPinnacle(port: MessagePort, account: AccountType) {
  if (!Account.findOne({ id: account.id })) {
    throw new Error('Account not found')
  }

  await updateAccountStatus(port, account, 'Checking Login Info...')

  const { status, proxyAgent } = buildProxyAgent(account)
  if (!status) {
    throw new Error('Invalid proxy address format – unable to determine valid URI.')
  }

  await updateAccountStatus(port, account, 'Checking saved session...')
  const reusedBalance = await tryReuseSession(account)
  if (reusedBalance) {
    await completeLogin(port, account, reusedBalance)
    return
  }

  await updateAccountStatus(port, account, 'Opening Pinnacle site & solving reCAPTCHA...')
  const browserResult = await openSiteInBrowser(port, account, account.loginURL, 'v3')
  const site = buildPinnacleSite(browserResult.siteUrl, browserResult.config)
  await accountLogToFile(
    account.platformName,
    account.loginID,
    `[Site] ${site.siteUrl} | API ${site.apiRoot} | Guest ${site.guestRoot} | reCAPTCHA ${site.recaptchaLoginEnabled}`,
    'Program'
  )

  const previousSession = parseSession(account.token)
  const deviceUuid = previousSession?.deviceUuid ?? generateDeviceUuid()
  const trustCode = previousSession?.trustCode ?? ''

  await registerDevice(account, site, deviceUuid, proxyAgent)

  await updateAccountStatus(port, account, 'Sending login request...')

  const v3Token =
    site.recaptchaLoginEnabled && browserResult.token ? `v3:${browserResult.token}` : ''
  let result = await requestSession(account, site, deviceUuid, trustCode, v3Token, proxyAgent)

  if (!result.ok && result.problem.title === INVALID_CAPTCHA && site.recaptchaV2SiteKey) {
    await updateAccountStatus(
      port,
      account,
      'Pinnacle requires captcha verification. Please solve the captcha in the popup window...'
    )
    const v2Result = await openSiteInBrowser(port, account, `${site.siteUrl}/en/`, 'v2')
    if (!v2Result.token) throw new Error('reCAPTCHA v2 token is empty')

    await updateAccountStatus(port, account, 'Sending login request (captcha v2)...')
    result = await requestSession(
      account,
      site,
      deviceUuid,
      trustCode,
      `v2:${v2Result.token}`,
      proxyAgent
    )
  }

  if (!result.ok) {
    const knownMessage = result.problem.title
      ? LOGIN_ERROR_MESSAGES[result.problem.title]
      : undefined
    throw new Error(knownMessage ?? formatProblem(result.raw, result.status))
  }

  const data = JSON.parse(result.raw) as PinnacleSessionResponse
  if (!data.token) {
    throw new Error(`Login failed: ${result.raw.slice(0, 200)}`)
  }

  const session: PinnacleSession = {
    ...site,
    deviceUuid,
    sessionToken: data.token,
    trustCode: data.trustCode ?? trustCode,
    expiresAt: data.expiresAt ?? ''
  }

  const accountUpdated = Account.update(
    { id: account.id },
    { token: JSON.stringify(session), cookie: '', vHucode: '' }
  ) as AccountType

  await updateAccountStatus(port, account, 'Login successful. Fetching account balance...')

  const balance = await getBalancePinnacle(accountUpdated)

  if (balance.ErrorCode !== 0) {
    throw new Error(`Failed to get balance for account: ${balance.Message}`)
  }

  await completeLogin(port, account, balance)
}
