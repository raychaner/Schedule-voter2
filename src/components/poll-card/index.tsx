import { View, Text, Image } from "@tarojs/components"
import type { PollListItem } from "../../types/poll"
import { ProfileAvatar, memberAvatarPath } from "../profile-avatar"
import amber from "../../assets/icons/edit-amber.svg"
import arrow from "../../assets/icons/chevron-teal.svg"
import "./index.css"

export function PollCard({ poll, onOpen }: { poll: PollListItem; onOpen: (id: string) => void }) {
  return <View className={"poll-card card " + (poll.myAnswerSubmitted && poll.allFreeDays > 0 ? "highlight" : "")} hoverClass="pressed" onClick={() => onOpen(poll.id)} aria-role="button" aria-label={"查看" + poll.title}>
    <View className="card-header">
      <View className="card-info"><Text className="card-title">{poll.title}</Text>
        <View className="card-meta"><ProfileAvatar name={poll.creator} size={32} path={poll.creatorAvatar && memberAvatarPath(poll.id, poll.creatorAvatar.memberId, poll.creatorAvatar.revision)} /><Text>{poll.creator}发起 · <Text className="mono">{poll.submittedCount !== poll.memberCount ? poll.submittedCount + "/" + poll.memberCount : poll.submittedCount}</Text> 人已填 · <Text className="mono code">#{poll.code}</Text>{poll.isDemo && " · 演示"}</Text></View>
      </View>
      {!poll.myAnswerSubmitted ? <View className="badge badge-pending"><Image className="badge-icon" src={amber} mode="aspectFit" />待我标注</View>
        : poll.allFreeDays > 0 ? <View className="badge badge-free"><View className="badge-dot" />{poll.allFreeDays}天全员有空</View> : <View className="badge badge-neutral">已标注</View>}
    </View>
    <View className="preview-row">
      {poll.previews.length > 0 && poll.myAnswerSubmitted ? <View className="previews">{poll.previews.map(item => <View key={item.dateKey} className={"preview-pill mono " + item.status}>{item.dateLabel} {item.freeCount}/{item.totalCount}</View>)}</View> : <Text className="candidate">候选 {poll.candidateLabel}</Text>}
      <View className="detail"><Text>{poll.myAnswerSubmitted ? "看详情" : "去标注"}</Text><Image className="small-icon" src={arrow} mode="aspectFit" /></View>
    </View>
  </View>
}
