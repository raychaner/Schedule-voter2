import { View, Text } from "@tarojs/components"
import { WEEKDAYS, type CalendarCell } from "../../utils/calendar"
import "./index.css"

export function CandidateCalendar({ cells, onToggle, disabled }: { cells: (CalendarCell & { locked?: boolean })[]; onToggle: (key: string) => void; disabled?: boolean }) {
  return <View className="candidate-calendar">
    <View className="weekday-grid">{WEEKDAYS.map(day => <Text className="weekday" key={day}>{day}</Text>)}</View>
    <View className="date-grid">{cells.map(cell => cell.empty ? <View key={cell.key} className="day-empty" /> :
      <View key={cell.key} aria-role="button" className={"day " + (cell.locked ? "locked" : cell.selected ? "chosen" : "")} hoverClass="day-pressed" aria-label={cell.label + (cell.locked ? " 已有候选日期" : cell.selected ? " 已选" : " 未选")} onClick={() => { if (!disabled && !cell.locked) onToggle(cell.key) }}>
        <Text className="day-number">{cell.day}</Text>{(cell.selected || cell.locked) && <Text className="day-check">✓</Text>}
      </View>)}</View>
  </View>
}