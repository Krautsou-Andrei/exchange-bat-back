import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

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
    example: "wait",
    enum: ["wait", "paid", "canceled", "refunded", "error"],
  })
  status!: string;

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
