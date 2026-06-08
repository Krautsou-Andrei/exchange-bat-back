import { Injectable } from "@nestjs/common";
import { START_VERIFY, STATUS_EXCHANGE, User } from "@prisma/client";
import { PrismaService } from "src/prisma/prisma.service";
import {
  DEFAULT_TELEGRAM_MESSAGE_TEMPLATES,
  TEXT_STATUS_PAYMENT,
  TEXT_STATUS_PAYOUT,
} from "src/shared/constants/telegram-messages";

type TemplateVariables = Record<string, string | number | undefined | null>;

@Injectable()
export class TelegramMessageService {
  constructor(private readonly prisma: PrismaService) {}

  async ensureDefaultMessages() {
    await this.prisma.telegramMessage.createMany({
      data: Object.entries(DEFAULT_TELEGRAM_MESSAGE_TEMPLATES).map(
        ([key, value]) => ({
          key,
          text: value.text,
          label: value.label,
        }),
      ),
      skipDuplicates: true,
    });
  }

  async getMessagesList(page = 1, limit = 10, params?: { key?: string }) {
    await this.ensureDefaultMessages();

    const safeLimit = Math.max(limit, 1);
    const skip = Math.max(page - 1, 0) * safeLimit;
    const where = params?.key
      ? { key: { contains: params.key, mode: "insensitive" as const } }
      : {};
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

  async getMessageByKey(key: string) {
    await this.ensureDefaultMessages();

    return this.prisma.telegramMessage.findUniqueOrThrow({ where: { key } });
  }

  async updateMessage(key: string, dto: { text: string; label?: string }) {
    return this.prisma.telegramMessage.update({
      where: { key },
      data: {
        text: dto.text,
        label: dto.label,
      },
    });
  }

  async createMessage(dto: { key: string; text: string; label?: string }) {
    return this.prisma.telegramMessage.create({
      data: dto,
    });
  }

  async deleteMessage(key: string) {
    await this.prisma.telegramMessage.delete({ where: { key } });

    return { id: key, key };
  }

  async welcomeMessage() {
    return this.render("WELCOME_MESSAGE");
  }

  async startMessage() {
    return this.render("START_MESSAGE");
  }

  async botShortDescription() {
    return this.render("BOT_SHORT_DESCRIPTION");
  }

  async menuActionComingSoon() {
    return this.render("TELEGRAM_MENU_ACTION_COMING_SOON");
  }

  async authMobileRequestContact() {
    return this.render("AUTH_MOBILE_REQUEST_CONTACT");
  }

  async authMobileSessionExpired() {
    return this.render("AUTH_MOBILE_SESSION_EXPIRED");
  }

  async authMobilePhoneMismatch() {
    return this.render("AUTH_MOBILE_PHONE_MISMATCH");
  }

  async authMobileSuccess() {
    return this.render("AUTH_MOBILE_SUCCESS");
  }

  async authMobileReturnToApp() {
    return this.render("AUTH_MOBILE_RETURN_TO_APP");
  }

  async authMobileFailed() {
    return this.render("AUTH_MOBILE_FAILED");
  }

  async updateUserMessageVerification(status: START_VERIFY) {
    if (status === START_VERIFY.SUCCESS) {
      return this.render("UPDATE_USER_MESSAGE_VERIFICATION_SUCCESS");
    }

    if (status === START_VERIFY.FAILED) {
      return this.render("UPDATE_USER_MESSAGE_VERIFICATION_FAILED");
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

  async updateUserMessagePayment(amount: string, status: STATUS_EXCHANGE) {
    return this.render("UPDATE_USER_MESSAGE_PAYMENT", {
      amount,
      statusText: TEXT_STATUS_PAYMENT[status],
    });
  }

  async exchangePaymentCreated(params: {
    exchangeId: string;
    externalId: string;
    fromAmount: number;
    fromCurrency: string;
    toAmount: number;
    toCurrency: string;
    paymentCurrency?: string;
    paymentUrl?: string | null;
    qrUrl?: string | null;
    walletAddress?: string | null;
  }) {
    return this.render("EXCHANGE_PAYMENT_CREATED", {
      exchangeId: params.exchangeId,
      externalId: params.externalId,
      fromAmount: params.fromAmount,
      fromCurrency: params.fromCurrency,
      toAmount: params.toAmount,
      toCurrency: params.toCurrency,
      paymentCurrency: params.paymentCurrency,
      paymentUrl: params.paymentUrl,
      qrUrl: params.qrUrl,
      walletAddress: params.walletAddress,
    });
  }

  async updateUserMessagePayout(amount: string, status: STATUS_EXCHANGE) {
    const base = await this.render("UPDATE_USER_MESSAGE_PAYOUT", {
      amount,
      statusText: TEXT_STATUS_PAYOUT[status],
    });

    if (status === STATUS_EXCHANGE.OK) {
      return `${base}\n${await this.render("UPDATE_USER_MESSAGE_PAYOUT_SUCCESS_SUFFIX")}`;
    }

    if (
      status === STATUS_EXCHANGE.CANCELED ||
      status === STATUS_EXCHANGE.ERROR_ANTIFRAUD ||
      status === STATUS_EXCHANGE.ERROR_BANK ||
      status === STATUS_EXCHANGE.ERROR_INIT ||
      status === STATUS_EXCHANGE.TIMEOUT
    ) {
      return `${base}\n${await this.render("UPDATE_USER_MESSAGE_PAYOUT_ERROR_SUFFIX")}`;
    }

    return base;
  }

  async messageReferralPayment(amount: number, balance: number) {
    return this.render("MESSAGE_REFERRAL_PAYMENT", { amount, balance });
  }

  async inviter() {
    return this.render("INVITER");
  }

  async createWithdraw(amount: number) {
    return this.render("CREATE_WITHDRAW", { amount });
  }

  async createWithdrawUser(amount: number) {
    return this.render("CREATE_WITHDRAW_USER", { amount });
  }

  async canceledWithdraw(amount: number) {
    return this.render("CANCELED_WITHDRAW", { amount });
  }

  async errorMessage() {
    return this.render("ERROR_MESSAGE");
  }

  async adminAccessMessage() {
    return this.render("ADMIN_ACCESS_MESSAGE");
  }

  private async render(key: string, variables: TemplateVariables = {}) {
    const fallback = DEFAULT_TELEGRAM_MESSAGE_TEMPLATES[key]?.text || "";
    const message = await this.prisma.telegramMessage
      .findUnique({ where: { key } })
      .catch(() => null);

    return this.interpolate(message?.text || fallback, {
      titleApp: process.env.TITLE_APP || "наш сервис",
      telegramChannelApp: process.env.TELEGRAM_CHANEL_APP || "",
      ...variables,
    });
  }

  private interpolate(template: string, variables: TemplateVariables) {
    return template.replace(/\{\{(\w+)\}\}/g, (_, key: string) =>
      String(variables[key] ?? ""),
    );
  }
}
