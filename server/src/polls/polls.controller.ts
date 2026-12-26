import { BadRequestException, Body, Controller, Get, Headers, Param, Post } from '@nestjs/common'
import { PollsService } from './polls.service'
import { CreatePollInput, EditPollInput } from './polls.types'

function resolveProfileId(raw?: string): string {
  const id = typeof raw === 'string' ? raw.trim() : ''
  if (!/^[A-Za-z0-9_-]{6,64}$/.test(id)) throw new BadRequestException('缺少有效的身份标识')
  return id
}

@Controller('profile')
export class ProfileController {
  constructor(private readonly service: PollsService) {}

  @Get()
  async getProfile(@Headers('x-guest-id') guestId?: string) {
    return { status: 'success', data: await this.service.getProfile(resolveProfileId(guestId)) }
  }

  @Post('rename')
  async rename(@Headers('x-guest-id') guestId: string | undefined, @Body() body: { nickname?: string }) {
    return { status: 'success', data: await this.service.renameProfile(resolveProfileId(guestId), body?.nickname) }
  }
}

@Controller('polls')
export class PollsController {
  constructor(private readonly service: PollsService) {}

  @Get()
  async list(@Headers('x-guest-id') guestId?: string) {
    return { status: 'success', data: await this.service.list(resolveProfileId(guestId)) }
  }

  @Post()
  async create(@Headers('x-guest-id') guestId: string | undefined, @Body() body: CreatePollInput) {
    return { status: 'success', data: await this.service.create(body, resolveProfileId(guestId)) }
  }

  @Get('by-code/:code')
  async findByCode(@Param('code') code: string, @Headers('x-guest-id') guestId?: string) {
    return { status: 'success', data: await this.service.findByCode(code, resolveProfileId(guestId)) }
  }

  @Post('join')
  async join(@Headers('x-guest-id') guestId: string | undefined, @Body() body: { code?: string }) {
    return { status: 'success', data: await this.service.join(String(body?.code ?? ''), resolveProfileId(guestId)) }
  }

  @Get(':id/summary')
  async findById(@Param('id') id: string, @Headers('x-guest-id') guestId?: string) {
    return { status: 'success', data: await this.service.findById(id, resolveProfileId(guestId)) }
  }

  @Get(':id')
  async getDetail(@Param('id') id: string, @Headers('x-guest-id') guestId?: string) {
    return { status: 'success', data: await this.service.getDetail(id, resolveProfileId(guestId)) }
  }

  @Post(':id/answers')
  async saveAnswers(
    @Param('id') id: string,
    @Headers('x-guest-id') guestId: string | undefined,
    @Body() body: { answers?: Record<string, any>; notes?: Record<string, string>; expectedVersion?: string },
  ) {
    const data = await this.service.saveAnswers(id, body?.answers, body?.notes, body?.expectedVersion, resolveProfileId(guestId))
    return { status: 'success', data }
  }

  @Post(':id/edit')
  async edit(
    @Param('id') id: string,
    @Headers('x-guest-id') guestId: string | undefined,
    @Body() body: EditPollInput & { expectedVersion?: string },
  ) {
    const data = await this.service.edit(id, body, body?.expectedVersion, resolveProfileId(guestId))
    return { status: 'success', data }
  }
}
