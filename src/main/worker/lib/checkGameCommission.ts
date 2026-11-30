import { SettingSchemaType } from '@db/schema/setting'

export function calculateGameCommission(homeOver: number, awayUnder: number): number | null {
  const odd1 = Number(homeOver)
  const odd2 = Number(awayUnder)
  if (!Number.isFinite(odd1) || !Number.isFinite(odd2) || odd1 === 0 || odd2 === 0) return null

  let profit = odd1 + odd2
  if (odd1 > 0 && odd2 > 0) profit -= 2
  if (odd1 < 0 && odd2 < 0) profit += 2

  return Math.round(profit * 1000) / 1000
}

const toThreshold = (value: string | number | null | undefined) => {
  const threshold = parseFloat(String(value))
  return Number.isFinite(threshold) ? threshold : null
}

export function isSkipByGameCommission(
  homeOver: number,
  awayUnder: number,
  setting: SettingSchemaType | undefined
): boolean {
  if (!setting?.gameCommissionMoreThan && !setting?.gameCommissionLessThan) return false

  const profit = calculateGameCommission(homeOver, awayUnder)
  if (profit === null) return false

  if (setting.gameCommissionMoreThan) {
    const moreThan = toThreshold(setting.gameCommissionMoreThanValue)
    if (moreThan !== null) {
      if (moreThan >= 0 ? profit > moreThan || profit < -moreThan : profit > moreThan) return true
    }
  }

  if (setting.gameCommissionLessThan) {
    const lessThan = toThreshold(setting.gameCommissionLessThanValue)
    if (lessThan !== null) {
      if (lessThan >= 0 ? profit > -lessThan && profit < lessThan : profit < lessThan) return true
    }
  }

  return false
}
