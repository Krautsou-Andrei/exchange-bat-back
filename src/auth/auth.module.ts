import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";
import { JwtModule } from "@nestjs/jwt";

import { PrismaService } from "src/prisma/prisma.service";
import { AuthController } from "./auth.controller";
import { AuthService } from "./auth.service";
import { AuthGuard } from "./guards/auth.guard";
import { UploadService } from "src/upload/upload.service";
import { AdminService } from "src/admin/admin.service";
import { CryptoService } from "src/crypto/crypto.service";
import { ExchangeModule } from "src/exchange/exchange.module";
import { ReferralModule } from "src/referral/referral.module";
import { RatesModule } from "src/rates/rates.module";

@Module({
  imports: [
    ExchangeModule,
    ReferralModule,
    RatesModule,
    JwtModule.register({
      global: true,
      secret: process.env.JWT_SECRET,
      signOptions: { expiresIn: "1d" },
    }),
  ],
  providers: [
    AuthService,
    PrismaService,
    UploadService,
    AdminService,
    CryptoService,
    {
      provide: APP_GUARD,
      useClass: AuthGuard,
    },
  ],
  controllers: [AuthController],
  exports: [AuthService],
})
export class AuthModule {}
