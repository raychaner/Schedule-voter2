import { useEffect, useState } from 'react'
import { Image, Text, View } from '@tarojs/components'
import Taro from '@tarojs/taro'
import { forgetAvatar, getCachedAvatar, watchAvatar } from '../../services/remote/repository'
import './index.css'

export function memberAvatarPath(pollId: string, memberId: string, revision?: string): string {
  return revision ? `/api/polls/${encodeURIComponent(pollId)}/members/${encodeURIComponent(memberId)}/avatar?v=${encodeURIComponent(revision)}` : ''
}

export function ProfileAvatar({ path, name, className = '', size = 38, background, fallbackIcon }: {
  path?: string; name: string; className?: string; size?: number; background?: string; fallbackIcon?: string;
}) {
  const [image, setImage] = useState<{ path: string; src: string } | null>(null)
  useEffect(() => {
    if (!path) return
    return watchAvatar(path, src => setImage(src ? { path, src } : null))
  }, [path])
  const src = path && image?.path === path && image.src === getCachedAvatar(path) ? image.src : undefined

  const side = Taro.pxTransform(size)
  return <View className={`profile-avatar ${className}`} style={{ width: side, height: side, background }}>
    {src && path ? <Image className="profile-avatar-photo" src={src} mode="aspectFill" onError={() => forgetAvatar(path, src)} />
      : fallbackIcon ? <Image className="profile-avatar-icon" src={fallbackIcon} mode="aspectFit" />
        : <Text>{name.slice(0, 1) || '·'}</Text>}
  </View>
}
