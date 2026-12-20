import { ApiProperty, ApiPropertyOptional } from "@nestjs/swagger";

export class PublicProjectConfigResponseDto {
  @ApiProperty({
    example: "https://t.me/ex88_channel",
    description: "Ссылка на публичный канал Telegram.",
  })
  telegramChannelUrl!: string;

  @ApiPropertyOptional({
    example: "https://t.me/ex88_bot",
    nullable: true,
    description: "Ссылка для обмена через Telegram-бота.",
  })
  telegramBotUrl!: string | null;

  @ApiPropertyOptional({
    example: "https://t.me/ex88_bot/ex88?startapp",
    nullable: true,
    description: "Ссылка для запуска Telegram Mini App.",
  })
  telegramMiniAppUrl!: string | null;

  @ApiPropertyOptional({
    example: "https://wa.me/66800123456",
    nullable: true,
    description: "Ссылка для обмена через WhatsApp.",
  })
  whatsappUrl!: string | null;

  @ApiProperty({
    example: "@ex88_support",
    description: "Публичный контакт поддержки в Telegram.",
  })
  supportContactUsername!: string;

  @ApiProperty({
    example: "https://ex88.pro",
    description: "Ссылка " + '"О нас"' + " для Telegram-бота.",
  })
  aboutUrl!: string;

  @ApiProperty({
    example: "Актуальные курсы",
    description: "Подпись ссылки «О нас».",
  })
  aboutLabel!: string;

  @ApiProperty({ example: 0, description: "Минимальная комиссия перевода." })
  transactionMinCommission!: number;

  @ApiProperty({ example: 0, description: "Стоимость AML-проверки кошелька." })
  amlCheckCost!: number;

  @ApiProperty({
    example: "10:00",
    description: "Начало приёма обменов в часовом поясе работы.",
  })
  exchangeWorkStartTime!: string;

  @ApiProperty({
    example: "23:30",
    description: "Окончание приёма обменов в часовом поясе работы.",
  })
  exchangeWorkEndTime!: string;

  @ApiProperty({
    example: "UTC+7",
    description: "Часовой пояс рабочего времени.",
  })
  exchangeWorkTimeZone!: string;

  @ApiProperty({ example: ["08:00", "15:00", "19:00"], type: [String] })
  bitazzaRateUpdateTimes!: string[];

  @ApiProperty({ example: ["06:00", "10:00"], type: [String] })
  cbrRateUpdateTimes!: string[];

  @ApiProperty({ example: ["06:00", "10:00"], type: [String] })
  rapiraRateUpdateTimes!: string[];

  @ApiProperty({ example: ["06:00", "10:00"], type: [String] })
  abcexRateUpdateTimes!: string[];

  @ApiProperty({ example: "CUSTOM", enum: ["CUSTOM", "DAILY", "HOURLY"] })
  cbrRateUpdateSchedule!: string;

  @ApiProperty({ example: "CUSTOM", enum: ["CUSTOM", "DAILY", "HOURLY"] })
  rapiraRateUpdateSchedule!: string;

  @ApiProperty({ example: "CUSTOM", enum: ["CUSTOM", "DAILY", "HOURLY"] })
  abcexRateUpdateSchedule!: string;

  @ApiProperty({ example: "CUSTOM", enum: ["CUSTOM", "DAILY", "HOURLY"] })
  binanceRateUpdateSchedule!: string;

  @ApiProperty({
    example: true,
    description: "Обновлять все источники курсов одной задачей.",
  })
  rateAutoUpdateAllSourcesTogether!: boolean;

  @ApiProperty({
    example: true,
    description: "Включено ли автоматическое обновление курсов.",
  })
  rateAutoUpdateEnabled!: boolean;

  @ApiProperty({ example: "CBR", enum: ["CBR", "RAPIRA", "ABCEX"] })
  rubUsdtRateSource!: string;

  @ApiProperty({ example: "CBR", enum: ["CBR", "RAPIRA", "ABCEX"] })
  rubUsdtPairRateSource!: string;

  @ApiProperty({
    example: "CBR",
    enum: ["CBR", "RAPIRA", "ARBIPAY", "TWO_CAN", "MULTIFLOW", "DOVERKAPAY"],
  })
  rubPaymentProvider!: string;

  @ApiProperty({
    example: "ARBIPAY",
    enum: ["CBR", "RAPIRA", "ARBIPAY", "TWO_CAN", "MULTIFLOW", "DOVERKAPAY"],
    description: "Провайдер QR, созданного администратором.",
  })
  adminQrPaymentProvider!: string;

  @ApiProperty({
    example: "DOVERKAPAY",
    enum: ["CBR", "RAPIRA", "ARBIPAY", "TWO_CAN", "MULTIFLOW", "DOVERKAPAY"],
    description: "Провайдер QR менеджера, продавца и пользователя Mini App.",
  })
  staffQrPaymentProvider!: string;

  @ApiProperty({
    example: false,
    description:
      "Использовать тестовый API-ключ MultiFlow для новых QR-платежей.",
  })
  multiflowTestMode!: boolean;

  @ApiProperty({
    example:
      "Укажите номер телефона, с которого будет произведена оплата по QR.",
    description: "Текст для ввода телефона при оплате QR через 2can.",
  })
  twoCanPhoneNewText!: string;

  @ApiProperty({
    example:
      "Проверьте номер телефона: он должен совпадать с номером плательщика.",
    description:
      "Текст проверки сохраненного телефона при оплате QR через 2can.",
  })
  twoCanPhoneSavedText!: string;

  @ApiProperty({ example: 5 })
  cbrCostMarkupPercent!: number;

  @ApiProperty({ example: 3 })
  rapiraCostMarkupPercent!: number;

  @ApiProperty({ example: 3 })
  abcexCostMarkupPercent!: number;

  @ApiProperty({ example: 2 })
  cbrMarginPercent!: number;

  @ApiProperty({ example: 2 })
  rapiraMarginPercent!: number;

  @ApiProperty({ example: 2 })
  abcexMarginPercent!: number;

  @ApiProperty({ example: 5 })
  cbrPairCostMarkupPercent!: number;

  @ApiProperty({ example: 3 })
  rapiraPairCostMarkupPercent!: number;

  @ApiProperty({ example: 3 })
  abcexPairCostMarkupPercent!: number;

  @ApiProperty({ example: 2 })
  cbrPairMarginPercent!: number;

  @ApiProperty({ example: 2 })
  rapiraPairMarginPercent!: number;

  @ApiProperty({ example: 2 })
  abcexPairMarginPercent!: number;

  @ApiProperty({ example: 0.25 })
  binanceCostMarkupPercent!: number;

  @ApiProperty({ example: 2 })
  binanceMarginPercent!: number;

  @ApiProperty({ example: 4 })
  vexoMarginPercent!: number;

  @ApiProperty({ example: 15 })
  reverseDiscountPercent!: number;

  @ApiProperty({ example: 0.03 })
  rubThbMethodDelta!: number;

  @ApiProperty({ example: -0.3 })
  usdThbMethodDelta!: number;
}
