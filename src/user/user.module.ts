import { Global, Module } from "@nestjs/common";
import { PrismaModule } from "src/prisma/prisma.module";

import { UserController } from "./user.controller";
import { UserService } from "./user.service";
import { UploadService } from "src/upload/upload.service";
import { DiditVerificationService } from "./didit-verification.service";

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [UserController],
  providers: [UserService, UploadService, DiditVerificationService],
  exports: [UserService, DiditVerificationService],
})
export class UserModule {}
