import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";
import { IsIn, IsString, MinLength } from "class-validator";
import { CalculateExchangeDto } from "src/exchange/dto/exchange.dto";

export class PartnerCalculateExchangeRequestDto extends CalculateExchangeDto {}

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

  @ApiProperty({ example: "2.62" })
  rateFromAmount!: string;

  @ApiProperty({ example: "1" })
  rateToAmount!: string;

  @ApiProperty({ example: "rate-range-id" })
  rateId!: string;

  @ApiProperty({ example: "receive-atm" })
  receiveMethodId!: string;

  @ApiProperty({ example: 1000 })
  exchangeMinAmount!: number;

  @ApiProperty({ example: true })
  rounded!: boolean;

  @ApiProperty({ example: 100 })
  roundingStep!: number;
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

  @ApiPropertyOptional({
    example: "RUB",
    enum: ["RUB"],
    description: "Необязательно; при отсутствии используется RUB.",
  })
  currency?: "RUB";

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
    enum: [
      "in_progress",
      "wait_bank",
      "ok",
      "hold",
      "payment_received_no_payer_data",
      "payment_received_with_payer_data",
      "canceled",
      "error_antifraud",
      "error_bank",
      "refund_requested",
      "refunded",
      "error_init",
      "timeout",
    ],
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

  @ApiPropertyOptional({
    example: "100.00",
    description:
      "Сумма, которую вернул платёжный провайдер после оплаты; необязательна.",
  })
  response_amount!: number | null;

  @ApiPropertyOptional({
    example: "USDT",
    description: "Валюта суммы из ответа платёжного провайдера; необязательна.",
  })
  response_currency!: string | null;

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

export class PartnerPaymentDecisionDto {
  @ApiProperty({ enum: ["approve", "reject"], example: "approve" })
  @IsIn(["approve", "reject"])
  decision!: "approve" | "reject";

  @ApiProperty({ example: "partner-review-1042" })
  @IsString()
  @MinLength(1)
  decision_id!: string;

  @ApiProperty({
    example: "customer-78421",
    description: "Постоянный ID клиента в системе партнёра.",
  })
  @IsString()
  @MinLength(1)
  external_user_id!: string;
}
