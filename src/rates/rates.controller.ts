import { Controller, Get, Query } from "@nestjs/common";
import { EXCHANGE_METHOD_TYPE } from "@prisma/client";
import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { GetRatesDto } from "./dto/rate.dto";
import { RatesService } from "./rates.service";

@Controller()
export class RatesController {
  constructor(private readonly ratesService: RatesService) {}

  @PublicRoute()
  @Get("rates")
  getRates(@Query() query: GetRatesDto) {
    return this.ratesService.getRates({ ...query, hideHiddenInMiniApp: true });
  }

  @PublicRoute()
  @Get("exchange-methods")
  getExchangeMethods(@Query("type") type?: string) {
    return this.ratesService.getExchangeMethods({
      type: this.parseMethodType(type),
    });
  }

  private parseMethodType(type?: string) {
    if (
      type === EXCHANGE_METHOD_TYPE.PAYMENT ||
      type === EXCHANGE_METHOD_TYPE.RECEIVE
    ) {
      return type;
    }

    return undefined;
  }
}
