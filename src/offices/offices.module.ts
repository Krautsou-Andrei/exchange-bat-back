import { Module } from "@nestjs/common";

import { PrismaService } from "src/prisma/prisma.service";
import { AdminOfficesController, OfficesController } from "./offices.controller";
import { OfficesService } from "./offices.service";

@Module({
  controllers: [OfficesController, AdminOfficesController],
  providers: [OfficesService, PrismaService],
})
export class OfficesModule {}
