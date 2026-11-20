import * as dotenv from "dotenv";
dotenv.config();

import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory, Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
// eslint-disable-next-line @typescript-eslint/no-require-imports
import cors = require("cors");
import type { Request, Response } from "express";
import { session, Telegraf } from "telegraf";
import { AppModule } from "./app.module";
import { AuthGuard } from "./auth/guards/auth.guard";
import { RolesGuard } from "./auth/guards/roles.guard";
import { AllExceptionsFilter } from "./shared/filters/allExceptionFilter";
import { UserService } from "./user/user.service";
import { AdminService } from "./admin/admin.service";
import { TelegramErrorLogService } from "./telegram/telegram-error-log.service";

function getAllowedCorsOrigins() {
  const configuredOrigins = [
    ...(process.env.CORS_ALLOWED_ORIGINS || "").split(","),
    process.env.FRONTEND_URL || "",
    process.env.PUBLIC_SITE_URL || "",
    process.env.ADMIN_APP_URL || "",
  ];

  if (process.env.NODE_ENV !== "production") {
    configuredOrigins.push("http://localhost:3000", "http://localhost:5173");
  }

  return new Set(
    configuredOrigins
      .map((origin) => origin.trim().replace(/\/$/, ""))
      .filter((origin) => /^https?:\/\//i.test(origin)),
  );
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.setGlobalPrefix("api");
  app.getHttpAdapter().get("/", (_request: Request, response: Response) => {
    response.status(200).json({ status: "ok" });
  });
  const allowedCorsOrigins = getAllowedCorsOrigins();
  app.use(
    cors((request, callback) => {
      const expressRequest = request as Request;
      const origin = expressRequest.header("Origin");
      const isExternalPaymentApi =
        expressRequest.path.startsWith("/api/partner/payments") ||
        expressRequest.path.startsWith("/api/external-payments");

      // External payment requests are authenticated by API keys, gateway
      // secrets or provider signatures; CORS must not block integrations.
      if (isExternalPaymentApi) {
        callback(null, {
          origin: true,
          methods: "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS",
          allowedHeaders:
            "Content-Type, X-API-Key, X-Timestamp, X-Signature, X-Idempotency-Key, X-Ex88-Gateway-Secret",
        });
        return;
      }

      // Webhooks, reverse proxies and server-to-server requests do not send Origin.
      callback(null, {
        origin: !origin || allowedCorsOrigins.has(origin.replace(/\/$/, "")),
        methods: "GET,HEAD,PUT,PATCH,POST,DELETE,OPTIONS",
      });
    }),
  );
  app.use((req, res, next) => {
    const startedAt = Date.now();

    res.on("finish", () => {
      const duration = Date.now() - startedAt;
      const threshold = Number(process.env.SLOW_HTTP_LOG_MS || 1500);

      if (duration >= threshold) {
        console.warn(
          `[slow-http] ${req.method} ${req.originalUrl || req.url} ${res.statusCode} ${duration}ms`,
        );
      }
    });

    next();
  });
  const errorLog = app.get(TelegramErrorLogService);
  app.useGlobalFilters(new AllExceptionsFilter(errorLog));
  const originalConsoleError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    originalConsoleError(...args);
    void errorLog.reportBackground(args);
  };
  process.on("unhandledRejection", (reason) => {
    void errorLog.reportBackground(reason);
  });
  process.on("uncaughtException", (error) => {
    void errorLog.reportBackground(error);
  });
  app.useGlobalPipes(
    new ValidationPipe({
      transform: true,
      whitelist: true,
      forbidNonWhitelisted: true,
    }),
  );
  app.useGlobalGuards(
    new AuthGuard(
      app.get(Reflector),
      app.get(JwtService),
      app.get(UserService),
      app.get(AdminService),
      app.get(ConfigService),
    ),
    new RolesGuard(app.get(Reflector)),
  );
  const configService = app.get(ConfigService);
  const botToken = configService.get<string>("BOT_TOKEN")!;
  const port = configService.get<number>("PORT") ?? 3000;

  const bot = new Telegraf(botToken);
  bot.use(session());

  const config = new DocumentBuilder()
    .setTitle("EX-88 API")
    .setDescription(
      "Документация API для сайта и внешних интеграторов.\\n\\n" +
        "POST /api/exchange/calculate доступен без JWT и применяет серверные комиссии и округления. Для POST /api/exchange/create нужен JWT пользователя в Authorization: Bearer <token>; передайте значения, полученные из calculate.\\n\\n" +
        "Для /api/partner/payments JWT не нужен: каждый запрос подписывается API key, Unix timestamp и HMAC-SHA256. POST /api/partner/payments/calculate возвращает расчёт курса, POST /api/partner/payments создаёт paymentUrl и qrUrl, GET возвращает единый с QR-ботом status, а POST /api/partner/payments/{externalId}/verification-decision передаёт решение Didit по платежу.",
    )
    .setVersion("1.0")
    .addServer("https://ex-88.pro", "Production")
    .addBearerAuth(
      { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      "access-token",
    )

    .build();
  const document = SwaggerModule.createDocument(app, config);
  for (const path of Object.keys(document.paths)) {
    // Depending on Nest/Swagger versions the global prefix may be included in
    // the OpenAPI path key or applied by the server URL. Normalize both forms.
    const normalizedPath = path.replace(/^\/api(?=\/|$)/, "");
    const isAdminPath =
      normalizedPath === "/admin" ||
      (normalizedPath.startsWith("/admin/") &&
        normalizedPath !== "/admin/public-config");
    const isAdminAuthPath =
      normalizedPath === "/auth/login-admin" ||
      normalizedPath === "/auth/login-admin-telegram" ||
      normalizedPath.startsWith("/auth/admin/");

    if (isAdminPath || isAdminAuthPath) {
      delete document.paths[path];
    }
  }
  SwaggerModule.setup("docs", app, document);

  await app.listen(port);
}
bootstrap();
