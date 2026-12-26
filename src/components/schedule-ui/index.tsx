import { useState, type ComponentProps } from "react"
import { View, Text, Image, Button, Input, Textarea } from "@tarojs/components"
import { navigationMetrics } from "../../services/platform/navigation"
import backIcon from "../../assets/icons/back-muted.svg"
import calendarIcon from "../../assets/icons/calendar-check-teal.svg"

// Keep native controls without the unrelated template UI styling.
export function ScheduleButton({ className, disabled, ...props }: ComponentProps<typeof Button>) {
  const classes = disabled ? [className, "schedule-button-disabled"].filter(Boolean).join(" ") : className
  return <Button size="mini" hoverClass="pressed" {...props} className={classes} disabled={disabled} />
}
export function ScheduleInput(props: ComponentProps<typeof Input>) {
  return <Input {...props} />
}
export function ScheduleTextarea(props: ComponentProps<typeof Textarea>) { return <Textarea {...props} /> }
export function ScheduleHeader({ title, onBack, backLabel = "返回首页" }: { title: string; onBack?: () => void; backLabel?: string }) {
  const [metrics] = useState(navigationMetrics)
  return <View className="header" style={{ paddingTop: metrics.statusBarHeight + "px" }}>
    <View className="header-inner" style={{ height: metrics.navHeight + "px", paddingRight: metrics.navRight + "px" }}>
      {onBack ? <View className="back-button" onClick={onBack} aria-role="button" aria-label={backLabel}><Image className="icon" src={backIcon} mode="aspectFit" /></View>
        : <Image className="icon" src={calendarIcon} mode="aspectFit" />}
      <Text className="header-title">{title}</Text>
    </View>
  </View>
}