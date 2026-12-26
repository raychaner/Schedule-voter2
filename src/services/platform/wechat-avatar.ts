import Taro from '@tarojs/taro'

export async function readAvatarUpload(filePath: string): Promise<string> {
  const compressed = await Taro.compressImage({ src: filePath, quality: 75, compressedWidth: 384 }).catch(() => null)
  const fs = Taro.getFileSystemManager()
  return new Promise<string>((resolve, reject) => fs.readFile({
    filePath: compressed?.tempFilePath || filePath,
    encoding: 'base64',
    success: ({ data }) => typeof data === 'string' && data ? resolve(data) : reject(new Error('无法读取图片')),
    fail: () => reject(new Error('无法读取图片')),
  }))
}
