export const STORAGE_KEY = 'schedule-voter2.local.v1'

export interface LocalStorage {
  read(): unknown
  write(value: unknown): void
}

// A single versioned snapshot prevents separate identity/poll writes from
// getting out of sync. Only a missing key initializes the fixtures.
export const deviceStorage: LocalStorage = {
  read() {
    if (!wx.getStorageInfoSync().keys.includes(STORAGE_KEY)) return undefined
    return wx.getStorageSync(STORAGE_KEY)
  },
  write(value) { wx.setStorageSync(STORAGE_KEY, value) },
}
