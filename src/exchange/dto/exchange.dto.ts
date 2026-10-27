import { TYPE_EXCHANGE } from "@prisma/client";
import { Type } from "class-transformer";
import { IsEnum, IsNumber, IsOptional, IsString } from "class-validator";
import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class GetExchangeHistoryDto {
  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @ApiPropertyOptional({ example: 1, minimum: 1 })
  page?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @ApiPropertyOptional({ example: 20, minimum: 1 })
  limit?: number;
}

export class CalculateExchangeDto {
  @IsString()
  @ApiProperty({
    example: "RUB",
    description: "Валюта, которую пользователь отдаёт.",
  })
  fromCurrency!: string;

  @IsString()
  @ApiProperty({
    example: "THB",
    description: "Валюта, которую пользователь получает.",
  })
  toCurrency!: string;

  @Type(() => Number)
  @IsNumber()
  @ApiProperty({ example: 1000, description: "Сумма для расчёта." })
  amount!: number;

  @IsString()
  @ApiProperty({ example: "RUB", description: "Валюта суммы amount." })
  amountCurrency!: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "RUB" })
  calculationFromCurrency?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "THB" })
  calculationToCurrency?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "receive-method-id" })
  receiveMethodId?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({
    example: "payment-bank-transfer",
    description:
      "ID метода оплаты. Если он не передан, для округления используется выбранный receiveMethodId. Округление выполняется только при включённых переключателях курса и выбранного метода.",
  })
  paymentMethod?: string;
}

export class CreateExchangeDto {
  @IsOptional()
  @IsEnum(TYPE_EXCHANGE)
  @ApiPropertyOptional({ enum: TYPE_EXCHANGE, example: TYPE_EXCHANGE.SELL })
  type?: TYPE_EXCHANGE;

  @IsString()
  @ApiProperty({ example: "RUB" })
  fromCurrency!: string;

  @IsString()
  @ApiProperty({ example: "THB" })
  toCurrency!: string;

  @Type(() => Number)
  @IsNumber()
  @ApiProperty({ example: 1000 })
  fromAmount!: number;

  @Type(() => Number)
  @IsNumber()
  @ApiProperty({ example: 3900 })
  toAmount!: number;

  @IsString()
  @ApiProperty({ example: "3.90/1", description: "Курс из ответа calculate." })
  rate!: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "rate-id" })
  rateId?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "receive-method-id" })
  receiveMethodId?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "Kasikornbank" })
  bank?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "bank-id" })
  bankId?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "+66900000000" })
  phone?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "wallet-address" })
  wallet?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "card-number-or-token" })
  card?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "SBP" })
  paymentMethod?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "0" })
  commission?: string;

  @IsOptional()
  @IsString()
  @ApiPropertyOptional({ example: "0" })
  commissionBlockChein?: string;
}
