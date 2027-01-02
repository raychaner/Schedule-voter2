import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import type { Request } from 'express'
import { PollsService } from './polls.service'
import { ProfileIdentity } from './polls.types'
import { recordAuthMs } from '../request-metrics'

type GuestRequest = Request & { guest: ProfileIdentity; guestToken: string }

export const CurrentGuest = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<GuestRequest>().guest,
)

export const CurrentSessionToken = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<GuestRequest>().guestToken,
)

@Injectable()
export class GuestSessionGuard implements CanActivate {
  constructor(private readonly service: PollsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GuestRequest>()
    const token = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.authorization ?? '')?.[1]
    if (!token) throw new UnauthorizedException('会话无效，请重新打开小程序')
    const started = performance.now()
    const guest = await this.service.findGuest(token).finally(() => recordAuthMs(performance.now() - started))
    if (!guest) throw new UnauthorizedException('会话无效，请重新打开小程序')
    request.guest = guest
    request.guestToken = token
    return true
  }
}
