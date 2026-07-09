import { Global, Module } from "@nestjs/common";
import { PrismaModule } from "src/prisma/prisma.module";

import { UserController } from "./user.controller";
import { UserService } from "./user.service";
import { UploadService } from "src/upload/upload.service";
import { DiditVerificationService } from "./didit-verification.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [UserController],
  providers: [
    UserService,
    UploadService,
    DiditVerificationService,
    SecretCryptoService,
  ],
  exports: [UserService, DiditVerificationService],
})
export class UserModule {}
