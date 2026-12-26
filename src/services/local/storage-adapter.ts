export const STORAGE_KEY = 'schedule-voter2.local.v1'

export class LocalWriteUnavailableError extends Error {}

export interface LocalStorage {
  read(): unknown
  write(value: unknown): void
  withWriteLock?<T>(operation: () => T): Promise<T>
}

export interface StorageApi {
  getStorageInfoSync(): { keys: string[] }
  getStorageSync(key: string): unknown
  setStorageSync(key: string, value: unknown): void
}

/** Keep the native v1 key and snapshot format, with a testable platform boundary.
 * Only a missing key may initialize demo data; errors and corrupt values
 * propagate to the repository rather than being treated as missing.
 */
export function createDeviceStorage(api: StorageApi, withWriteLock?: LocalStorage['withWriteLock']): LocalStorage {
  return {
    withWriteLock,
    read() {
      if (!api.getStorageInfoSync().keys.includes(STORAGE_KEY)) return undefined
      return api.getStorageSync(STORAGE_KEY)
    },
    write(value) { api.setStorageSync(STORAGE_KEY, value) },
  }
}
