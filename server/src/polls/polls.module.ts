import { Module } from '@nestjs/common'
import { PollsController, ProfileController } from './polls.controller'
import { PollsService } from './polls.service'

@Module({
  controllers: [PollsController, ProfileController],
  providers: [PollsService],
})
export class PollsModule {}
