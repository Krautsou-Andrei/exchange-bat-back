import {
  Body,
  BadRequestException,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { ENV_KEYS } from "src/shared/constants/currencies";
import { RequestWithCurrentUser } from "src/shared/types/requestWithUser";
import {
  CalculateExchangeDto,
  CreateExchangeDto,
  GetExchangeHistoryDto,
} from "./dto/exchange.dto";
import { ExchangeService } from "./exchange.service";
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from "@nestjs/swagger";

@Controller("exchange")
@ApiTags("exchange")
export class ExchangeController {
  constructor(private readonly exchangeService: ExchangeService) {}

  @Get()
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Получить историю своих обменов" })
  @ApiQuery({ name: "page", required: false, example: 1 })
  @ApiQuery({ name: "limit", required: false, example: 20 })
  findMyHistory(
    @Req() req: RequestWithCurrentUser,
    @Query() query: GetExchangeHistoryDto,
  ) {
    return this.exchangeService.findMyHistory(req.currentUser.id, query);
  }

  @Get("/:id")
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Получить один свой обмен" })
  @ApiParam({ name: "id", description: "Идентификатор обмена." })
  findMyOne(@Req() req: RequestWithCurrentUser, @Param("id") id: string) {
    return this.exchangeService.findMyOne(req.currentUser.id, id);
  }

  @Post("/calculate")
  @PublicRoute()
  @ApiOperation({
    summary: "Рассчитать обмен до создания",
    description:
      "Авторизация не требуется. Передайте сумму и валюты; расчёт применяет серверные комиссии и правила округления. Если включено округление, сервер уменьшает сумму получения до шага округления, затем пересчитывает сумму отправки по тому же курсу. Используйте возвращённые fromAmount, toAmount, rate, rateId и receiveMethodId в POST /api/exchange/create. Браузерный доступ ограничен разрешёнными CORS-origin.",
  })
  @ApiBody({ type: CalculateExchangeDto })
  @ApiResponse({
    status: 200,
    description: "Результат расчёта.",
    schema: {
      example: {
        fromCurrency: "RUB",
        toCurrency: "THB",
        fromAmount: 14934,
        toAmount: 5700,
        rate: "2.62/1",
        reverseRate: "1",
        rateId: "rate-id",
        receiveMethodId: "receive-atm",
        exchangeMinAmount: 1000,
        rounded: true,
        roundingStep: 100,
      },
    },
  })
  calculate(@Body() dto: CalculateExchangeDto) {
    return this.exchangeService.calculate(dto);
  }

  @Post("/create")
  @ApiBearerAuth("access-token")
  @ApiOperation({
    summary: "Создать обмен и платёж",
    description:
      "Сначала вызовите calculate. Используйте его суммы, курс, rateId и receiveMethodId без изменений. Для RUB-платежей ответ содержит paymentUrl/qrUrl.",
  })
  @ApiBody({ type: CreateExchangeDto })
  @ApiResponse({
    status: 201,
    description: "Обмен создан; ответ содержит exchange и payment.",
  })
  create(@Req() req: RequestWithCurrentUser, @Body() dto: CreateExchangeDto) {
    return this.exchangeService.create(req.currentUser.id, dto);
  }

  @PublicRoute()
  @Post("/payment/callback")
  async paymentCallback(
    @Body() body: Record<string, unknown>,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() req: RequestWithCurrentUser & { rawBody?: Buffer },
  ) {
    const isTwoCan = Boolean(
      body.transaction &&
        typeof body.transaction === "object" &&
        !Array.isArray(body.transaction),
    );
    const order = body.order;
    const isMultiflowWebhook =
      Boolean(order && typeof order === "object" && !Array.isArray(order)) ||
      (typeof body.event === "string" && body.event.startsWith("order."));

    if (isTwoCan) {
      console.info("[rub-payment:2can] webhook received", { body });
    }

    try {
      if (isMultiflowWebhook) {
        const signatureV2 = headers["x-webhook-signature-v2"];
        const legacySignature = headers["x-webhook-signature"];
        const timestamp = headers["x-webhook-timestamp"];
        const signatureCheck =
          this.exchangeService.inspectMultiflowWebhookSignature(
            req.rawBody?.toString("utf8"),
            Array.isArray(timestamp) ? timestamp[0] : timestamp,
            Array.isArray(signatureV2) ? signatureV2[0] : signatureV2,
            Array.isArray(legacySignature)
              ? legacySignature[0]
              : legacySignature,
          );
        console.info("[multiflow:webhook] received", {
          event: typeof body.event === "string" ? body.event : undefined,
          orderId:
            order && typeof order === "object" && !Array.isArray(order)
              ? typeof (order as Record<string, unknown>).id === "number" ||
                typeof (order as Record<string, unknown>).id === "string"
                ? String((order as Record<string, unknown>).id)
                : undefined
              : undefined,
          accepted: signatureCheck.accepted,
          hasTimestamp: Boolean(timestamp),
          hasSignature: Boolean(signatureV2 || legacySignature),
        });
        // Headers are deliberately omitted because they can carry webhook
        // credentials. The provider payload is logged verbatim for payment
        // status diagnostics.
        console.info("[multiflow:webhook] full payload", { body });
        console.info("[multiflow:webhook] signature", {
          configured: signatureCheck.configured,
          accepted: signatureCheck.accepted,
          algorithm: signatureCheck.algorithm,
          hasTimestamp: Boolean(timestamp),
          hasSignature: Boolean(signatureV2 || legacySignature),
        });
        if (!signatureCheck.accepted) {
          throw new BadRequestException("Invalid MultiFlow webhook signature");
        }
      }
      const result = await this.exchangeService.handlePaymentCallback(body);

      if (isMultiflowWebhook) {
        console.info("[multiflow:webhook] response", { result });
      }

      if (isTwoCan) {
        console.info("[rub-payment:2can] webhook processed", { result });
      }

      return result;
    } catch (error) {
      if (isMultiflowWebhook) {
        console.error("[multiflow:webhook] processing failed", {
          body,
          message: error instanceof Error ? error.message : String(error),
        });
      }
      if (isTwoCan) {
        console.error("[rub-payment:2can] webhook processing failed", {
          body,
          message: error instanceof Error ? error.message : String(error),
        });

        try {
          const recovery =
            await this.exchangeService.recoverTwoCanWebhook(body);
          console.info("[rub-payment:2can] webhook recovered from status", {
            recovery,
          });
          return recovery;
        } catch (recoveryError) {
          console.error("[rub-payment:2can] webhook status fallback failed", {
            body,
            message:
              recoveryError instanceof Error
                ? recoveryError.message
                : String(recoveryError),
          });
        }
      }
      throw error;
    }
  }

  @PublicRoute()
  @Post("/payment/arbipay/callback")
  arbipayPaymentCallback(
    @Body() body: Record<string, unknown>,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Req() req: RequestWithCurrentUser & { rawBody?: Buffer },
  ) {
    console.info("[arbipay:webhook] received", {
      hasSignature: Boolean(
        headers["x-signature"] ||
          headers["x-webhook-signature"] ||
          headers.signature,
      ),
      paymentId:
        typeof body.id === "number" || typeof body.id === "string"
          ? String(body.id)
          : undefined,
      status:
        typeof body.payment_status === "string"
          ? body.payment_status
          : undefined,
    });
    console.info(
      "[arbipay:webhook] full payload\n" + JSON.stringify(body, null, 2),
    );
    // ARBIPAY documents X-Signature. Accept the common aliases as well because
    // some proxies rename webhook headers while forwarding the request.
    const signature = [
      headers["x-signature"],
      headers["x-webhook-signature"],
      headers.signature,
    ].find((value) => value !== undefined);
    return this.exchangeService.handleArbipayCallback(
      body,
      Array.isArray(signature) ? signature[0] : signature,
      req.rawBody?.toString("utf8"),
    );
  }

  @PublicRoute()
  @Post("/payment/doverkapay/callback")
  @ApiOperation({
    summary: "Принять webhook статуса оплаты DoverkaPay",
    description:
      "Публичный endpoint для DoverkaPay. KYC DoverkaPay должен быть выключен на ключе провайдера; статус платежа сопоставляется по order_transaction_id.",
  })
  async doverkaPayPaymentCallback(@Body() body: Record<string, unknown>) {
    console.info(
      "[doverkapay:webhook] full payload\n" + JSON.stringify(body, null, 2),
    );
    try {
      const result = await this.exchangeService.handlePaymentCallback(body);
      console.info(
        "[doverkapay:webhook] processing result\n" +
          JSON.stringify({ result }, null, 2),
      );
      return result;
    } catch (error) {
      console.error(
        "[doverkapay:webhook] processing failed\n" +
          JSON.stringify(
            {
              payload: body,
              message: error instanceof Error ? error.message : String(error),
              name: error instanceof Error ? error.name : undefined,
            },
            null,
            2,
          ),
      );
      throw error;
    }
  }
}
