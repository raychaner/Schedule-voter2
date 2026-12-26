import { useEffect, useState } from 'react'
import { Image, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { downloadAvatar } from '../../services/remote/repository'
import './index.css'

type ActiveImage = { users: number; source: Promise<string> }
const images = new Map<string, ActiveImage>()

export function memberAvatarPath(pollId: string, memberId: string, revision?: string): string {
  return revision ? `/api/polls/${encodeURIComponent(pollId)}/members/${encodeURIComponent(memberId)}/avatar?v=${encodeURIComponent(revision)}` : ''
}

export function ProfileAvatar({ path, name, className = '', size = 38, background, fallbackIcon }: {
  path?: string; name: string; className?: string; size?: number; background?: string; fallbackIcon?: string;
}) {
  const [image, setImage] = useState<{ path: string; src: string } | null>(null)
  useEffect(() => {
    if (!path) return
    const entry = images.get(path) ?? { users: 0, source: downloadAvatar(path) }
    images.set(path, entry)
    entry.users++
    let active = true
    entry.source.then(src => { if (active) setImage({ path, src }) }, () => {})
    return () => {
      active = false
      if (--entry.users) return
      images.delete(path)
      entry.source.then(src => { if (src.startsWith('blob:')) URL.revokeObjectURL(src) }, () => {})
    }
  }, [path])
  const src = image?.path === path ? image?.src : undefined

  const side = Taro.pxTransform(size)
  return <View className={`profile-avatar ${className}`} style={{ width: side, height: side, background }}>
    {src ? <Image className="profile-avatar-photo" src={src} mode="aspectFill" onError={() => setImage(current => current?.src === src ? null : current)} />
      : fallbackIcon ? <Image className="profile-avatar-icon" src={fallbackIcon} mode="aspectFit" />
        : <Text>{name.slice(0, 1) || '·'}</Text>}
  </View>
}
