import { BadRequestException, Injectable } from "@nestjs/common";
import axios from "axios";
import { createHash } from "crypto";
import { google } from "googleapis";
import { Telegraf } from "telegraf";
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
      include: { bot: true },
    });
    if (!exchange?.diditSessionId) return;
    const settings = await this.prisma.offlineBotSettings.findUnique({
      where: { botId: exchange.botId },
    });
    const apiKey = this.secrets.decrypt(settings?.diditApiKey);
    const credentials = this.secrets.decrypt(settings?.driveCredentials);
    if (!apiKey || !credentials || !settings?.driveFolderId) return;

    const decision = await this.fetchDecision(exchange.diditSessionId, apiKey);
    const media = this.findMedia(decision);
    if (!media.length) return;
    const drive = this.createDrive(credentials);
    const folder = await drive.files.create({
      requestBody: {
        name: `offline-exchange-${exchange.id}`,
        mimeType: "application/vnd.google-apps.folder",
        parents: [settings.driveFolderId],
      },
      fields: "id",
      supportsAllDrives: true,
    });
    if (!folder.data.id) {
      throw new BadRequestException("Google Drive не создал папку сделки");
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
    for (const item of media) {
      const content = await axios.get<ArrayBuffer>(item.url, {
        responseType: "arraybuffer",
        timeout: 30000,
      });
      const buffer = Buffer.from(content.data);
      const checksum = createHash("sha256").update(buffer).digest("hex");
      const uploaded = await drive.files.create({
        requestBody: { name: item.filename, parents: [folder.data.id] },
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
          fileName: item.filename,
          driveFileId: uploaded.data.id,
          checksum,
        },
        update: { fileName: item.filename, checksum },
      });
      if (telegram && settings.documentChatId) {
        await telegram
          .sendDocument(settings.documentChatId, {
            source: buffer,
            filename: item.filename,
          })
          .then(() =>
            this.prisma.offlineExchangeDocument.update({
              where: { id: document.id },
              data: { telegramSentAt: new Date() },
            }),
          );
      }
    }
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
