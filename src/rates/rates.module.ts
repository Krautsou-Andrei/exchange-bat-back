import { Module } from "@nestjs/common";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesController } from "./rates.controller";
import { RatesService } from "./rates.service";

@Module({
  controllers: [RatesController],
  exports: [RatesService],
  providers: [PrismaService, RatesService],
})
export class RatesModule {}
