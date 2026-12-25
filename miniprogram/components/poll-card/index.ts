import type { PollListItem } from '../../types/poll'

Component({
  properties: {
    poll: { type: Object },
  },
  methods: {
    open() {
      const poll = this.data.poll as PollListItem | null
      if (poll) this.triggerEvent('open', { id: poll.id })
    },
  },
})
