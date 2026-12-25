import { WEEKDAYS } from '../../utils/calendar'

Component({
  properties: { cells: { type: Array, value: [] } },
  data: { weekdays: WEEKDAYS },
  methods: {
    toggle(event: WechatMiniprogram.TouchEvent) {
      if (event.currentTarget.dataset.locked) return
      const key = event.currentTarget.dataset.key
      if (typeof key === 'string') this.triggerEvent('toggle', { key })
    },
  },
})
