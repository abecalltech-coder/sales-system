import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import compression from 'compression';
import { AppModule } from './app.module';
import { HttpExceptionFilter } from './common/filters/http-exception.filter';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  // チャットの写真・アカウント写真(縮小済み data URL)を受け取れるよう上限を広げる
  app.useBodyParser('json', { limit: '15mb' });

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          // 明細読み取り(ブラウザ内OCR)で WebAssembly を動かすため 'wasm-unsafe-eval' を許可する(外部スクリプトは引き続き不可)
          scriptSrc: ["'self'", "'wasm-unsafe-eval'"],
          // HP制作情報の事例サイトを画面の中に表示(埋め込み)するため、見本サイトだけ許可する(www.google.com はモックアップのGoogleマップ用)(事例を足したら web の lib/hpExamples.ts と合わせる)
          frameSrc: ["'self'", 'https://*.pages.dev', 'https://barklass.com', 'https://noah-official.jp', 'https://www.google.com'],
        },
      },
    }),
  );
  // 一覧は全件を返すため(要望: 1画面で全件表示)、JSONをgzip圧縮して転送量を大きく減らす
  app.use(compression());
  app.use(cookieParser());
  app.enableCors({
    origin: process.env.FRONTEND_URL ?? 'http://localhost:5173',
    credentials: true,
  });

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(new HttpExceptionFilter());

  const config = new DocumentBuilder()
    .setTitle('CH system API')
    .setDescription('トス/アポ/訪問/エントリー管理API')
    .setVersion('0.1')
    .addCookieAuth('access_token')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  app.setGlobalPrefix('api', { exclude: ['health'] });

  const port = process.env.PORT ? Number(process.env.PORT) : 4000;
  await app.listen(port, '0.0.0.0');
  // eslint-disable-next-line no-console
  console.log(`API listening on :${port}`);
}
bootstrap();
