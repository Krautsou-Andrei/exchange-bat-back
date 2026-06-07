import { Global, Module } from "@nestjs/common";
import { PrismaModule } from "src/prisma/prisma.module";

import { UserController } from "./user.controller";
import { UserService } from "./user.service";
import { UploadService } from "src/upload/upload.service";

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [UserController],
  providers: [UserService, UploadService],
  exports: [UserService],
})
export class UserModule {}
