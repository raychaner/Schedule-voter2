import { BadRequestException } from '@nestjs/common'

const MAX_INPUT_BYTES = 4 * 1024 * 1024

export async function prepareAvatar(image: unknown): Promise<string> {
  if (typeof image !== 'string' || !image || image.length > 4 * Math.ceil(MAX_INPUT_BYTES / 3)
    || image.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
    throw new BadRequestException('请选择 4 MB 以内的 JPG、PNG 或 WebP 图片')
  }
  const bytes = Buffer.from(image, 'base64')
  if (bytes.length > MAX_INPUT_BYTES) throw new BadRequestException('请选择 4 MB 以内的图片')

  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  const isPng = bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))
  const isWebp = bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
  if (!isJpeg && !isPng && !isWebp) throw new BadRequestException('仅支持 JPG、PNG 或 WebP 图片')

  const sharp: typeof import('sharp') = require('sharp')
  try {
    const thumbnail = await sharp(bytes, { limitInputPixels: 25_000_000, autoOrient: true })
      .resize(96, 96, { fit: 'cover' })
      .flatten({ background: '#ffffff' })
      .jpeg({ quality: 75 })
      .toBuffer()
    const data = thumbnail.toString('base64')
    if (data.length > 16384) throw new Error('Thumbnail exceeds storage limit')
    return data
  } catch {
    throw new BadRequestException('无法处理此图片，请选择另一张')
  }
}
