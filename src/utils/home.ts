import type { PollListItem } from '../types/poll'

export function profileCounts(items: PollListItem[]) {
  return { created: items.filter(item => item.createdByMe).length, joined: items.filter(item => !item.createdByMe).length }
}
