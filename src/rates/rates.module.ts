import { Module } from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesController } from "./rates.controller";
import { RateAutoUpdateService } from "./rate-auto-update.service";
import { RatesService } from "./rates.service";

@Module({
  controllers: [RatesController],
  exports: [RatesService, RateAutoUpdateService],
  providers: [PrismaService, RatesService, RateAutoUpdateService],
})
export class RatesModule {}
