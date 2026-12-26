import { Module } from '@nestjs/common'
import { GuestSessionGuard } from './guest-session.guard'
import { PollsController, ProfileController } from './polls.controller'
import { PollsService } from './polls.service'

@Module({
  controllers: [PollsController, ProfileController],
  providers: [PollsService, GuestSessionGuard],
})
export class PollsModule {}
