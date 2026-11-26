import { Injectable } from "@nestjs/common";
import {
  START_VERIFY,
  STATUS_EXCHANGE,
  STATUS_VERIFY,
  User,
} from "@prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import {
  DEFAULT_TELEGRAM_MESSAGE_TEMPLATES,
  TEXT_STATUS_PAYMENT,
  TEXT_STATUS_PAYOUT,
} from "src/shared/constants/telegram-messages";
import { TELEGRAM_MESSAGE_CATALOG } from "src/shared/texts/telegram-catalog";
import { getStatusLabel } from "src/shared/constants/status-labels";
import {
  DEFAULT_ABOUT_LABEL,
  DEFAULT_ABOUT_URL,
  DEFAULT_SUPPORT_CONTACT_USERNAME,
  DEFAULT_TELEGRAM_CHANNEL_URL,
} from "src/shared/constants/project-config";

type TemplateVariables = Record<string, string | number | undefined | null>;
export type TelegramLanguage = "ru" | "en" | "th" | "zh";

@Injectable()
export class TelegramMessageService {
  constructor(private readonly prisma: PrismaService) {}

  normalizeLanguage(language?: string): TelegramLanguage {
    const normalizedLanguage = language?.split("-")[0]?.toLowerCase();

    return normalizedLanguage === "en" ||
      normalizedLanguage === "th" ||
      normalizedLanguage === "zh"
      ? normalizedLanguage
      : "ru";
  }

  async ensureDefaultMessages() {
    const defaults = TELEGRAM_MESSAGE_CATALOG;
    const catalogVersionKey = "__BACKEND_CATALOG_VERSION_20260703_1__";
    const languageTemplateVersionKey =
      "__LANGUAGE_TEMPLATES_VERSION_20260712_1__";
    const exchangeRatesTemplateVersionKey =
      "__EXCHANGE_RATES_TEMPLATE_VERSION_20260716_1__";
    const exchangeCreatedAdminTemplateVersionKey =
      "__EXCHANGE_CREATED_ADMIN_TEMPLATE_VERSION_20261023_1__";
    const paymentStatusTemplateVersionKey =
      "__PAYMENT_STATUS_TEMPLATE_VERSION_20261122_1__";
    const manualReviewPendingTemplateVersionKey =
      "__MANUAL_REVIEW_PENDING_TEMPLATE_VERSION_20261122_2__";
    const manualReviewRequiredTemplateVersionKey =
      "__MANUAL_REVIEW_REQUIRED_TEMPLATE_VERSION_20261125_1__";
    const manualReviewConfirmedTemplateVersionKey =
      "__MANUAL_REVIEW_CONFIRMED_TEMPLATE_VERSION_20261126_1__";

    await this.prisma.telegramMessage.createMany({
      data: defaults.map((value) => ({
        key: value.key,
        text: value.text,
        textEn: value.textEn || value.text,
        textTh: value.textTh || value.text,
        textZh: value.textZh || value.text,
        label: value.label,
      })),
      skipDuplicates: true,
    });

    const catalogVersion = await this.prisma.telegramMessage.findUnique({
      where: { key: catalogVersionKey },
      select: { key: true },
    });

    if (!catalogVersion) {
      await this.prisma.$transaction([
        ...defaults.map((value) =>
          this.prisma.telegramMessage.update({
            where: { key: value.key },
            data: {
              label: value.label,
              text: value.text,
              textEn: value.textEn || value.text,
              textTh: value.textTh || value.text,
              textZh: value.textZh || value.text,
            },
          }),
        ),
        this.prisma.telegramMessage.upsert({
          where: { key: catalogVersionKey },
          create: {
            key: catalogVersionKey,
            label: "Backend catalog version",
            text: "2026-07-03.1",
          },
          update: {},
        }),
      ]);
    }

    const workTimeVersionKey = "__WORK_TIME_TEMPLATES_VERSION_20260704_1__";
    const workTimeTemplateKeys = [
      "ABOUT_MESSAGE",
      "SUPPORT_WORKING_HOURS_OFFLINE",
      "EXCHANGE_CREATED_USER_OFF_HOURS",
      "TRANSACTION_CREATED_USER_OFF_HOURS",
      "SUPPORT_ADMIN_OFFHOURS_EXCHANGE_NOTICE",
      "SUPPORT_ADMIN_OFFHOURS_TRANSACTION_NOTICE",
    ];
    const workTimeVersion = await this.prisma.telegramMessage.findUnique({
      where: { key: workTimeVersionKey },
      select: { key: true },
    });

    if (!workTimeVersion) {
      const workTimeTemplates = defaults.filter((value) =>
        workTimeTemplateKeys.includes(value.key),
      );

      await this.prisma.$transaction([
        ...workTimeTemplates.map((value) =>
          this.prisma.telegramMessage.update({
            where: { key: value.key },
            data: {
              label: value.label,
              text: value.text,
              textEn: value.textEn || value.text,
              textTh: value.textTh || value.text,
              textZh: value.textZh || value.text,
            },
          }),
        ),
        this.prisma.telegramMessage.upsert({
          where: { key: workTimeVersionKey },
          create: {
            key: workTimeVersionKey,
            label: "Work time templates version",
            text: "2026-07-04.1",
          },
          update: {},
        }),
      ]);
    }

    const statisticsVersionKey = "__STATISTICS_TEMPLATE_VERSION_20260704_1__";
    const statisticsVersion = await this.prisma.telegramMessage.findUnique({
      where: { key: statisticsVersionKey },
      select: { key: true },
    });

    if (!statisticsVersion) {
      const statisticsTemplate = defaults.find(
        (value) => value.key === "ADMIN_STATS_REPORT",
      );

      if (statisticsTemplate) {
        await this.prisma.$transaction([
          this.prisma.telegramMessage.update({
            where: { key: statisticsTemplate.key },
            data: {
              label: statisticsTemplate.label,
              text: statisticsTemplate.text,
              textEn: statisticsTemplate.textEn || statisticsTemplate.text,
              textTh: statisticsTemplate.textTh || statisticsTemplate.text,
              textZh: statisticsTemplate.textZh || statisticsTemplate.text,
            },
          }),
          this.prisma.telegramMessage.create({
            data: {
              key: statisticsVersionKey,
              label: "Statistics template version",
              text: "2026-07-04.1",
            },
          }),
        ]);
      }
    }

    await Promise.all(
      defaults.flatMap((value) => [
        this.prisma.telegramMessage.updateMany({
          where: { key: value.key, text: "" },
          data: { text: value.text },
        }),
        this.prisma.telegramMessage.updateMany({
          where: { key: value.key, OR: [{ textEn: null }, { textEn: "" }] },
          data: { textEn: value.textEn || value.text },
        }),
        this.prisma.telegramMessage.updateMany({
          where: { key: value.key, OR: [{ textTh: null }, { textTh: "" }] },
          data: { textTh: value.textTh || value.text },
        }),
        this.prisma.telegramMessage.updateMany({
          where: { key: value.key, OR: [{ textZh: null }, { textZh: "" }] },
          data: { textZh: value.textZh || value.text },
        }),
        this.prisma.telegramMessage.updateMany({
          where: { key: value.key, OR: [{ label: null }, { label: "" }] },
          data: { label: value.label },
        }),
      ]),
    );

    await this.seedLanguageTemplatesOnce(defaults, languageTemplateVersionKey);
    await this.seedExchangeRatesTemplateOnce(
      defaults,
      exchangeRatesTemplateVersionKey,
    );
    await this.seedExchangeCreatedAdminPayoutMethodOnce(
      defaults,
      exchangeCreatedAdminTemplateVersionKey,
    );
    await this.seedPaymentStatusTemplateOnce(
      defaults,
      paymentStatusTemplateVersionKey,
    );
    await this.seedManualReviewPendingTemplateOnce(
      defaults,
      manualReviewPendingTemplateVersionKey,
    );
    await this.seedManualReviewRequiredTemplateOnce(
      defaults,
      manualReviewRequiredTemplateVersionKey,
    );
    await this.seedManualReviewConfirmedTemplateOnce(
      defaults,
      manualReviewConfirmedTemplateVersionKey,
    );
    await this.updateLegacyExternalPaymentReviewTemplate(defaults);
    await this.seedOfflineCashTemplatesOnce(defaults);
  }

  private async updateLegacyExternalPaymentReviewTemplate(
    defaults: typeof TELEGRAM_MESSAGE_CATALOG,
  ) {
    const template = defaults.find(
      (value) => value.key === "EXTERNAL_PAYMENT_KYC_REVIEW_REQUIRED",
    );
    if (!template) return;

    const legacyText =
      "<b>Требуется проверка внешнего платежа</b>\n\nПлатёж: <code>{{paymentId}}</code>\nСумма: <b>{{amount}}</b>\nФИО плательщика: <b>{{payerName}}</b>\nФИО из Didit: <b>{{diditName}}</b>\nСтатус Didit: <b>{{diditStatus}}</b>\n\nВнешняя проверка отклонила платёж. Подтвердите платёж только после сверки данных клиента.";
    const fields = ["text", "textEn", "textTh", "textZh"] as const;

    await Promise.all([
      ...fields.map((field) =>
        this.prisma.telegramMessage.updateMany({
          where: { key: template.key, [field]: legacyText },
          data: { [field]: template[field] || template.text },
        }),
      ),
      this.prisma.telegramMessage.updateMany({
        where: {
          key: template.key,
          label: "Внешний платёж: требуется решение администратора по KYC",
        },
        data: { label: template.label },
      }),
    ]);
  }

  private async seedPaymentStatusTemplateOnce(
    defaults: typeof TELEGRAM_MESSAGE_CATALOG,
    versionKey: string,
  ) {
    const version = await this.prisma.telegramMessage.findUnique({
      where: { key: versionKey },
      select: { key: true },
    });
    if (version) return;

    const template = defaults.find(
      (value) => value.key === "UPDATE_ADMIN_MESSAGE_PAYMENT",
    );
    if (!template) return;

    const current = await this.prisma.telegramMessage.findUnique({
      where: { key: template.key },
    });
    const addPaymentStatusLines = (
      text: string | null | undefined,
      fallback: string | undefined,
      receiveLine: string,
      exchangeLine: string,
    ) => {
      const value = text || fallback || "";
      const userLine = "Пользователь: {{userName}}";
      const withReceive = value.includes("{{toAmount}}")
        ? value
        : value.includes(userLine)
          ? value.replace(userLine, `${receiveLine}\n${userLine}`)
          : `${value.trimEnd()}\n${receiveLine}`;

      return withReceive.includes("{{exchangeId}}")
        ? withReceive
        : `${withReceive.trimEnd()}\n${exchangeLine}`;
    };

    await this.prisma.$transaction([
      this.prisma.telegramMessage.update({
        where: { key: template.key },
        data: {
          label: current?.label || template.label,
          text: addPaymentStatusLines(
            current?.text,
            template.text,
            "Получает: {{toAmount}} {{toCurrency}}",
            "Сделка: <code>{{exchangeId}}</code>",
          ),
          textEn: addPaymentStatusLines(
            current?.textEn,
            template.textEn,
            "Receives: {{toAmount}} {{toCurrency}}",
            "Exchange: <code>{{exchangeId}}</code>",
          ),
          textTh: addPaymentStatusLines(
            current?.textTh,
            template.textTh,
            "ได้รับ: {{toAmount}} {{toCurrency}}",
            "รายการแลกเปลี่ยน: <code>{{exchangeId}}</code>",
          ),
          textZh: addPaymentStatusLines(
            current?.textZh,
            template.textZh,
            "获得: {{toAmount}} {{toCurrency}}",
            "交易: <code>{{exchangeId}}</code>",
          ),
        },
      }),
      this.prisma.telegramMessage.create({
        data: {
          key: versionKey,
          label: "Payment status template version",
          text: "2026-11-22.1",
        },
      }),
    ]);
  }

  private async seedManualReviewPendingTemplateOnce(
    defaults: typeof TELEGRAM_MESSAGE_CATALOG,
    versionKey: string,
  ) {
    const version = await this.prisma.telegramMessage.findUnique({
      where: { key: versionKey },
      select: { key: true },
    });
    if (version) return;

    const template = defaults.find(
      (value) => value.key === "PAYMENT_MANUAL_REVIEW_BANK_DATA_PENDING",
    );
    if (!template) return;

    const legacyText =
      "<b>Платёж получен</b>\n\nПровайдер: <b>{{provider}}</b>\nПлатёж: <code>{{paymentId}}</code>\nСумма: <b>{{amount}}</b>\nФИО, для которого создан QR: <b>{{expectedPayerName}}</b>\nФИО плательщика: <b>{{payerName}}</b>\nТелефон плательщика: <b>{{payerPhone}}</b>\n\nЗавершить платёж можно будет только после проверки данных банком. Это занимает 30-60 секунд, ожидайте обновления.\n\nНесовпадение данных плательщика и верифицированного пользователя ведёт к возврату платежа отправителю и штрафу.";
    const fields = ["text", "textEn", "textTh", "textZh"] as const;
    const addMissingPaymentDetails = (value: string) => {
      let result = value;
      if (!result.includes("{{exchangeId}}")) {
        result = result.replace(
          "Платёж: <code>{{paymentId}}</code>",
          "Платёж: <code>{{paymentId}}</code>\nID сделки: <code>{{exchangeId}}</code>",
        );
      }
      if (!result.includes("{{toAmount}}")) {
        result = result.replace(
          "Сумма: <b>{{amount}}</b>",
          "Сумма: <b>{{amount}}</b>\nПолучает: <b>{{toAmount}} {{toCurrency}}</b>",
        );
      }
      if (!result.includes("Оплата находится в стадии обработки")) {
        result = result.replace(
          "\n\nНе завершайте сделку сейчас",
          "\n\nОплата находится в стадии обработки на стороне банка.\n\nНе завершайте сделку сейчас",
        );
      }
      return result;
    };
    const updateText = (
      current: string | null | undefined,
      fallback: string | undefined,
    ) => {
      const value = current || fallback || template.text;
      return value === legacyText
        ? fallback || template.text
        : addMissingPaymentDetails(value);
    };

    const current = await this.prisma.telegramMessage.findUnique({
      where: { key: template.key },
      select: {
        text: true,
        textEn: true,
        textTh: true,
        textZh: true,
      },
    });

    await this.prisma.$transaction([
      ...fields.map((field) =>
        this.prisma.telegramMessage.updateMany({
          where: { key: template.key, [field]: current?.[field] || null },
          data: {
            [field]: updateText(
              current?.[field],
              template[field] || template.text,
            ),
          },
        }),
      ),
      this.prisma.telegramMessage.updateMany({
        where: {
          key: template.key,
          label: {
            in: [
              "Платёж: получен, ожидается проверка данных банка",
              "Платёж: данные плательщика ещё не получены от банка",
            ],
          },
        },
        data: { label: template.label },
      }),
      this.prisma.telegramMessage.create({
        data: {
          key: versionKey,
          label: "Manual review pending template version",
          text: "2026-11-22.2",
        },
      }),
    ]);
  }

  private async seedManualReviewRequiredTemplateOnce(
    defaults: typeof TELEGRAM_MESSAGE_CATALOG,
    versionKey: string,
  ) {
    const version = await this.prisma.telegramMessage.findUnique({
      where: { key: versionKey },
      select: { key: true },
    });
    if (version) return;

    const template = defaults.find(
      (value) => value.key === "PAYMENT_MANUAL_REVIEW_REQUIRED",
    );
    if (!template) return;

    const current = await this.prisma.telegramMessage.findUnique({
      where: { key: template.key },
      select: { text: true, textEn: true, textTh: true, textZh: true },
    });
    const addReceiveAmount = (
      value: string | null | undefined,
      fallback: string | undefined,
      receiveLine: string,
    ) => {
      const text = value || fallback || template.text;
      const withFromLabel = text.replace(
        "Сумма: <b>{{amount}}</b>",
        "Сумма отдачи: <b>{{amount}}</b>",
      );
      if (withFromLabel.includes("{{toAmount}}")) return withFromLabel;
      if (withFromLabel.includes("{{amount}}")) {
        return withFromLabel.replace(
          "{{amount}}</b>",
          `{{amount}}</b>\\n${receiveLine}`,
        );
      }
      return `${withFromLabel.trimEnd()}\\n${receiveLine}`;
    };

    await this.prisma.$transaction([
      this.prisma.telegramMessage.update({
        where: { key: template.key },
        data: {
          text: addReceiveAmount(
            current?.text,
            template.text,
            "Сумма получения: <b>{{toAmount}} {{toCurrency}}</b>",
          ),
          textEn: addReceiveAmount(
            current?.textEn,
            template.textEn,
            "Receive amount: <b>{{toAmount}} {{toCurrency}}</b>",
          ),
          textTh: addReceiveAmount(
            current?.textTh,
            template.textTh,
            "จำนวนที่ได้รับ: <b>{{toAmount}} {{toCurrency}}</b>",
          ),
          textZh: addReceiveAmount(
            current?.textZh,
            template.textZh,
            "收款金额: <b>{{toAmount}} {{toCurrency}}</b>",
          ),
        },
      }),
      this.prisma.telegramMessage.create({
        data: {
          key: versionKey,
          label: "Manual review required template version",
          text: "2026-11-25.1",
        },
      }),
    ]);
  }

  private async seedManualReviewConfirmedTemplateOnce(
    defaults: typeof TELEGRAM_MESSAGE_CATALOG,
    versionKey: string,
  ) {
    const version = await this.prisma.telegramMessage.findUnique({
      where: { key: versionKey },
      select: { key: true },
    });
    if (version) return;

    const template = defaults.find(
      (value) => value.key === "PAYMENT_MANUAL_REVIEW_CONFIRMED_IN_CHAT",
    );
    if (!template) return;

    const current = await this.prisma.telegramMessage.findUnique({
      where: { key: template.key },
      select: { text: true, textEn: true, textTh: true, textZh: true },
    });
    const addAmounts = (
      value: string | null | undefined,
      fallback: string | undefined,
      receiveLine: string,
    ) => {
      const text = value || fallback || template.text;
      const withFromLabel = text.replace(
        "Сумма: <b>{{amount}}</b>",
        "Сумма отдачи: <b>{{amount}}</b>",
      );
      if (withFromLabel.includes("{{toAmount}}")) return withFromLabel;
      if (withFromLabel.includes("{{amount}}")) {
        return withFromLabel.replace(
          "{{amount}}</b>",
          `{{amount}}</b>\\n${receiveLine}`,
        );
      }
      return `${withFromLabel.trimEnd()}\\n${receiveLine}`;
    };

    await this.prisma.$transaction([
      this.prisma.telegramMessage.update({
        where: { key: template.key },
        data: {
          text: addAmounts(
            current?.text,
            template.text,
            "Сумма получения: <b>{{toAmount}} {{toCurrency}}</b>",
          ),
          textEn: addAmounts(
            current?.textEn,
            template.textEn,
            "Receive amount: <b>{{toAmount}} {{toCurrency}}</b>",
          ),
          textTh: addAmounts(
            current?.textTh,
            template.textTh,
            "จำนวนที่ได้รับ: <b>{{toAmount}} {{toCurrency}}</b>",
          ),
          textZh: addAmounts(
            current?.textZh,
            template.textZh,
            "收款金额: <b>{{toAmount}} {{toCurrency}}</b>",
          ),
        },
      }),
      this.prisma.telegramMessage.create({
        data: {
          key: versionKey,
          label: "Manual review confirmed template version",
          text: "2026-11-26.1",
        },
      }),
    ]);
  }

  private async seedOfflineCashTemplatesOnce(
    defaults: typeof TELEGRAM_MESSAGE_CATALOG,
  ) {
    const versionKey = "__OFFLINE_CASH_TEMPLATES_VERSION_20261111_2__";
    const version = await this.prisma.telegramMessage.findUnique({
      where: { key: versionKey },
      select: { key: true },
    });
    if (version) return;

    const notAssignedTemplate = defaults.find(
      (value) => value.key === "OFFLINE_CASH_NOT_ASSIGNED",
    );
    const discrepancyTemplate = defaults.find(
      (value) => value.key === "OFFLINE_CASH_SHIFT_DISCREPANCY",
    );
    const adminDiscrepancyTemplate = defaults.find(
      (value) => value.key === "OFFLINE_CASH_ADMIN_CLOSE_DISCREPANCY",
    );
    const retryTemplate = defaults.find(
      (value) => value.key === "OFFLINE_CASH_CLOSE_RETRY_AVAILABLE",
    );
    if (
      !notAssignedTemplate ||
      !discrepancyTemplate ||
      !adminDiscrepancyTemplate ||
      !retryTemplate
    ) {
      return;
    }

    await this.prisma.$transaction([
      this.prisma.telegramMessage.updateMany({
        where: {
          key: notAssignedTemplate.key,
          text: "Вам не назначена активная касса. Обратитесь к администратору.",
        },
        data: {
          text: notAssignedTemplate.text,
          label: notAssignedTemplate.label,
        },
      }),
      this.prisma.telegramMessage.updateMany({
        where: {
          key: discrepancyTemplate.key,
          text: "Остатки не совпали. Смена не закрыта. Обратитесь к администратору для решения расхождения.",
        },
        data: {
          text: discrepancyTemplate.text,
          label: discrepancyTemplate.label,
        },
      }),
      this.prisma.telegramMessage.updateMany({
        where: {
          key: adminDiscrepancyTemplate.key,
          text: "<b>Остатки не совпали</b>\n\nКасса: <b>{{deskTitle}}</b>\n\n{{balances}}\n\nВыберите действие.",
        },
        data: {
          text: adminDiscrepancyTemplate.text,
          label: adminDiscrepancyTemplate.label,
        },
      }),
      this.prisma.telegramMessage.updateMany({
        where: {
          key: retryTemplate.key,
          text: "Остатки кассы обновлены. Можно повторить закрытие смены.\n\n{{balances}}",
        },
        data: {
          text: retryTemplate.text,
          label: retryTemplate.label,
        },
      }),
      this.prisma.telegramMessage.upsert({
        where: { key: versionKey },
        create: {
          key: versionKey,
          label: "Offline cash templates version",
          text: "2026-11-11.2",
        },
        update: {},
      }),
    ]);
  }

  private async seedLanguageTemplatesOnce(
    defaults: typeof TELEGRAM_MESSAGE_CATALOG,
    versionKey: string,
  ) {
    const version = await this.prisma.telegramMessage.findUnique({
      where: { key: versionKey },
      select: { key: true },
    });

    if (version) {
      return;
    }

    const languageTemplateKeys = [
      "LANGUAGE_SELECT",
      "LANGUAGE_CHANGED_RU",
      "LANGUAGE_CHANGED_EN",
      "LANGUAGE_CHANGED_TH",
      "MENU_BUTTON_LANGUAGE",
    ];
    const templatesToSeed = defaults.filter((value) =>
      languageTemplateKeys.includes(value.key),
    );

    await this.prisma.$transaction([
      ...templatesToSeed.map((value) =>
        this.prisma.telegramMessage.update({
          where: { key: value.key },
          data: {
            label: value.label,
            text: value.text,
            textEn: value.textEn || value.text,
            textTh: value.textTh || value.text,
            textZh: value.textZh || value.text,
          },
        }),
      ),
      this.prisma.telegramMessage.create({
        data: {
          key: versionKey,
          label: "Language templates version",
          text: "2026-07-12.1",
        },
      }),
    ]);
  }

  private async seedExchangeRatesTemplateOnce(
    defaults: typeof TELEGRAM_MESSAGE_CATALOG,
    versionKey: string,
  ) {
    const version = await this.prisma.telegramMessage.findUnique({
      where: { key: versionKey },
      select: { key: true },
    });

    if (version) {
      return;
    }

    const template = defaults.find(
      (value) => value.key === "EXCHANGE_RATES_MESSAGE",
    );

    if (!template) {
      return;
    }

    await this.prisma.$transaction([
      this.prisma.telegramMessage.update({
        where: { key: template.key },
        data: {
          label: template.label,
          text: template.text,
          textEn: template.textEn || template.text,
          textTh: template.textTh || template.text,
          textZh: template.textZh || template.text,
        },
      }),
      this.prisma.telegramMessage.create({
        data: {
          key: versionKey,
          label: "Exchange rates template version",
          text: "2026-07-15.1",
        },
      }),
    ]);
  }

  private async seedExchangeCreatedAdminPayoutMethodOnce(
    defaults: typeof TELEGRAM_MESSAGE_CATALOG,
    versionKey: string,
  ) {
    const version = await this.prisma.telegramMessage.findUnique({
      where: { key: versionKey },
      select: { key: true },
    });

    if (version) {
      return;
    }

    const template = defaults.find(
      (value) => value.key === "EXCHANGE_CREATED_ADMIN",
    );

    if (!template) {
      return;
    }

    const current = await this.prisma.telegramMessage.findUnique({
      where: { key: template.key },
    });
    const addLine = (
      text: string | null | undefined,
      fallback: string | undefined,
      line: string,
      afterLine: string,
    ) => {
      const value = text || fallback || "";

      if (value.includes(line)) {
        return value;
      }

      if (
        line.includes("{{payoutMethod}}") &&
        value.includes("{{payoutMethod}}")
      ) {
        return value;
      }

      if (value.includes(afterLine)) {
        return value.replace(afterLine, `${afterLine}\n${line}`);
      }

      return `${value.trimEnd()}\n${line}`;
    };

    await this.prisma.$transaction([
      this.prisma.telegramMessage.update({
        where: { key: template.key },
        data: {
          label: current?.label || template.label,
          text: addLine(
            addLine(
              current?.text,
              template.text,
              "Внутренний ID пользователя: <code>{{userId}}</code>",
              "Пользователь: {{userName}}",
            ),
            template.text,
            "Метод выплаты: {{payoutMethod}}",
            "Метод оплаты: {{paymentMethod}}",
          ),
          textEn: addLine(
            addLine(
              current?.textEn,
              template.textEn,
              "Internal user ID: <code>{{userId}}</code>",
              "User: {{userName}}",
            ),
            template.textEn,
            "Payout method: {{payoutMethod}}",
            "Payment method: {{paymentMethod}}",
          ),
          textTh: addLine(
            addLine(
              current?.textTh,
              template.textTh,
              "รหัสผู้ใช้ภายใน: <code>{{userId}}</code>",
              "ผู้ใช้: {{userName}}",
            ),
            template.textTh,
            "วิธีรับเงิน: {{payoutMethod}}",
            "วิธีชำระเงิน: {{paymentMethod}}",
          ),
          textZh: addLine(
            addLine(
              current?.textZh,
              template.textZh,
              "用户内部 ID: <code>{{userId}}</code>",
              "用户: {{userName}}",
            ),
            template.textZh,
            "收款方式: {{payoutMethod}}",
            "付款方式: {{paymentMethod}}",
          ),
        },
      }),
      this.prisma.telegramMessage.create({
        data: {
          key: versionKey,
          label: "Exchange created admin template version",
          text: new Date().toISOString(),
        },
      }),
    ]);
  }

  async getMessagesList(
    page = 1,
    limit = 10,
    params?: { key?: string; search?: string },
  ) {
    await this.ensureDefaultMessages();

    const safeLimit = Math.max(limit, 1);
    const skip = Math.max(page - 1, 0) * safeLimit;
    const search = params?.search?.trim();
    const filters = [
      ...(params?.key
        ? [{ key: { contains: params.key, mode: "insensitive" as const } }]
        : []),
      ...(search
        ? [
            {
              OR: [
                { key: { contains: search, mode: "insensitive" as const } },
                { label: { contains: search, mode: "insensitive" as const } },
                { text: { contains: search, mode: "insensitive" as const } },
                { textEn: { contains: search, mode: "insensitive" as const } },
                { textTh: { contains: search, mode: "insensitive" as const } },
                { textZh: { contains: search, mode: "insensitive" as const } },
              ],
            },
          ]
        : []),
    ];
    const where = filters.length
      ? {
          AND: [
            {
              key: {
                notIn: [
                  "__BACKEND_CATALOG_VERSION_20260703_1__",
                  "__WORK_TIME_TEMPLATES_VERSION_20260704_1__",
                  "__STATISTICS_TEMPLATE_VERSION_20260704_1__",
                  "__LANGUAGE_BUTTONS_VERSION_20260712_1__",
                  "__LANGUAGE_TEMPLATES_VERSION_20260712_1__",
                  "__EXCHANGE_RATES_TEMPLATE_VERSION_20260715_1__",
                  "__EXCHANGE_RATES_TEMPLATE_VERSION_20260716_1__",
                ],
              },
            },
            ...filters,
          ],
        }
      : {
          key: {
            notIn: [
              "__BACKEND_CATALOG_VERSION_20260703_1__",
              "__WORK_TIME_TEMPLATES_VERSION_20260704_1__",
              "__STATISTICS_TEMPLATE_VERSION_20260704_1__",
              "__LANGUAGE_BUTTONS_VERSION_20260712_1__",
              "__LANGUAGE_TEMPLATES_VERSION_20260712_1__",
              "__EXCHANGE_RATES_TEMPLATE_VERSION_20260715_1__",
              "__EXCHANGE_RATES_TEMPLATE_VERSION_20260716_1__",
            ],
          },
        };
    const [data, total] = await Promise.all([
      this.prisma.telegramMessage.findMany({
        where,
        skip,
        take: safeLimit,
        orderBy: { key: "asc" },
      }),
      this.prisma.telegramMessage.count({ where }),
    ]);

    return { data, total };
  }

  async getTemplateLabel(key: string, fallback: string) {
    const message = await this.prisma.telegramMessage
      .findUnique({ where: { key }, select: { label: true } })
      .catch(() => null);

    return message?.label?.trim() || fallback;
  }

  async getMessageByKey(key: string) {
    await this.ensureDefaultMessages();

    return this.prisma.telegramMessage.findUniqueOrThrow({ where: { key } });
  }

  async updateMessage(
    key: string,
    dto: {
      text: string;
      textEn?: string;
      textTh?: string;
      textZh?: string;
      label?: string;
    },
  ) {
    return this.prisma.telegramMessage.update({
      where: { key },
      data: {
        text: dto.text,
        textEn: dto.textEn,
        textTh: dto.textTh,
        textZh: dto.textZh,
        label: dto.label,
      },
    });
  }

  async createMessage(dto: {
    key: string;
    text: string;
    textEn?: string;
    textTh?: string;
    textZh?: string;
    label?: string;
  }) {
    return this.prisma.telegramMessage.create({
      data: dto,
    });
  }

  async deleteMessage(key: string) {
    await this.prisma.telegramMessage.delete({ where: { key } });

    return { id: key, key };
  }

  async welcomeMessage(language?: string) {
    return this.render("WELCOME_MESSAGE", {}, language);
  }

  async startMessage(language?: string) {
    return this.render("START_MESSAGE", {}, language);
  }

  async botShortDescription(language?: string) {
    return this.render("BOT_SHORT_DESCRIPTION", {}, language);
  }

  async menuActionComingSoon(language?: string) {
    return this.render("TELEGRAM_MENU_ACTION_COMING_SOON", {}, language);
  }

  async authMobileRequestContact(language?: string) {
    return this.render("AUTH_MOBILE_REQUEST_CONTACT", {}, language);
  }

  async authMobileSessionExpired(language?: string) {
    return this.render("AUTH_MOBILE_SESSION_EXPIRED", {}, language);
  }

  async authMobilePhoneMismatch(language?: string) {
    return this.render("AUTH_MOBILE_PHONE_MISMATCH", {}, language);
  }

  async authMobileSuccess(language?: string) {
    return this.render("AUTH_MOBILE_SUCCESS", {}, language);
  }

  async authMobileReturnToApp(language?: string) {
    return this.render("AUTH_MOBILE_RETURN_TO_APP", {}, language);
  }

  async authMobileFailed(language?: string) {
    return this.render("AUTH_MOBILE_FAILED", {}, language);
  }

  async updateUserMessageVerification(status: START_VERIFY, language?: string) {
    if (status === START_VERIFY.SUCCESS) {
      return this.render(
        "UPDATE_USER_MESSAGE_VERIFICATION_SUCCESS",
        {},
        language,
      );
    }

    if (status === START_VERIFY.FAILED) {
      return this.render(
        "UPDATE_USER_MESSAGE_VERIFICATION_FAILED",
        {},
        language,
      );
    }

    return "";
  }

  async updateAdminMessageVerification(status: START_VERIFY, user?: User) {
    const username = user?.username || user?.id || "";

    if (status === START_VERIFY.START) {
      return this.render("UPDATE_ADMIN_MESSAGE_VERIFICATION_START", {
        username,
      });
    }

    if (status === START_VERIFY.FAILED) {
      return this.render("UPDATE_ADMIN_MESSAGE_VERIFICATION_FAILED", {
        username,
      });
    }

    if (status === START_VERIFY.SUCCESS) {
      return this.render("UPDATE_ADMIN_MESSAGE_VERIFICATION_SUCCESS", {
        username,
      });
    }

    return "";
  }

  async updateUserMessagePayment(
    amount: string,
    status: STATUS_EXCHANGE,
    language?: string,
  ) {
    return this.render(
      "UPDATE_USER_MESSAGE_PAYMENT",
      {
        amount,
        statusText: await this.getPaymentStatusText(status, language),
      },
      language,
    );
  }

  async updateAdminMessagePayment(
    amount: string,
    status: STATUS_EXCHANGE,
    user?: Pick<
      User,
      "id" | "username" | "telegramId" | "firstName" | "lastName"
    > | null,
    language?: string,
    toAmount?: string,
    toCurrency?: string,
    exchangeId?: string | null,
  ) {
    return this.render(
      "UPDATE_ADMIN_MESSAGE_PAYMENT",
      {
        amount,
        exchangeId: exchangeId || "не указан",
        toAmount: toAmount || "не указано",
        toCurrency: toCurrency || "",
        statusText: await this.getPaymentStatusText(status, language),
        userName: this.getUserName(user),
        userId: user?.id || "не указан",
        telegramId: user?.telegramId || "не привязан",
        fullName: this.getFullName(user),
        verificationNotice: await this.getVerificationNotice(user, language),
      },
      language,
    );
  }

  async exchangePaymentCreated(
    params: {
      exchangeId: string;
      externalId: string;
      fromAmount: number;
      fromCurrency: string;
      toAmount: number;
      toCurrency: string;
      paymentCurrency?: string;
      paymentUrl?: string | null;
    },
    language?: string,
  ) {
    return this.render(
      "EXCHANGE_PAYMENT_CREATED",
      {
        exchangeId: params.exchangeId,
        externalId: params.externalId,
        fromAmount: params.fromAmount,
        fromCurrency: params.fromCurrency,
        toAmount: Math.round(params.toAmount),
        toCurrency: params.toCurrency,
        paymentCurrency: params.paymentCurrency,
        paymentUrl: params.paymentUrl,
      },
      language,
    );
  }

  async exchangeCreatedAdmin(
    params: {
      exchangeId: string;
      externalId: string;
      fromAmount: number;
      fromCurrency: string;
      toAmount: number;
      toCurrency: string;
      rate?: string | null;
      paymentCurrency?: string | null;
      paymentMethod?: string | null;
      payoutMethod?: string | null;
      wallet?: string | null;
      status: string;
      user?: Pick<
        User,
        | "id"
        | "username"
        | "telegramId"
        | "firstName"
        | "lastName"
        | "startVerify"
        | "verify"
      > | null;
    },
    language?: string,
  ) {
    const { user, ...templateParams } = params;

    return this.render(
      "EXCHANGE_CREATED_ADMIN",
      {
        ...templateParams,
        toAmount: Math.round(params.toAmount),
        rate: params.rate || "не указан",
        paymentCurrency: params.paymentCurrency || "не указана",
        paymentMethod: params.paymentMethod || "не указан",
        payoutMethod: params.payoutMethod || "не указан",
        wallet: params.wallet || "не указан",
        userName: this.getUserName(user),
        userId: user?.id || "не указан",
        telegramId: user?.telegramId || "не привязан",
        fullName: this.getFullName(user),
        verificationNotice: await this.getVerificationNotice(user, language),
      },
      language,
    );
  }

  async exchangeCreatedUser(
    params: {
      exchangeId: string;
      fromAmount: number;
      fromCurrency: string;
      toAmount: number;
      toCurrency: string;
      rate?: string | null;
      status: string;
    },
    language?: string,
  ) {
    return this.render(
      "EXCHANGE_CREATED_USER",
      { ...params, toAmount: Math.round(params.toAmount) },
      language,
    );
  }

  async transactionCreatedAdmin(
    params: {
      transactionId: string;
      amount: number;
      currencyFrom: string;
      currencyTo: string;
      commission: number;
      walletFrom: string;
      walletTo: string;
      addressTo: string;
      status: string;
      user?: Pick<
        User,
        | "id"
        | "username"
        | "telegramId"
        | "firstName"
        | "lastName"
        | "startVerify"
        | "verify"
      > | null;
    },
    language?: string,
  ) {
    const { user, ...templateParams } = params;

    return this.render(
      "TRANSACTION_CREATED_ADMIN",
      {
        ...templateParams,
        userName: this.getUserName(user),
        telegramId: user?.telegramId || "не привязан",
        fullName: this.getFullName(user),
        verificationNotice: await this.getVerificationNotice(user, language),
      },
      language,
    );
  }

  async transactionCreatedUser(
    params: {
      transactionId: string;
      amount: number;
      currencyFrom: string;
      currencyTo: string;
      status: string;
    },
    language?: string,
  ) {
    return this.render("TRANSACTION_CREATED_USER", params, language);
  }

  async exchangeCreatedUserOffHours(
    params: {
      exchangeId: string;
      fromAmount: number;
      fromCurrency: string;
      toAmount: number;
      toCurrency: string;
      status: string;
      workStart: string;
      workEnd: string;
      workTimeZone: string;
    },
    language?: string,
  ) {
    return this.render("SUPPORT_WORKING_HOURS_OFFLINE", params, language);
  }

  async transactionCreatedUserOffHours(
    params: {
      transactionId: string;
      amount: number;
      currencyFrom: string;
      currencyTo: string;
      status: string;
      workStart: string;
      workEnd: string;
      workTimeZone: string;
    },
    language?: string,
  ) {
    return this.render("SUPPORT_WORKING_HOURS_OFFLINE", params, language);
  }

  async qrPaymentCaption(language?: string) {
    return this.render("QR_PAYMENT_CAPTION", {}, language);
  }

  async supportQuickReply(
    key:
      | "HELLO"
      | "WAIT_RECEIPT"
      | "THANKS"
      | "CUSTOM_1"
      | "CUSTOM_2"
      | "QR"
      | "KYC"
      | "CANCEL"
      | "FAREWELL_1"
      | "FAREWELL_2"
      | "FAREWELL_3",
    language?: string,
  ) {
    return this.render(`SUPPORT_QUICK_REPLY_${key}`, {}, language);
  }

  async supportQuickReplyKycButton(language?: string) {
    return this.render("SUPPORT_QUICK_REPLY_KYC_BUTTON", {}, language);
  }

  async updateUserMessagePayout(
    amount: string,
    status: STATUS_EXCHANGE,
    language?: string,
  ) {
    const base = await this.render(
      "UPDATE_USER_MESSAGE_PAYOUT",
      {
        amount,
        statusText: await this.getPayoutStatusText(status, language),
      },
      language,
    );

    if (status === STATUS_EXCHANGE.OK) {
      return `${base}\n${await this.render(
        "UPDATE_USER_MESSAGE_PAYOUT_SUCCESS_SUFFIX",
        {},
        language,
      )}`;
    }

    if (
      status === STATUS_EXCHANGE.CANCELED ||
      status === STATUS_EXCHANGE.ERROR_ANTIFRAUD ||
      status === STATUS_EXCHANGE.ERROR_BANK ||
      status === STATUS_EXCHANGE.ERROR_INIT ||
      status === STATUS_EXCHANGE.TIMEOUT
    ) {
      return `${base}\n${await this.render(
        "UPDATE_USER_MESSAGE_PAYOUT_ERROR_SUFFIX",
        {},
        language,
      )}`;
    }

    return base;
  }

  async messageReferralPayment(
    amount: number,
    balance: number,
    language?: string,
  ) {
    return this.render(
      "MESSAGE_REFERRAL_PAYMENT",
      { amount, balance },
      language,
    );
  }

  async inviter(language?: string) {
    return this.render("INVITER", {}, language);
  }

  async createWithdraw(amount: number, language?: string) {
    return this.render("CREATE_WITHDRAW", { amount }, language);
  }

  async createWithdrawUser(amount: number, language?: string) {
    return this.render("CREATE_WITHDRAW_USER", { amount }, language);
  }

  async canceledWithdraw(amount: number, language?: string) {
    return this.render("CANCELED_WITHDRAW", { amount }, language);
  }

  async withdrawStatusAdmin(amount: number, status: string, wallet: string) {
    return this.render("WITHDRAW_STATUS_ADMIN", { amount, status, wallet });
  }

  async withdrawStatusUser(
    amount: number,
    status: string,
    wallet: string,
    language?: string,
  ) {
    return this.render(
      "WITHDRAW_STATUS_USER",
      { amount, status, wallet },
      language,
    );
  }

  async withdrawExportCaption(
    amount: number,
    status: string,
    language?: string,
  ) {
    return this.render("WITHDRAW_EXPORT_CAPTION", { amount, status }, language);
  }

  async errorMessage(language?: string) {
    return this.render("ERROR_MESSAGE", {}, language);
  }

  async adminAccessMessage(language?: string) {
    return this.render("ADMIN_ACCESS_MESSAGE", {}, language);
  }

  async adminPanelTitle(language?: string) {
    return this.render("ADMIN_PANEL_TITLE", {}, language);
  }

  async languageChanged(language: string) {
    const normalizedLanguage = this.normalizeLanguage(language);
    const templateKeyByLanguage: Record<TelegramLanguage, string> = {
      ru: "LANGUAGE_CHANGED_RU",
      en: "LANGUAGE_CHANGED_EN",
      th: "LANGUAGE_CHANGED_TH",
      zh: "LANGUAGE_CHANGED_EN",
    };

    return this.render(
      templateKeyByLanguage[normalizedLanguage],
      {},
      normalizedLanguage,
    );
  }

  async menuButton(key: string, language?: string) {
    return this.render(`MENU_BUTTON_${key}`, {}, language);
  }

  async renderTemplate(
    key: string,
    variables: TemplateVariables = {},
    language?: string,
  ) {
    return this.render(key, variables, language);
  }

  private async render(
    key: string,
    variables: TemplateVariables = {},
    language?: string,
  ) {
    const normalizedLanguage = this.normalizeLanguage(language);
    const fallbackTemplate = DEFAULT_TELEGRAM_MESSAGE_TEMPLATES[key];
    const fallbackCatalog = TELEGRAM_MESSAGE_CATALOG.find(
      (item) => item.key === key,
    );
    const fallback =
      this.pickLocalizedText(
        fallbackCatalog || fallbackTemplate,
        normalizedLanguage,
      ) || "";
    const message = await this.prisma.telegramMessage
      .findUnique({ where: { key } })
      .catch(() => null);
    const text =
      this.pickLocalizedText(message || undefined, normalizedLanguage) ||
      fallback;

    return this.interpolate(text, {
      ...(await this.getProjectConfigVariables()),
      titleApp: process.env.TITLE_APP || "наш сервис",
      ...this.normalizeTemplateVariables(variables, normalizedLanguage),
    });
  }

  private normalizeTemplateVariables(
    variables: TemplateVariables,
    language: TelegramLanguage,
  ): TemplateVariables {
    const normalized = { ...variables };

    for (const key of ["exchangeId", "externalId", "transactionId"]) {
      if (typeof normalized[key] === "string") {
        normalized[key] = normalized[key].slice(0, 8);
      }
    }

    for (const key of [
      "status",
      "statusExchange",
      "statusPayment",
      "statusPayout",
    ]) {
      normalized[key] = getStatusLabel(normalized[key], language) as
        | string
        | number
        | undefined
        | null;
    }

    return normalized;
  }

  private async getProjectConfigVariables(): Promise<TemplateVariables> {
    const config = await this.prisma.diditConfig
      .findUnique({
        where: { id: "default" },
        select: {
          telegramChannelUrl: true,
          supportContactUsername: true,
          aboutUrl: true,
          aboutLabel: true,
          exchangeWorkStartTime: true,
          exchangeWorkEndTime: true,
          exchangeWorkTimeZone: true,
        },
      })
      .catch(() => null);

    return {
      telegramChannelApp: this.formatTelegramHandle(
        config?.telegramChannelUrl || DEFAULT_TELEGRAM_CHANNEL_URL,
      ),
      supportContact: this.formatTelegramHandle(
        config?.supportContactUsername || DEFAULT_SUPPORT_CONTACT_USERNAME,
      ),
      aboutUrl: config?.aboutUrl || DEFAULT_ABOUT_URL,
      aboutLabel: config?.aboutLabel || DEFAULT_ABOUT_LABEL,
      workStart: config?.exchangeWorkStartTime || "10:00",
      workEnd: config?.exchangeWorkEndTime || "23:30",
      workTimeZone: config?.exchangeWorkTimeZone || "UTC+7",
    };
  }

  private formatTelegramHandle(value: string) {
    const candidate = (value || "").trim();
    const withoutUrl = candidate.replace(/^https?:\/\/t\.me\//i, "");
    const withoutAt = withoutUrl.replace(/^@/, "");

    return withoutAt ? `@${withoutAt}` : "";
  }

  private interpolate(template: string, variables: TemplateVariables) {
    return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
      String(variables[key] ?? ""),
    );
  }

  private pickLocalizedText(
    source:
      | {
          text?: string | null;
          textEn?: string | null;
          textTh?: string | null;
          textZh?: string | null;
        }
      | undefined,
    language: TelegramLanguage,
  ) {
    if (!source) {
      return "";
    }

    if (language === "en" && source.textEn) {
      return source.textEn;
    }

    if (language === "th" && source.textTh) {
      return source.textTh;
    }

    if (language === "zh" && source.textZh) {
      return source.textZh;
    }

    return source.text || source.textEn || "";
  }

  private async getPaymentStatusText(
    status: STATUS_EXCHANGE,
    language?: string,
  ) {
    return this.render(`STATUS_PAYMENT_${status}`, {}, language).catch(
      () => TEXT_STATUS_PAYMENT[status] || status,
    );
  }

  private async getPayoutStatusText(
    status: STATUS_EXCHANGE,
    language?: string,
  ) {
    return this.render(`STATUS_PAYOUT_${status}`, {}, language).catch(
      () => TEXT_STATUS_PAYOUT[status] || status,
    );
  }

  private async getVerificationNotice(
    user?: Partial<User> | null,
    language?: string,
  ) {
    if (
      user?.startVerify === START_VERIFY.SUCCESS ||
      user?.verify === STATUS_VERIFY.FULL
    ) {
      return this.render("USER_VERIFIED_NOTICE", {}, language);
    }

    return this.render("USER_NOT_VERIFIED_NOTICE", {}, language);
  }

  private getUserName(user?: Pick<User, "id" | "username"> | null) {
    return user?.username ? `@${user.username}` : user?.id || "не указан";
  }

  private getFullName(user?: Pick<User, "firstName" | "lastName"> | null) {
    return (
      [user?.firstName, user?.lastName].filter(Boolean).join(" ") ||
      "не указано"
    );
  }
}
