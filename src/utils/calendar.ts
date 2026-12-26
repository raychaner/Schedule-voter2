export interface YearMonth { year: number; month: number }
export interface CalendarCell { key: string; label: string; day: number; empty: boolean; selected: boolean; weekend: boolean }
export type MonthShortcut = 'weekends' | 'workdays' | 'all' | 'clear'
export const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六']

export function currentMonth(now = new Date()): YearMonth {
  return { year: now.getFullYear(), month: now.getMonth() + 1 }
}

export function shiftMonth(year: number, month: number, delta: number): YearMonth {
  const index = Math.min(9999 * 12 - 1, Math.max(0, (year - 1) * 12 + month - 1 + delta))
  return { year: Math.floor(index / 12) + 1, month: index % 12 + 1 }
}

export function dateKey(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`
}

function daysInMonth(year: number, month: number): number {
  if (month === 2) return year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

function weekday(year: number, month: number, day: number): number {
  // Civil weekday arithmetic independent of timezone/DST; device-local time
  // is used only for choosing the initial year/month.
  const date = new Date(0)
  date.setUTCFullYear(year, month - 1, day)
  return date.getUTCDay()
}

export function isDateKey(key: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) return false
  const [year, month, day] = key.split('-').map(Number)
  return year >= 1 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

export function spansYears(dates: string[]): boolean {
  const firstYear = dates[0]?.slice(0, 4)
  return dates.some(key => key.slice(0, 4) !== firstYear)
}

export function formatDateChip(key: string, includeYear = false): string {
  const [year, month, day] = key.split('-').map(Number)
  return `${includeYear ? `${year}年` : ''}${month}月${day}日 周${WEEKDAYS[weekday(year, month, day)]}`
}

export function monthDays(year: number, month: number): { key: string; day: number; weekend: boolean }[] {
  return Array.from({ length: daysInMonth(year, month) }, (_, index) => {
    const day = index + 1
    const dow = weekday(year, month, day)
    return { key: dateKey(year, month, day), day, weekend: dow === 0 || dow === 6 }
  })
}

export function buildCalendar(year: number, month: number, selectedDates: string[]): CalendarCell[] {
  const selected = new Set(selectedDates)
  const blanks = Array.from({ length: weekday(year, month, 1) }, (_, index) => ({ key: `blank-${index}`, label: '', day: 0, empty: true, selected: false, weekend: false }))
  return [...blanks, ...monthDays(year, month).map(day => ({ ...day, label: formatDateChip(day.key, true), empty: false, selected: selected.has(day.key) }))]
}

export function shortcutState(year: number, month: number, selectedDates: string[]) {
  const days = monthDays(year, month)
  const selected = new Set(selectedDates)
  return {
    weekends: days.filter(day => day.weekend).every(day => selected.has(day.key)),
    workdays: days.filter(day => !day.weekend).every(day => selected.has(day.key)),
    all: days.every(day => selected.has(day.key)),
  }
}

export function toggleDate(selectedDates: string[], key: string): string[] {
  if (!isDateKey(key)) return [...selectedDates]
  const selected = new Set(selectedDates)
  if (selected.has(key)) selected.delete(key)
  else selected.add(key)
  return [...selected].sort()
}

export function applyMonthShortcut(year: number, month: number, selectedDates: string[], shortcut: MonthShortcut): string[] {
  const selected = new Set(selectedDates)
  const days = monthDays(year, month).filter(day => shortcut === 'weekends' ? day.weekend : shortcut === 'workdays' ? !day.weekend : true)
  const remove = shortcut === 'clear' || days.every(day => selected.has(day.key))
  for (const { key } of days) {
    if (remove) selected.delete(key)
    else selected.add(key)
  }
  return [...selected].sort()
}

export function selectedDateChips(selectedDates: string[], activeYear: number) {
  const dates = [...selectedDates].sort()
  const showYear = dates.some(key => Number(key.slice(0, 4)) !== activeYear)
  return dates.map(key => ({ key, label: formatDateChip(key, showYear) }))
}

export function candidateRange(selectedDates: string[]): string {
  const sorted = [...selectedDates].sort()
  if (!sorted.length) return ''
  const first = sorted[0], last = sorted[sorted.length - 1]
  const crossYear = first.slice(0, 4) !== last.slice(0, 4)
  const label = (key: string) => {
    const [year, month, day] = key.split('-').map(Number)
    return `${crossYear ? `${year}年` : ''}${month}月${day}日`
  }
  return first === last ? label(first) : `${label(first)} – ${label(last)}`
}
