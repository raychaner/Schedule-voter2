import Taro from '@tarojs/taro'

export async function chooseAvatarUpload(): Promise<string | undefined> {
  try {
    const result = await Taro.chooseMedia({ count: 1, mediaType: ['image'], sourceType: ['album'], sizeType: ['compressed'] })
    return result.tempFiles[0]?.tempFilePath
  } catch (error) {
    if (String((error as { errMsg?: string })?.errMsg ?? '').includes('cancel')) return
    throw new Error('无法选择照片，请重试')
  }
}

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
