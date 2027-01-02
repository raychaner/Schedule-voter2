import { CanActivate, ExecutionContext, Injectable, Module, ServiceUnavailableException } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { AppController } from '@/app.controller';
import { DATABASE_ENV_KEYS, hasPlatformEnv, loadPlatformEnv } from '@/platform-env';
import { PollsModule } from '@/polls/polls.module';
import { markBusinessRequest } from '@/request-metrics';

@Injectable()
class DatabaseReadinessGuard implements CanActivate {
  async canActivate(context: ExecutionContext): Promise<boolean> {
    if (context.getHandler() === AppController.prototype.getHealth) return true;

    markBusinessRequest();
    if (hasPlatformEnv(DATABASE_ENV_KEYS)) return true;

    await loadPlatformEnv(DATABASE_ENV_KEYS);
    if (!hasPlatformEnv(DATABASE_ENV_KEYS)) {
      throw new ServiceUnavailableException('统计表服务暂不可用，请稍后重试');
    }
    return true;
  }
}

@Module({
  imports: [PollsModule],
  controllers: [AppController],
  providers: [{ provide: APP_GUARD, useClass: DatabaseReadinessGuard }],
})
export class AppModule {}
