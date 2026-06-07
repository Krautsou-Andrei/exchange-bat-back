import { Injectable } from "@nestjs/common";

import { ResponseRateDto } from "./dto/response.dto";
import { CurrencyDto } from "./dto/rate.dto";

import { requestAltun } from "src/shared/api/request-altun";
import { PrismaService } from "src/prisma/prisma.service";

@Injectable()
export class CryptoService {
  private apiUrlAltun = process.env.APP_URL_ALTUN || "";

  constructor(private readonly prisma: PrismaService) {}

  async getRate(dto: CurrencyDto) {
    const url = `${this.apiUrlAltun}/rates/`;
    const queryParams = new URLSearchParams();

    queryParams.append("currency_from", dto.currency_from);
    queryParams.append("currency_to", dto.currency_to);

    if (dto.amount_from) {
      queryParams.append("amount_from", dto.amount_from);
    }

    if (dto.amount_to) {
      queryParams.append("amount_to", dto.amount_to);
    }

    const fullUrl = `${url}?${queryParams.toString()}`;

    const response = await requestAltun<ResponseRateDto>(fullUrl);

    return { data: response.data };
  }
}
