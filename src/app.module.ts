import { Module } from "@nestjs/common";
import { ConfigModule } from "@nestjs/config";
import { AppController } from "./app.controller";
import { AppService } from "./app.service";
import { AuthModule } from "./auth/auth.module";
import { JwtGlobalModule } from "./jwt/jwt.module";
import { NotificationModule } from "./notification/notification.module";
import { PrismaModule } from "./prisma/prisma.module";
import { PrismaService } from "./prisma/prisma.service";
import { TelegramModule } from "./telegram/telegram.module";
import { UserModule } from "./user/user.module";
import { AdminModule } from "./admin/admin.module";
import { UploadModule } from "./upload/upload.module";
import { ReferralModule } from "./referral/referral.module";
import { RatesModule } from "./rates/rates.module";
import { OfficesModule } from "./offices/offices.module";
import { ExchangeModule } from "./exchange/exchange.module";
import { ExternalPaymentsModule } from "./external-payments/external-payments.module";
import { TransactionModule } from "./transaction/transaction.module";
import { SupportChatModule } from "./support-chat/support-chat.module";
import { TelegramOfflineCashModule } from "./telegram-offline-cash/telegram-offline-cash.module";

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    JwtGlobalModule,
    TelegramModule,
    PrismaModule,
    AuthModule,
    UploadModule,
    UserModule,
    NotificationModule,
    RatesModule,
    OfficesModule,
    ExchangeModule,
    ExternalPaymentsModule,
    AdminModule,
    ReferralModule,
    TransactionModule,
    SupportChatModule,
    TelegramOfflineCashModule,
  ],
  controllers: [AppController],
  providers: [AppService, PrismaService],
})
export class AppModule {}
