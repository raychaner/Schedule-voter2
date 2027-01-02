import { Text, View } from '@tarojs/components'

export function ReleaseConfigError() {
  return (
    <View className="schedule-page">
      <View className="empty-state"><Text>版本配置错误，暂无法使用。请联系开发者更新小程序。</Text></View>
    </View>
  )
}
