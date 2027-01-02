import type { NestExpressApplication } from '@nestjs/platform-express';
import { DATABASE_ENV_KEYS, hasPlatformEnv, loadPlatformEnv, WECHAT_ENV_KEYS } from '@/platform-env';
import { logServerTiming, requestMetricsMiddleware } from '@/request-metrics';

function parsePort(): number {
  const args = process.argv.slice(2);
  const portIndex = args.indexOf('-p');
  if (portIndex !== -1 && args[portIndex + 1]) {
    const port = parseInt(args[portIndex + 1], 10);
    if (!isNaN(port) && port > 0 && port < 65536) {
      return port;
    }
  }

  const envPort = parseInt(process.env.SERVER_PORT || '', 10);
  if (!isNaN(envPort) && envPort > 0 && envPort < 65536) {
    return envPort;
  }

  return 3000;
}

async function bootstrap() {
  logServerTiming('server_start', { elapsedMs: Math.round(performance.now()) });
  const envStartedAt = performance.now();
  void loadPlatformEnv().then(() => logServerTiming('startup_env_checked', {
    durationMs: Math.round(performance.now() - envStartedAt),
    databaseReady: hasPlatformEnv(DATABASE_ENV_KEYS),
    wechatReady: hasPlatformEnv(WECHAT_ENV_KEYS),
  }));

  const dependenciesStartedAt = performance.now();
  const { NestFactory } = await import('@nestjs/core');
  const dbModuleStartedAt = performance.now();
  await import('./storage/database/supabase-client');
  logServerTiming('startup_db_module_loaded', {
    durationMs: Math.round(performance.now() - dbModuleStartedAt),
  });
  const [{ AppModule }, { HttpStatusInterceptor }] = await Promise.all([
    import('./app.module'),
    import('./interceptors/http-status.interceptor'),
  ]);
  logServerTiming('startup_dependencies_loaded', {
    durationMs: Math.round(performance.now() - dependenciesStartedAt),
  });

  const nestStartedAt = performance.now();
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bodyParser: false });
  logServerTiming('startup_nest_created', {
    durationMs: Math.round(performance.now() - nestStartedAt),
  });

  app.use(requestMetricsMiddleware);
  app.enableCors({
    origin: true,
    credentials: true,
  });
  app.setGlobalPrefix('api');
  app.useBodyParser('json', { limit: '6mb' });
  app.useBodyParser('urlencoded', { limit: '6mb', extended: true });

  // 全局拦截器：统一将 POST 请求的 201 状态码改为 200
  app.useGlobalInterceptors(new HttpStatusInterceptor());
  app.enableShutdownHooks();

  const port = parsePort();
  const listenStartedAt = performance.now();
  try {
    await app.listen(port);
    logServerTiming('startup_http_listening', {
      port,
      durationMs: Math.round(performance.now() - listenStartedAt),
      elapsedMs: Math.round(performance.now()),
    });
  } catch (err) {
    if (err.code === 'EADDRINUSE') {
      console.error(`❌ 端口 ${port} 被占用，请设置其他 SERVER_PORT 后重试。`);
      process.exit(1);
    } else {
      throw err;
    }
  }
}
bootstrap();
