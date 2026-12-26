import { CanActivate, createParamDecorator, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common'
import { Request } from 'express'
import { PollsService } from './polls.service'
import { ProfileIdentity } from './polls.types'

type GuestRequest = Request & { guest: ProfileIdentity }

export const CurrentGuest = createParamDecorator((_data: unknown, context: ExecutionContext) =>
  context.switchToHttp().getRequest<GuestRequest>().guest,
)

@Injectable()
export class GuestSessionGuard implements CanActivate {
  constructor(private readonly service: PollsService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<GuestRequest>()
    const token = /^Bearer ([a-f0-9]{64})$/i.exec(request.headers.authorization ?? '')?.[1]
    const guest = token && await this.service.findGuest(token)
    if (!guest) throw new UnauthorizedException('访客会话无效，请重新打开小程序')
    request.guest = guest
    return true
  }
}
