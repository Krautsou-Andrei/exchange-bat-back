import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsString, MinLength } from "class-validator";
import { CalculateExchangeDto } from "src/exchange/dto/exchange.dto";

export class PartnerCalculateExchangeRequestDto extends CalculateExchangeDto {}

export class PartnerExchangeRangeDto {
  @ApiProperty({ example: "rate-range-id" })
  id!: string;

  @ApiProperty({ example: 1000 })
  minAmount!: number | null;

  @ApiPropertyOptional({ example: 5000 })
  maxAmount!: number | null;

  @ApiProperty({ example: "2.62" })
  rateFromAmount!: string;

  @ApiProperty({ example: "1" })
  rateToAmount!: string;

  @ApiPropertyOptional({ example: "receive-atm" })
  receiveMethodId!: string | null;
}

export class PartnerExchangeCalculationDataDto {
  @ApiProperty({ example: "RUB" })
  fromCurrency!: string;

  @ApiProperty({ example: "THB" })
  toCurrency!: string;

  @ApiProperty({ example: 14934 })
  fromAmount!: number;

  @ApiProperty({ example: 5700 })
  toAmount!: number;

  @ApiProperty({ example: "2.62/1" })
  rate!: string;

  @ApiProperty({ example: "1" })
  reverseRate!: string;

  @ApiProperty({ example: "2.62" })
  rateFromAmount!: string;

  @ApiProperty({ example: "1" })
  rateToAmount!: string;

  @ApiProperty({ example: "RUB" })
  rateFromCurrency!: string;

  @ApiProperty({ example: "THB" })
  rateToCurrency!: string;

  @ApiProperty({ example: "rate-range-id" })
  rateId!: string;

  @ApiPropertyOptional({ example: "receive-atm" })
  receiveMethodId!: string | null;

  @ApiProperty({ example: 1000 })
  exchangeMinAmount!: number;

  @ApiProperty({ example: true })
  rounded!: boolean;

  @ApiProperty({ example: 100 })
  roundingStep!: number;

  @ApiPropertyOptional({ example: "payment-bank-transfer" })
  paymentMethod!: string | null;

  @ApiProperty({ type: PartnerExchangeRangeDto })
  range!: PartnerExchangeRangeDto;
}

export class PartnerExchangeCalculationResponseDto {
  @ApiProperty({ type: PartnerExchangeCalculationDataDto })
  data!: PartnerExchangeCalculationDataDto;
}

export class PartnerExchangeMethodDto {
  @ApiProperty({ example: "receive-atm" })
  id!: string;

  @ApiProperty({ enum: ["PAYMENT", "RECEIVE"], example: "RECEIVE" })
  type!: "PAYMENT" | "RECEIVE";

  @ApiProperty({ example: "Банкомат (Без карты)" })
  title!: string;

  @ApiProperty({ example: "" })
  description!: string;

  @ApiPropertyOptional({ example: "до 30 мин" })
  time!: string | null;

  @ApiProperty({ example: "atm" })
  icon!: string;

  @ApiProperty({ example: 20 })
  order!: number;

  @ApiProperty({ example: true })
  isActive!: boolean;

  @ApiProperty({ example: false })
  rounded!: boolean;
}

export class PartnerExchangeMethodsResponseDto {
  @ApiProperty({ type: [PartnerExchangeMethodDto] })
  data!: PartnerExchangeMethodDto[];
}

export class PartnerCreatePaymentRequestDto {
  @ApiProperty({
    example: "order-1042",
    description: "Уникальный ID заказа партнёра.",
  })
  external_id!: string;

  @ApiProperty({ example: "1500.00", description: "Сумма в RUB." })
  amount!: string;

  @ApiProperty({ example: "RUB", enum: ["RUB"] })
  currency!: "RUB";

  @ApiPropertyOptional({ example: "Оплата заказа 1042" })
  description?: string;

  @ApiPropertyOptional({ example: "buyer@example.com" })
  email?: string;

  @ApiPropertyOptional({
    example: "ru",
    description: "Язык платёжной страницы, если поддерживается провайдером.",
  })
  lang?: string;

  @ApiPropertyOptional({
    example: "https://partner.example/payments/order-1042",
  })
  return_url?: string;
}

export class PartnerPaymentDataDto {
  @ApiProperty({ example: "internal-payment-id" })
  id!: string;

  @ApiProperty({ example: "order-1042" })
  idempotencyKey!: string;

  @ApiProperty({ example: "order-1042" })
  externalId!: string;

  @ApiProperty({ example: "1500.00" })
  amount!: string;

  @ApiProperty({ example: "RUB", enum: ["RUB"] })
  currency!: string;

  @ApiProperty({
    example: "payment_received_with_payer_data",
    description:
      "Статус платежа из общего набора STATUS_EXCHANGE, используемого QR-ботом.",
  })
  status!: string;

  @ApiPropertyOptional({ example: "1" })
  rate!: string | null;

  @ApiPropertyOptional({ example: "RUB" })
  from_currency!: string | null;

  @ApiPropertyOptional({ example: "THB" })
  to_currency!: string | null;

  @ApiPropertyOptional({ example: "5000.00" })
  from_amount!: string | null;

  @ApiPropertyOptional({ example: "1908.40" })
  to_amount!: string | null;

  @ApiPropertyOptional({ example: "Иван Петров" })
  declared_name!: string | null;

  @ApiProperty({ example: "provider-payment-id" })
  providerPaymentId!: string;

  @ApiProperty({ example: "https://provider.example/pay/123" })
  paymentUrl!: string;

  @ApiProperty({ example: "https://provider.example/qr/123" })
  qrUrl!: string;

  @ApiProperty({ example: "https://partner.example/payments/order-1042" })
  returnUrl!: string;

  @ApiProperty({ example: "" })
  error!: string;

  @ApiProperty({ example: "2026-10-22T12:00:00.000Z" })
  createdAt!: string;

  @ApiProperty({ example: "2026-10-22T12:00:00.000Z" })
  updatedAt!: string;
}

export class PartnerPaymentResponseDto {
  @ApiProperty({ type: PartnerPaymentDataDto })
  data!: PartnerPaymentDataDto;
}

export class PartnerPaymentVerificationDecisionDto {
  @ApiProperty({ enum: ["approve", "reject"], example: "approve" })
  @IsIn(["approve", "reject"])
  decision!: "approve" | "reject";

  @ApiProperty({ example: "partner-review-1042" })
  @IsString()
  @MinLength(1)
  decision_id!: string;

  @ApiProperty({ example: "didit-session-id" })
  @IsString()
  @MinLength(1)
  didit_session_id!: string;
}
