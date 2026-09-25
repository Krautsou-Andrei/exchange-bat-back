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
  paymentCallback(@Body() body: Record<string, unknown>) {
    return this.exchangeService.handlePaymentCallback(body);
  }

  @PublicRoute()
  @Post("/payment/arbipay/callback")
  arbipayPaymentCallback(
    @Body() body: Record<string, unknown>,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    const signature = headers["x-signature"];
    return this.exchangeService.handleArbipayCallback(
      body,
      Array.isArray(signature) ? signature[0] : signature,
    );
  }
}
