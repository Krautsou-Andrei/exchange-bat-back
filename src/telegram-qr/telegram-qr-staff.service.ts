import { Injectable } from "@nestjs/common";
import { Prisma, QR_BOT_STAFF_ROLE } from "@prisma/client";
import { Telegraf, Context } from "telegraf";
import * as XLSX from "xlsx";
import { PrismaService } from "src/prisma/prisma.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { getStatusLabel } from "src/shared/constants/status-labels";
import {
  QrStaffAccess,
  QrStaffPayload,
  QrStaffUpdatePayload,
} from "src/telegram-qr/types/telegram-bot-registry.types";
import {
  formatAmount,
  formatQrStaffButtonName,
} from "src/telegram-qr/utils/qr-bot.helpers";

type QrSalesExchange = Prisma.ExchangeGetPayload<{
  include: { qrBotStaff: true };
}>;

@Injectable()
export class TelegramQrStaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secretCrypto: SecretCryptoService,
  ) {}

  async list(params: {
    botId?: string;
    role?: QR_BOT_STAFF_ROLE;
    page?: number;
    limit?: number;
  }) {
    const page = Math.max(Number(params.page || 1), 1);
    const limit = Math.max(Number(params.limit || 25), 1);
    const where = {
      ...(params.botId ? { botId: params.botId } : {}),
      ...(params.role ? { role: params.role } : {}),
    };
    const [data, total] = await Promise.all([
      this.prisma.qrBotStaff.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ createdAt: "desc" }],
      }),
      this.prisma.qrBotStaff.count({ where }),
    ]);

    return { data, total };
  }

  get(id: string) {
    return this.prisma.qrBotStaff.findUniqueOrThrow({ where: { id } });
  }

  async create(dto: QrStaffPayload) {
    const staff = await this.prisma.qrBotStaff.create({
      data: this.cleanPayload(dto) as Prisma.QrBotStaffUncheckedCreateInput,
    });
    await this.notifyChanged(staff, "Вам назначена роль в QR-боте.");
    return staff;
  }

  async update(id: string, dto: QrStaffUpdatePayload) {
    const staff = await this.prisma.qrBotStaff.update({
      where: { id },
      data: this.cleanPayload(
        dto,
        true,
      ) as Prisma.QrBotStaffUncheckedUpdateInput,
    });
    await this.notifyChanged(staff, "Ваши настройки в QR-боте изменены.");
    return staff;
  }

  async remove(id: string, reassignToStaffId?: string | null) {
    const staff = await this.prisma.qrBotStaff.findUniqueOrThrow({
      where: { id },
    });

    if (reassignToStaffId) {
      await this.prisma.qrBotStaff.updateMany({
        where: { parentStaffId: staff.id },
        data: { parentStaffId: reassignToStaffId },
      });
    }

    await this.prisma.qrBotStaff.delete({ where: { id } });
    return { id };
  }

  async buildSalesExcel(botId: string) {
    const exchanges = await this.prisma.exchange.findMany({
      where: { telegramBotId: botId },
      include: { qrBotStaff: true },
      orderBy: { createdAt: "desc" },
      take: 10000,
    });
    const rows = exchanges.map((exchange) => this.buildSalesRow(exchange));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(rows),
      "QR sales",
    );
    return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  }

  async buildSalesReport(
    botId: string,
    staffWhere: Record<string, unknown> = {},
    limit = 5000,
  ) {
    const exchanges = await this.prisma.exchange.findMany({
      where: {
        telegramBotId: botId,
        ...staffWhere,
      },
      include: { qrBotStaff: true },
      orderBy: { createdAt: "desc" },
      take: limit,
    });
    const paid = exchanges.filter((exchange) =>
      ["OK"].includes(String(exchange.statusExchange)),
    );
    const totalRub = paid.reduce((sum, exchange) => {
      return (
        sum +
        (exchange.fromCurrency.toUpperCase() === "RUB"
          ? exchange.fromAmount
          : 0)
      );
    }, 0);
    const totalTo = paid.reduce((sum, exchange) => sum + exchange.toAmount, 0);
    const rows = exchanges.map((exchange) => this.buildSalesRow(exchange));
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(rows),
      "QR sales",
    );

    return {
      exchangesCount: exchanges.length,
      paidCount: paid.length,
      totalRub,
      totalTo,
      buffer: XLSX.write(workbook, {
        type: "buffer",
        bookType: "xlsx",
      }) as Buffer,
    };
  }

  async getEffectivePercent(staffId: string) {
    const staff = await this.prisma.qrBotStaff.findUnique({
      where: { id: staffId },
      include: { parent: true },
    });

    if (!staff) return 0;
    if (staff.role === QR_BOT_STAFF_ROLE.SELLER && staff.parent) {
      const managerFactor = 1 + staff.parent.minRatePercent / 100;
      const sellerFactor = 1 + staff.minRatePercent / 100;
      return (managerFactor * sellerFactor - 1) * 100;
    }

    return staff.minRatePercent;
  }

  async buildVisibilityWhere(botId: string, access: QrStaffAccess | null) {
    if (
      !access ||
      access.level !== "ADMIN" ||
      access.isSuperAdmin ||
      !access.adminId
    ) {
      return { botId };
    }

    const managers = await this.prisma.qrBotStaff.findMany({
      where: { botId, createdByAdminId: access.adminId },
      select: { id: true },
    });
    const managerIds = managers.map((manager) => manager.id);

    return {
      botId,
      OR: [
        { createdByAdminId: access.adminId },
        ...(managerIds.length ? [{ parentStaffId: { in: managerIds } }] : []),
      ],
    };
  }

  async notifyChanged(
    staff: {
      botId: string;
      telegramId: string;
      role: QR_BOT_STAFF_ROLE;
      minRatePercent: number;
      hasAccess: boolean;
    },
    title: string,
  ) {
    const config = await this.prisma.telegramBot.findUnique({
      where: { id: staff.botId },
    });

    if (!config) return;

    const bot = new Telegraf<Context>(
      this.secretCrypto.decrypt(config.botToken)!,
    );
    const role =
      staff.role === QR_BOT_STAFF_ROLE.MANAGER ? "менеджер" : "продавец";

    await bot.telegram
      .sendMessage(
        staff.telegramId,
        [
          title,
          `Бот: ${config.title}`,
          `Роль: ${role}`,
          `Процент к курсу: +${formatAmount(staff.minRatePercent)}%`,
          `Доступ: ${staff.hasAccess ? "включён" : "отключён"}`,
        ].join("\n"),
      )
      .catch((error) =>
        console.error("[telegram] QR staff notification failed", {
          botId: staff.botId,
          telegramId: staff.telegramId,
          message: error instanceof Error ? error.message : String(error),
        }),
      );
  }

  formatTransferTarget(staff: {
    telegramId: string;
    username?: string | null;
  }) {
    return formatQrStaffButtonName(staff);
  }

  private buildSalesRow(exchange: QrSalesExchange) {
    const systemRate = exchange.qrSystemRate;
    const soldRate =
      exchange.qrSoldRate ||
      (exchange.fromAmount > 0
        ? exchange.toAmount / exchange.fromAmount
        : undefined);
    const displaySystemRate = this.toDisplayRate(systemRate);
    const displaySoldRate = this.toDisplayRate(soldRate);
    const rateDifference =
      displaySystemRate !== undefined && displaySoldRate !== undefined
        ? displaySoldRate - displaySystemRate
        : undefined;
    const amountDifference =
      systemRate === null || systemRate === undefined || soldRate === undefined
        ? undefined
        : (soldRate - systemRate) * exchange.fromAmount;
    const formatRate = (value?: number | null) =>
      value && Number.isFinite(value) && value > 0
        ? Number(value.toFixed(8))
        : "";
    const formatNumber = (value?: number) =>
      value === undefined || !Number.isFinite(value) ? "" : formatAmount(value);

    return {
      "Дата/время": exchange.createdAt.toISOString(),
      "Сумма оплаченная в рублях":
        exchange.fromCurrency.toUpperCase() === "RUB"
          ? exchange.fromAmount
          : "",
      "Курс системы при создании QR": formatRate(displaySystemRate),
      "Курс продажи менеджера/продавца": formatRate(displaySoldRate),
      "Разница курса (продажа − система)": formatNumber(rateDifference),
      "Разница суммы по курсу":
        amountDifference === undefined
          ? ""
          : `${formatNumber(amountDifference)} ${exchange.toCurrency}`,
      "Сконвертированная в баты сумма":
        exchange.toCurrency.toUpperCase() === "THB" ? exchange.toAmount : "",
      "Сконвертированная сумма": exchange.toAmount,
      Валюта: exchange.toCurrency,
      Продавец:
        exchange.qrBotStaff?.username || exchange.qrBotStaff?.telegramId || "",
      Статус: getStatusLabel(exchange.statusExchange, "ru"),
    };
  }

  private toDisplayRate(value?: number | null) {
    if (!value || !Number.isFinite(value) || value <= 0) return undefined;
    return value < 1 ? 1 / value : value;
  }

  private cleanPayload(dto: QrStaffUpdatePayload, partial = false) {
    const data: Record<string, unknown> = {};

    if (!partial || dto.botId !== undefined) data.botId = dto.botId;
    if (!partial || dto.role !== undefined) data.role = dto.role;
    if (!partial || dto.telegramId !== undefined) {
      data.telegramId = String(dto.telegramId || "").trim();
    }
    if (dto.notificationChatId !== undefined) {
      data.notificationChatId = dto.notificationChatId
        ? String(dto.notificationChatId).trim()
        : null;
    }
    if (dto.username !== undefined) {
      data.username = dto.username
        ? String(dto.username).replace(/^@/, "")
        : null;
    }
    if (dto.name !== undefined) data.name = dto.name || null;
    if (!partial || dto.minRatePercent !== undefined) {
      const percent = Number(dto.minRatePercent ?? 0);
      data.minRatePercent = Number.isFinite(percent)
        ? Math.min(Math.max(percent, 0), 100)
        : 0;
    }
    if (dto.hasAccess !== undefined) {
      data.hasAccess =
        dto.hasAccess === true ||
        dto.hasAccess === "true" ||
        dto.hasAccess === "1";
    } else if (!partial) {
      data.hasAccess = true;
    }
    if (dto.createdByAdminId !== undefined) {
      data.createdByAdminId = dto.createdByAdminId || null;
    }
    if (dto.parentStaffId !== undefined) {
      data.parentStaffId = dto.parentStaffId || null;
    }
    if (data.role === QR_BOT_STAFF_ROLE.MANAGER) {
      data.parentStaffId = null;
    }

    return data;
  }
}
