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
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";
import {
  PartnerCreatePaymentRequestDto,
  PartnerPaymentResponseDto,
} from "./dto/partner-payment-api.dto";

@Controller("partner/payments")
@ApiTags("partner-payments")
export class PartnerPaymentsController {
  constructor(
    private readonly externalPaymentsService: ExternalPaymentsService,
  ) {}

  @PublicRoute()
  @Post()
  @ApiOperation({
    summary: "Создать внешний RUB-платёж и получить QR",
    description:
      "Тело JSON: external_id, amount и currency обязательны; description, email, lang и return_url необязательны. Подпись HMAC-SHA256 считается от строки METHOD\\nPATH\\nQUERY\\nRAW_BODY\\nTIMESTAMP\\nIDEMPOTENCY_KEY. Для этого POST путь — /api/partner/payments. X-Idempotency-Key должен быть уникальным для одного заказа и защищает от повторного создания.",
  })
  @ApiBody({ type: PartnerCreatePaymentRequestDto })
  @ApiHeader({
    name: "X-API-Key",
    required: true,
    description: "API key партнёра.",
  })
  @ApiHeader({
    name: "X-Timestamp",
    required: true,
    description: "Unix-время; допуск 5 минут.",
  })
  @ApiHeader({
    name: "X-Signature",
    required: true,
    description: "HMAC-SHA256 в hex.",
  })
  @ApiHeader({
    name: "X-Idempotency-Key",
    required: true,
    description: "Уникальный ключ платёжного намерения.",
  })
  @ApiResponse({ status: 201, type: PartnerPaymentResponseDto })
  @ApiBadRequestResponse({
    description: "Невалидная сумма, валюта или idempotency key.",
  })
  @ApiForbiddenResponse({
    description: "Неверный API key, HMAC или timestamp.",
  })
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
  @ApiOperation({
    summary: "Получить статус внешнего платежа",
    description:
      "Опросите endpoint до конечного статуса paid/canceled/refunded/error. Для GET RAW_BODY и QUERY пустые, а IDEMPOTENCY_KEY в строке подписи — пустая строка. Путь включает значение externalId: /api/partner/payments/{externalId}.",
  })
  @ApiParam({ name: "externalId", example: "order-1042" })
  @ApiHeader({ name: "X-API-Key", required: true })
  @ApiHeader({ name: "X-Timestamp", required: true })
  @ApiHeader({ name: "X-Signature", required: true })
  @ApiOkResponse({ type: PartnerPaymentResponseDto })
  @ApiNotFoundResponse({ description: "Платёж не найден у партнёра." })
  @ApiForbiddenResponse({
    description: "Неверный API key, HMAC или timestamp.",
  })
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
