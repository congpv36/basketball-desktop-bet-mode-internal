import { setTimeout } from 'timers/promises'
import { parentPort } from 'worker_threads'

import { Account, Setting } from '@db/model'
import { SettingSchemaType } from '@db/schema/setting'

import { AccountType } from '@shared/common/types'
import { STATUS_ACCOUNT, STATUS_LOGIN } from '@shared/main/constants'

import { accountLogToFile } from '@/worker/lib/accountLogToFile'
import { isAccountActive_AccountOrder2 } from '@/worker/lib/checkAccount'
import { logTime } from '@/worker/lib/logTime'
import { systemLogToFile } from '@/worker/lib/systemLogToFile'
import { PLATFORM } from '@/worker/platform/platform.config'
import { getBalanceSingBet } from '@/worker/platform/SingBet/actions/getBalance'
import {
  getViewOnlyFields_SingBet,
  VIEW_ONLY_MESSAGE_SINGBET
} from '@/worker/platform/SingBet/helper'

const port = parentPort
if (!port) throw new Error('IllegalState')

port.on('message', async (action: string) => {
  if (action == 'Start') {
    try {
      await handleCrawlData()
    } catch (error) {
      await systemLogToFile(
        `Error Handle Crawl Data Account Order2 SingBet: ${JSON.stringify(error)}`,
        'Error'
      )
    }
  }
})

const handleCrawlData = async () => {
  // eslint-disable-next-line no-constant-condition
  while (true) {
    const setting = Setting.findAll()[0] as SettingSchemaType
    if (setting.isBetByOtherAcc == 0) process.exit(0)

    const account = Account.findOne({
      platformName: PLATFORM.SINGBET,
      status: STATUS_ACCOUNT.LOGOUT,
      statusLogin: STATUS_LOGIN.SUCCESS,
      orderID: 2
    }) as AccountType

    if (!account) {
      await setTimeout(2000)
      continue
    }

    await fnCrawlData(account)
    await setTimeout(10000)
  }
}
const fnCrawlData = async (account: AccountType) => {
  const { ErrorCode, Message, credit, cashBalance, outstanding, givenCredit, currency, viewOnly } =
    await getBalanceSingBet(account)

  if (ErrorCode == 0) {
    isAccountActive_AccountOrder2(account.id) &&
      Account.update(
        { id: account.id },
        {
          credit,
          cashBalance,
          outstanding,
          givenCredit,
          currency,
          ...getViewOnlyFields_SingBet(viewOnly),
          textLog: `${logTime()} ${viewOnly ? VIEW_ONLY_MESSAGE_SINGBET : 'Ready to bet'}`
        }
      ) &&
      port.postMessage({
        type: 'DataUpdateAccount',
        idAccount: account.id
      })

    return
  }

  await accountLogToFile(account.platformName, account.loginID, `${Message}`, 'Program')

  isAccountActive_AccountOrder2(account.id) &&
    port.postMessage({
      type: 'LoggedAgain',
      idAccount: account.id
    })
}
