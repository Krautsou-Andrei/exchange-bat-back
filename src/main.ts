import * as dotenv from "dotenv";
dotenv.config();

import { ValidationPipe } from "@nestjs/common";
import { ConfigService } from "@nestjs/config";
import { NestFactory, Reflector } from "@nestjs/core";
import { JwtService } from "@nestjs/jwt";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import cors from "cors";
import type { Request } from "express";
import { session, Telegraf } from "telegraf";
import { AppModule } from "./app.module";
import { AuthGuard } from "./auth/guards/auth.guard";
import { RolesGuard } from "./auth/guards/roles.guard";
import { AllExceptionsFilter } from "./shared/filters/allExceptionFilter";
import { UserService } from "./user/user.service";
import { AdminService } from "./admin/admin.service";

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
  app.useGlobalFilters(new AllExceptionsFilter());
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
    .setTitle("title")
    .setDescription("API docs for title")
    .setVersion("1.0")
    .addBearerAuth(
      { type: "http", scheme: "bearer", bearerFormat: "JWT" },
      "access-token",
    )

    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup("docs", app, document);

  await app.listen(port);
}
bootstrap();
