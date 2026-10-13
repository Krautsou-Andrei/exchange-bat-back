import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Query,
  Req,
  Res,
} from "@nestjs/common";
import type { Request, Response } from "express";

import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { ExternalPaymentsService } from "./external-payments.service";

@Controller("external-payments")
export class ExternalPaymentsController {
  constructor(
    private readonly externalPaymentsService: ExternalPaymentsService,
  ) {}

  @PublicRoute()
  @Post("/digiseller/:serviceId/init")
  initializeDigisellerPayment(
    @Param("serviceId") serviceId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
    @Res() response: Response,
  ) {
    console.log("body", body);

    return this.externalPaymentsService.initializeDigisellerPayment(
      serviceId,
      body,
      request,
      response,
    );
  }

  @PublicRoute()
  @Get("/digiseller/:serviceId/status")
  getDigisellerPaymentStatus(
    @Param("serviceId") serviceId: string,
    @Query() query: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.getDigisellerPaymentStatus(
      serviceId,
      query,
      request,
    );
  }

  @PublicRoute()
  @Post("/digiseller/:serviceId/standalone-config")
  getDigisellerStandaloneConfig(
    @Param("serviceId") serviceId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.getDigisellerStandaloneConfig(
      serviceId,
      body,
      request,
    );
  }

  @PublicRoute()
  @Post("/digiseller/:serviceId/standalone/init")
  initializeDigisellerStandalonePayment(
    @Param("serviceId") serviceId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.initializeDigisellerStandalonePayment(
      serviceId,
      body,
      request,
    );
  }

  @PublicRoute()
  @Post("/digiseller/:serviceId/standalone/:invoiceRecordId/provider")
  updateDigisellerStandaloneProvider(
    @Param("serviceId") serviceId: string,
    @Param("invoiceRecordId") invoiceRecordId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.externalPaymentsService.updateDigisellerStandaloneProvider(
      serviceId,
      invoiceRecordId,
      body,
    );
  }

  @PublicRoute()
  @Post("/digiseller/:serviceId/standalone/:invoiceRecordId/provider/create")
  createDigisellerStandaloneProvider(
    @Param("serviceId") serviceId: string,
    @Param("invoiceRecordId") invoiceRecordId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.externalPaymentsService.createDigisellerStandaloneProvider(
      serviceId,
      invoiceRecordId,
      body,
    );
  }

  @PublicRoute()
  @Post("/digiseller/:serviceId/standalone/callback")
  handleDigisellerStandaloneCallback(
    @Param("serviceId") serviceId: string,
    @Body() body: Record<string, unknown>,
  ) {
    return this.externalPaymentsService.handleDigisellerStandaloneCallback(
      serviceId,
      body,
    );
  }

  @PublicRoute()
  @Post("/api/standalone/init")
  initializeApiStandalonePayment(
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.initializeApiStandalonePayment(
      body,
      request,
    );
  }

  @PublicRoute()
  @Post("/api/standalone/status")
  getApiStandaloneStatus(
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.getApiStandaloneStatus(body, request);
  }

  @PublicRoute()
  @Post("/api/standalone/:invoiceRecordId/provider")
  updateApiStandaloneProvider(
    @Param("invoiceRecordId") invoiceRecordId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.updateApiStandaloneProvider(
      invoiceRecordId,
      body,
      request,
    );
  }

  @PublicRoute()
  @Post("/api/standalone/:invoiceRecordId/provider/create")
  createApiStandaloneProvider(
    @Param("invoiceRecordId") invoiceRecordId: string,
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.createApiStandaloneProvider(
      invoiceRecordId,
      body,
      request,
    );
  }

  @PublicRoute()
  @Post("/api/standalone/callback")
  handleApiStandaloneCallback(
    @Body() body: Record<string, unknown>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.handleApiStandaloneCallback(
      body,
      request,
    );
  }

  @PublicRoute()
  @Get("/digiseller/:serviceId/pay/:invoiceId")
  renderPaymentPage(
    @Param("serviceId") serviceId: string,
    @Param("invoiceId") invoiceId: string,
    @Res() response: Response,
  ) {
    return this.externalPaymentsService.renderPaymentPage(
      serviceId,
      invoiceId,
      response,
    );
  }

  @PublicRoute()
  @Get("/digiseller/:serviceId/pay/:invoiceId/status")
  getPaymentPageStatus(
    @Param("serviceId") serviceId: string,
    @Param("invoiceId") invoiceId: string,
  ) {
    return this.externalPaymentsService.getPublicPaymentPageStatus(
      serviceId,
      invoiceId,
    );
  }

  @PublicRoute()
  @Get("/digiseller/:serviceId/pay/:invoiceId/qr")
  async getPaymentPageQr(
    @Param("serviceId") serviceId: string,
    @Param("invoiceId") invoiceId: string,
    @Res() response: Response,
  ) {
    const image = await this.externalPaymentsService.getPublicPaymentQr(
      serviceId,
      invoiceId,
    );

    response.setHeader("Content-Type", image.contentType);
    response.setHeader("Cache-Control", "private, no-store");
    return response.send(image.buffer);
  }

  @PublicRoute()
  @Get("/digiseller/:serviceId/pay/:invoiceId/data")
  getPaymentPageData(
    @Param("serviceId") serviceId: string,
    @Param("invoiceId") invoiceId: string,
  ) {
    return this.externalPaymentsService.getPublicPaymentPageData(
      serviceId,
      invoiceId,
    );
  }
}
