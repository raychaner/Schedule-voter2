import Taro from '@tarojs/taro'

const avatarKey = (profileId: string) => `schedule-voter2.wechat-avatar.v1.${profileId}`

export function readWechatAvatar(profileId: string): string {
  try {
    const path = Taro.getStorageSync(avatarKey(profileId))
    if (typeof path !== 'string' || !path) return ''
    Taro.getFileSystemManager().accessSync(path)
    return path
  } catch {
    return ''
  }
}

export async function saveWechatAvatar(profileId: string, tempFilePath: string): Promise<string> {
  const fs = Taro.getFileSystemManager()
  const previous = readWechatAvatar(profileId)
  const path = await new Promise<string>((resolve, reject) => fs.saveFile({
    tempFilePath,
    success: result => resolve(result.savedFilePath),
    fail: reject,
  }))
  try {
    Taro.setStorageSync(avatarKey(profileId), path)
  } catch (error) {
    fs.unlink({ filePath: path })
    throw error
  }
  if (previous && previous !== path) fs.unlink({ filePath: previous })
  return path
}

export async function clearWechatAvatar(profileId: string): Promise<void> {
  const path = readWechatAvatar(profileId)
  if (path) {
    await new Promise<void>((resolve, reject) => Taro.getFileSystemManager().unlink({
      filePath: path,
      success: () => resolve(),
      fail: reject,
    }))
  }
  Taro.removeStorageSync(avatarKey(profileId))
}
