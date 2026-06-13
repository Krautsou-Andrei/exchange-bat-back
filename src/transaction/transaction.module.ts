import { Module } from "@nestjs/common";
import { PrismaModule } from "src/prisma/prisma.module";
import { RatesModule } from "src/rates/rates.module";
import { TransactionController } from "./transaction.controller";
import { TransactionService } from "./transaction.service";

@Module({
  controllers: [TransactionController],
  imports: [PrismaModule, RatesModule],
  providers: [TransactionService],
})
export class TransactionModule {}
