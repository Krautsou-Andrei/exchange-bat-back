import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import type { Request } from "express";

import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { ExternalPaymentsService } from "./external-payments.service";
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiForbiddenResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiServiceUnavailableResponse,
  ApiTags,
} from "@nestjs/swagger";
import {
  PartnerCalculateExchangeRequestDto,
  PartnerCreatePaymentRequestDto,
  PartnerExchangeCalculationResponseDto,
  PartnerExchangeMethodsResponseDto,
  PartnerPaymentResponseDto,
  PartnerPaymentDecisionDto,
} from "./dto/partner-payment-api.dto";

@Controller("partner/payments")
@ApiTags("partner-payments")
export class PartnerPaymentsController {
  constructor(
    private readonly externalPaymentsService: ExternalPaymentsService,
  ) {}

  @PublicRoute()
  @Post("calculate")
  @HttpCode(200)
  @ApiOperation({
    summary: "Рассчитать курс обмена для партнёра",
    description:
      "Не создаёт платёж или QR. Расчёт использует те же диапазоны сумм, комиссии и правила округления, что EX88. Подпись HMAC-SHA256 считается от строки METHOD\\nPATH\\nQUERY\\nRAW_BODY\\nTIMESTAMP\\nIDEMPOTENCY_KEY; для этого запроса IDEMPOTENCY_KEY пустой, путь — /api/partner/payments/calculate.",
  })
  @ApiBody({ type: PartnerCalculateExchangeRequestDto })
  @ApiHeader({ name: "X-API-Key", required: true })
  @ApiHeader({ name: "X-Timestamp", required: true })
  @ApiHeader({ name: "X-Signature", required: true })
  @ApiOkResponse({ type: PartnerExchangeCalculationResponseDto })
  @ApiBadRequestResponse({
    description:
      "Невалидные параметры, отсутствует диапазон или сумма ниже минимума.",
  })
  @ApiForbiddenResponse({
    description: "Неверный API key, HMAC или timestamp.",
  })
  calculate(
    @Body() body: PartnerCalculateExchangeRequestDto,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.calculatePartnerExchange(
      body,
      headers,
      request,
    );
  }

  @PublicRoute()
  @Get("exchange-methods")
  @ApiOperation({
    summary: "Получить методы обмена партнёра",
    description:
      "Возвращает настроенные методы оплаты и получения в EX88 вместе с признаком isActive. Для нового расчёта используйте методы с isActive=true. Для GET RAW_BODY и IDEMPOTENCY_KEY в HMAC пустые; QUERY должен совпадать с query-строкой запроса.",
  })
  @ApiQuery({
    name: "type",
    required: false,
    enum: ["PAYMENT", "RECEIVE"],
    description: "Тип методов; без параметра возвращаются все.",
  })
  @ApiHeader({ name: "X-API-Key", required: true })
  @ApiHeader({ name: "X-Timestamp", required: true })
  @ApiHeader({ name: "X-Signature", required: true })
  @ApiOkResponse({ type: PartnerExchangeMethodsResponseDto })
  @ApiBadRequestResponse({
    description: "type должен быть PAYMENT или RECEIVE.",
  })
  @ApiForbiddenResponse({
    description: "Неверный API key, HMAC или timestamp.",
  })
  getExchangeMethods(
    @Query("type") type: string | undefined,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.getPartnerExchangeMethods(
      type,
      headers,
      request,
    );
  }

  @PublicRoute()
  @Post()
  @ApiOperation({
    summary: "Создать внешний RUB-платёж и получить QR",
    description:
      "Тело JSON: external_id и amount обязательны; currency необязателен и по умолчанию равен RUB; description, email, lang и return_url необязательны. Подпись HMAC-SHA256 считается от строки METHOD\\nPATH\\nQUERY\\nRAW_BODY\\nTIMESTAMP\\nIDEMPOTENCY_KEY. Для этого POST путь — /api/partner/payments. X-Idempotency-Key должен быть уникальным для одного заказа и защищает от повторного создания.",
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
  @ApiServiceUnavailableResponse({
    description: "Временно недоступен платёжный провайдер.",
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
  @Post(":externalId/verification-decision")
  @HttpCode(200)
  @ApiOperation({
    summary: "Передать решение внешнего партнёра по платежу",
    description:
      "approve завершает платёж по решению партнёра. reject передаёт платёж администраторам QR-бота для ручного решения. external_user_id обязателен для обоих решений: EX88 находит либо создаёт пользователя партнёра и привязывает его к платежу. Didit-сессия и данные KYC не передаются. Подпись HMAC считается от полного пути /api/partner/payments/{externalId}/verification-decision; X-Idempotency-Key обязателен.",
  })
  @ApiParam({ name: "externalId", example: "order-1042" })
  @ApiBody({ type: PartnerPaymentDecisionDto })
  @ApiHeader({ name: "X-API-Key", required: true })
  @ApiHeader({ name: "X-Timestamp", required: true })
  @ApiHeader({ name: "X-Signature", required: true })
  @ApiHeader({ name: "X-Idempotency-Key", required: true })
  @ApiOkResponse({ type: PartnerPaymentResponseDto })
  @ApiBadRequestResponse({
    description: "Некорректное решение или состояние платежа.",
  })
  @ApiConflictResponse({
    description: "По платежу уже принято другое решение партнёра.",
  })
  @ApiForbiddenResponse({
    description: "Неверный API key, HMAC или timestamp.",
  })
  paymentDecision(
    @Param("externalId") externalId: string,
    @Body() body: PartnerPaymentDecisionDto,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() request: Request,
  ) {
    return this.externalPaymentsService.submitPartnerPaymentDecision(
      externalId,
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
      "Опросите endpoint до конечного status=ok/canceled/refunded/error_bank/error_init. Поле status использует общий набор STATUS_EXCHANGE, как QR-бот, включая промежуточные payment_received_no_payer_data и payment_received_with_payer_data. Для GET RAW_BODY и QUERY пустые, а IDEMPOTENCY_KEY в строке подписи — пустая строка. Путь включает значение externalId: /api/partner/payments/{externalId}.",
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
