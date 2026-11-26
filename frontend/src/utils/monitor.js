// 管理員監控頁（API 監控、AI 用量）共用的小工具

const pad = (n) => String(n).padStart(2, '0')

/** Date → <input type="datetime-local"> 的值（本地時間 YYYY-MM-DDTHH:mm），後端也吃這個格式 */
export function toInputValue(date) {
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}`
  )
}

/** 最近 hours 小時的區間 */
export function lastHours(hours) {
  const to = new Date()
  const from = new Date(to.getTime() - hours * 3600 * 1000)
  return { from: toInputValue(from), to: toInputValue(to) }
}

export const ROLE_LABELS = {
  admin: '管理員',
  teacher: '老師',
  ta: '助教',
  student: '學生',
}

export const roleLabel = (role) => ROLE_LABELS[role] || role || '—'

export const fmt = (n) => Number(n || 0).toLocaleString('zh-TW')

export function fmtBytes(n) {
  if (n == null) return '—'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let i = 0
  let v = Number(n)
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024
    i += 1
  }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`
}

export function fmtUsd(n) {
  if (n == null) return '—'
  if (n > 0 && n < 0.01) return '< $0.01'
  return `$${n.toFixed(2)}`
}

/** ip:1.2.3.4 → 1.2.3.4（IP 對象），其他是帳號 */
export const actorLabel = (actor) => (actor?.startsWith('ip:') ? actor.slice(3) : actor)

export function statusClass(status) {
  if (status >= 500) return 'text-red-700 bg-red-50'
  if (status >= 400) return 'text-amber-800 bg-amber-50'
  return 'text-gray-700 bg-gray-100'
}
