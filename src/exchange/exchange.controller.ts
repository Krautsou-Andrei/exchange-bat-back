import {
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Req,
} from "@nestjs/common";
import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { RequestWithCurrentUser } from "src/shared/types/requestWithUser";
import {
  CalculateExchangeDto,
  CreateExchangeDto,
  GetExchangeHistoryDto,
} from "./dto/exchange.dto";
import { ExchangeService } from "./exchange.service";

@Controller("exchange")
export class ExchangeController {
  constructor(private readonly exchangeService: ExchangeService) {}

  @Get()
  findMyHistory(
    @Req() req: RequestWithCurrentUser,
    @Query() query: GetExchangeHistoryDto,
  ) {
    return this.exchangeService.findMyHistory(req.currentUser.id, query);
  }

  @Get("/:id")
  findMyOne(@Req() req: RequestWithCurrentUser, @Param("id") id: string) {
    return this.exchangeService.findMyOne(req.currentUser.id, id);
  }

  @Post("/calculate")
  calculate(@Body() dto: CalculateExchangeDto) {
    return this.exchangeService.calculate(dto);
  }

  @Post("/create")
  create(@Req() req: RequestWithCurrentUser, @Body() dto: CreateExchangeDto) {
    return this.exchangeService.create(req.currentUser.id, dto);
  }

  @PublicRoute()
  @Post("/payment/callback")
  async paymentCallback(@Body() body: Record<string, unknown>) {
    const isTwoCan = Boolean(
      body.transaction &&
        typeof body.transaction === "object" &&
        !Array.isArray(body.transaction),
    );

    if (isTwoCan) {
      console.info("[rub-payment:2can] webhook received", { body });
    }

    try {
      const result = await this.exchangeService.handlePaymentCallback(body);

      if (isTwoCan) {
        console.info("[rub-payment:2can] webhook processed", { result });
      }

      return result;
    } catch (error) {
      if (isTwoCan) {
        console.error("[rub-payment:2can] webhook processing failed", {
          body,
          message: error instanceof Error ? error.message : String(error),
        });

        try {
          const recovery = await this.exchangeService.recoverTwoCanWebhook(
            body,
          );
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
}
