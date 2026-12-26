import { Body, Controller, Get, Header, Param, Post, UseGuards } from '@nestjs/common'
import { CurrentGuest, GuestSessionGuard } from './guest-session.guard'
import { PollsService } from './polls.service'
import { CreatePollInput, EditPollInput, ProfileIdentity } from './polls.types'

@Controller('profile')
export class ProfileController {
  constructor(private readonly service: PollsService) {}

  @Post('guest')
  @Header('Cache-Control', 'no-store')
  async createGuest() {
    return { status: 'success', data: await this.service.createGuest() }
  }

  @Get()
  @UseGuards(GuestSessionGuard)
  getProfile(@CurrentGuest() guest: ProfileIdentity) {
    return { status: 'success', data: guest }
  }

  @Post('rename')
  @UseGuards(GuestSessionGuard)
  async rename(@CurrentGuest() guest: ProfileIdentity, @Body() body: { nickname?: string }) {
    return { status: 'success', data: await this.service.renameProfile(guest.id, body?.nickname) }
  }
}

@Controller('polls')
@UseGuards(GuestSessionGuard)
export class PollsController {
  constructor(private readonly service: PollsService) {}

  @Get()
  async list(@CurrentGuest() guest: ProfileIdentity) {
    return { status: 'success', data: await this.service.list(guest) }
  }

  @Post()
  async create(@CurrentGuest() guest: ProfileIdentity, @Body() body: CreatePollInput) {
    return { status: 'success', data: await this.service.create(body, guest) }
  }

  @Get('by-code/:code')
  async findByCode(@Param('code') code: string, @CurrentGuest() guest: ProfileIdentity) {
    return { status: 'success', data: await this.service.findByCode(code, guest) }
  }

  @Post('join')
  async join(@CurrentGuest() guest: ProfileIdentity, @Body() body: { code?: string }) {
    const code = typeof body?.code === 'string' ? body.code : ''
    return { status: 'success', data: await this.service.join(code, guest) }
  }

  @Get(':id/summary')
  async findById(@Param('id') id: string, @CurrentGuest() guest: ProfileIdentity) {
    return { status: 'success', data: await this.service.findById(id, guest) }
  }

  @Get(':id')
  async getDetail(@Param('id') id: string, @CurrentGuest() guest: ProfileIdentity) {
    return { status: 'success', data: await this.service.getDetail(id, guest) }
  }

  @Post(':id/answers')
  async saveAnswers(
    @Param('id') id: string,
    @CurrentGuest() guest: ProfileIdentity,
    @Body() body: { answers?: Record<string, unknown>; notes?: Record<string, unknown>; expectedVersion?: string },
  ) {
    const data = await this.service.saveAnswers(id, body?.answers, body?.notes, body?.expectedVersion, guest)
    return { status: 'success', data }
  }

  @Post(':id/edit')
  async edit(
    @Param('id') id: string,
    @CurrentGuest() guest: ProfileIdentity,
    @Body() body: EditPollInput & { expectedVersion?: string },
  ) {
    const data = await this.service.edit(id, body, body?.expectedVersion, guest)
    return { status: 'success', data }
  }
}
