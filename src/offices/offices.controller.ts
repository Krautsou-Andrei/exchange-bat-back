import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";

import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { Roles } from "src/auth/decorators/roles.decorator";
import { ROLE } from "src/shared/types/roles";
import { OfficesService } from "./offices.service";

@Controller("offices")
export class OfficesController {
  constructor(private readonly officesService: OfficesService) {}

  @Get()
  @PublicRoute()
  getPublicOffices() {
    return this.officesService.getPublicOffices();
  }

  @Get(":id/image")
  @PublicRoute()
  async getImage(@Param("id") id: string, @Res() response: Response) {
    const image = await this.officesService.getImage(id);
    response.setHeader("Content-Type", image.mimeType);
    response.setHeader("Cache-Control", "public, max-age=3600");
    response.send(image.buffer);
  }
}

@Controller("admin/offices")
export class AdminOfficesController {
  constructor(private readonly officesService: OfficesService) {}

  @Get()
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  getOffices(@Query("page") page?: string, @Query("limit") limit?: string) {
    return this.officesService.getAdminOffices(
      Math.max(Number(page) || 1, 1),
      Math.min(Math.max(Number(limit) || 25, 1), 100),
    );
  }

  @Get(":id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  getOffice(@Param("id") id: string) {
    return this.officesService.getAdminOffice(id);
  }

  @Post()
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  @UseInterceptors(FileInterceptor("image"))
  createOffice(
    @Body() body: Record<string, string>,
    @UploadedFile() image?: Express.Multer.File,
  ) {
    return this.officesService.create(body, image);
  }

  @Put(":id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  @UseInterceptors(FileInterceptor("image"))
  updateOffice(
    @Param("id") id: string,
    @Body() body: Record<string, string>,
    @UploadedFile() image?: Express.Multer.File,
  ) {
    return this.officesService.update(id, body, image);
  }

  @Delete(":id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  removeOffice(@Param("id") id: string) {
    return this.officesService.remove(id);
  }
}
