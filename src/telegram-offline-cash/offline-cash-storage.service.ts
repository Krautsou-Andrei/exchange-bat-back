import { BadRequestException, Injectable } from "@nestjs/common";
import axios from "axios";
import { createHash } from "crypto";
import { google } from "googleapis";
import { Telegraf } from "telegraf";
import * as XLSX from "xlsx";
import { PrismaService } from "src/prisma/prisma.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";

type DiditMedia = { url: string; filename: string; kind: string };

@Injectable()
export class OfflineCashStorageService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secrets: SecretCryptoService,
  ) {}

  async publishExchangeDocuments(exchangeId: string) {
    const exchange = await this.prisma.offlineExchange.findUnique({
      where: { id: exchangeId },
      include: { bot: true, customer: true, cashier: true },
    });
    if (!exchange?.diditSessionId) return;
    const settings = await this.prisma.offlineBotSettings.findUnique({
      where: { botId: exchange.botId },
    });
    const diditConfig = await this.prisma.diditConfig.findUnique({
      where: { id: "default" },
      select: { apiKey: true },
    });
    const apiKey = this.secrets.decrypt(diditConfig?.apiKey);
    const credentials = this.secrets.decrypt(settings?.driveCredentials);
    if (
      !apiKey ||
      !credentials ||
      !settings?.driveFolderId ||
      !settings.driveExportEnabled
    ) {
      return;
    }

    const decision = await this.fetchDecision(exchange.diditSessionId, apiKey);
    const media = this.findMedia(decision);
    const drive = this.createDrive(credentials);
    const completedAt = exchange.completedAt || new Date();
    const dateParts = [
      String(completedAt.getUTCFullYear()),
      String(completedAt.getUTCMonth() + 1).padStart(2, "0"),
      String(completedAt.getUTCDate()).padStart(2, "0"),
    ];
    let parentId = settings.driveFolderId;
    for (const name of [...dateParts, exchange.id]) {
      parentId = await this.findOrCreateFolder(drive, parentId, name);
    }

    const botToken = this.secrets.decrypt(exchange.bot.botToken);
    const telegram = botToken ? new Telegraf(botToken).telegram : null;
    if (telegram && settings.documentChatId) {
      await telegram.sendMessage(
        settings.documentChatId,
        `<b>Офлайн-сделка ${exchange.id}</b>\nОтдаёт: <b>${exchange.fromAmount} ${exchange.fromCurrency}</b>\nПолучает: <b>${exchange.toAmount} ${exchange.toCurrency}</b>`,
        { parse_mode: "HTML" },
      );
    }
    const passportName = this.buildPassportFileName(
      completedAt,
      exchange.id,
      exchange.customer?.fullName,
    );
    for (const [index, item] of media.entries()) {
      const content = await axios.get<ArrayBuffer>(item.url, {
        responseType: "arraybuffer",
        timeout: 30000,
      });
      const buffer = Buffer.from(content.data);
      const checksum = createHash("sha256").update(buffer).digest("hex");
      const uploaded = await drive.files.create({
        requestBody: {
          name: index === 0 ? passportName : item.filename,
          parents: [parentId],
        },
        media: {
          mimeType:
            content.headers["content-type"] || "application/octet-stream",
          body: buffer,
        },
        fields: "id",
        supportsAllDrives: true,
      });
      if (!uploaded.data.id) continue;
      const document = await this.prisma.offlineExchangeDocument.upsert({
        where: { driveFileId: uploaded.data.id },
        create: {
          exchangeId,
          kind: item.kind,
          fileName: index === 0 ? passportName : item.filename,
          driveFileId: uploaded.data.id,
          checksum,
        },
        update: {
          fileName: index === 0 ? passportName : item.filename,
          checksum,
        },
      });
      if (telegram && settings.documentChatId) {
        await telegram
          .sendDocument(settings.documentChatId, {
            source: buffer,
            filename: index === 0 ? passportName : item.filename,
          })
          .then(() =>
            this.prisma.offlineExchangeDocument.update({
              where: { id: document.id },
              data: { telegramSentAt: new Date() },
            }),
          );
      }
    }
    const report = this.buildExchangeReport(exchange, media.length > 0);
    const reportName = `${this.formatDatePrefix(completedAt)}_${exchange.id}_Сделка.xlsx`;
    const uploadedReport = await drive.files.create({
      requestBody: { name: reportName, parents: [parentId] },
      media: {
        mimeType:
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        body: report,
      },
      fields: "id",
      supportsAllDrives: true,
    });
    if (uploadedReport.data.id) {
      const reportDocument = await this.prisma.offlineExchangeDocument.upsert({
        where: { driveFileId: uploadedReport.data.id },
        create: {
          exchangeId,
          kind: "exchange_report",
          fileName: reportName,
          driveFileId: uploadedReport.data.id,
        },
        update: { fileName: reportName },
      });
      if (telegram && settings.documentChatId) {
        await telegram
          .sendDocument(settings.documentChatId, {
            source: report,
            filename: reportName,
          })
          .then(() =>
            this.prisma.offlineExchangeDocument.update({
              where: { id: reportDocument.id },
              data: { telegramSentAt: new Date() },
            }),
          );
      }
    }
  }

  private async findOrCreateFolder(
    drive: ReturnType<typeof google.drive>,
    parentId: string,
    name: string,
  ) {
    const escapedName = name.replace(/'/g, "\\'");
    const existing = await drive.files.list({
      q: [
        `'${parentId}' in parents`,
        `name = '${escapedName}'`,
        "mimeType = 'application/vnd.google-apps.folder'",
        "trashed = false",
      ].join(" and "),
      fields: "files(id)",
      supportsAllDrives: true,
      includeItemsFromAllDrives: true,
    });
    if (existing.data.files?.[0]?.id) return existing.data.files[0].id;
    const created = await drive.files.create({
      requestBody: {
        name,
        mimeType: "application/vnd.google-apps.folder",
        parents: [parentId],
      },
      fields: "id",
      supportsAllDrives: true,
    });
    if (!created.data.id) {
      throw new BadRequestException("Google Drive не создал папку сделки");
    }
    return created.data.id;
  }

  private buildExchangeReport(exchange: {
    id: string;
    fromAmount: number;
    fromCurrency: string;
    toAmount: number;
    toCurrency: string;
    completedAt: Date | null;
    customer: {
      fullName: string | null;
      phone: string | null;
      nationality: string | null;
      documentNumber: string | null;
    } | null;
    cashier: { telegramId: string };
  }, hasPassportScan: boolean) {
    const sheet = XLSX.utils.json_to_sheet([
      {
        "ID сделки": exchange.id,
        "Дата завершения": exchange.completedAt?.toISOString() || "",
        "Отдаёт": `${exchange.fromAmount} ${exchange.fromCurrency}`,
        "Получает": `${exchange.toAmount} ${exchange.toCurrency}`,
        ФИО: exchange.customer?.fullName || "",
        Телефон: exchange.customer?.phone || "",
        "Номер паспорта": exchange.customer?.documentNumber || "",
        Национальность: exchange.customer?.nationality || "",
        "Скан паспорта в Google Drive": hasPassportScan ? "Да" : "Нет",
        "ID кассира": exchange.cashier.telegramId,
      },
    ]);
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Сделка");
    return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer;
  }

  private buildPassportFileName(
    date: Date,
    exchangeId: string,
    fullName?: string | null,
  ) {
    const safeName = (fullName || "Без_ФИО")
      .trim()
      .replace(/[\\/:*?"<>|]+/g, "_")
      .replace(/\s+/g, "_");
    return `${this.formatDatePrefix(date)}_${exchangeId}_Паспорт_${safeName}.jpg`;
  }

  private formatDatePrefix(date: Date) {
    return [
      date.getUTCFullYear(),
      String(date.getUTCMonth() + 1).padStart(2, "0"),
      String(date.getUTCDate()).padStart(2, "0"),
    ].join("");
  }

  private createDrive(credentials: string) {
    let parsed: Record<string, any>;
    try {
      parsed = JSON.parse(credentials);
    } catch {
      throw new BadRequestException("Google credentials JSON некорректен");
    }
    const auth = new google.auth.GoogleAuth({
      credentials: parsed,
      scopes: ["https://www.googleapis.com/auth/drive"],
    });
    return google.drive({ version: "v3", auth });
  }

  private async fetchDecision(sessionId: string, apiKey: string) {
    const response = await axios.get<Record<string, unknown>>(
      `${(process.env.DIDIT_API_URL || "https://verification.didit.me/v3").replace(/\/$/, "")}/session/${sessionId}/decision/`,
      {
        headers: { "x-api-key": apiKey },
        timeout: Number(process.env.DIDIT_TIMEOUT_MS || 15000),
      },
    );
    return response.data;
  }

  private findMedia(payload: unknown): DiditMedia[] {
    const found: DiditMedia[] = [];
    const walk = (value: unknown, key = "document") => {
      if (Array.isArray(value)) return value.forEach((item) => walk(item, key));
      if (!value || typeof value !== "object") return;
      for (const [childKey, child] of Object.entries(
        value as Record<string, unknown>,
      )) {
        if (
          typeof child === "string" &&
          /^https?:\/\//.test(child) &&
          /(image|photo|selfie|document|front|back)/i.test(childKey)
        ) {
          found.push({
            url: child,
            filename: `${key}-${found.length + 1}.jpg`,
            kind: childKey.toLowerCase(),
          });
        } else {
          walk(child, childKey);
        }
      }
    };
    walk(payload);
    return found
      .filter(
        (item, index) =>
          found.findIndex((candidate) => candidate.url === item.url) === index,
      )
      .slice(0, 10);
  }
}
