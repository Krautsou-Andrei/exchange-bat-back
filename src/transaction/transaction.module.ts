import { Module } from "@nestjs/common";
import { PrismaModule } from "src/prisma/prisma.module";
import { RatesModule } from "src/rates/rates.module";
import { ReferralModule } from "src/referral/referral.module";
import { TransactionController } from "./transaction.controller";
import { TransactionService } from "./transaction.service";

@Module({
  controllers: [TransactionController],
  imports: [PrismaModule, RatesModule, ReferralModule],
  providers: [TransactionService],
})
export class TransactionModule {}
