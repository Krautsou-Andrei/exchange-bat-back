import { Controller, Get, Query } from "@nestjs/common";
import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { GetRatesDto } from "./dto/rate.dto";
import { RatesService } from "./rates.service";

@Controller()
export class RatesController {
  constructor(private readonly ratesService: RatesService) {}

  @PublicRoute()
  @Get("rates")
  getRates(@Query() query: GetRatesDto) {
    return this.ratesService.getRates(query);
  }
}
