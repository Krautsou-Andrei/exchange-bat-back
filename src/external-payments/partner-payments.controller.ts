import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Req,
} from "@nestjs/common";
import type { Request } from "express";

import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { ExternalPaymentsService } from "./external-payments.service";

@Controller("partner/payments")
export class PartnerPaymentsController {
  constructor(
    private readonly externalPaymentsService: ExternalPaymentsService,
  ) {}

  @PublicRoute()
  @Post()
  create(
    @Body() body: Record<string, unknown>,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.createPartnerPayment(
      body,
      headers,
      request,
    );
  }

  @PublicRoute()
  @Get(":externalId")
  get(
    @Param("externalId") externalId: string,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.getPartnerPayment(
      externalId,
      headers,
      request,
    );
  }
}
