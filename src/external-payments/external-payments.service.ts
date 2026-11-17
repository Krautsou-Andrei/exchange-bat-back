import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from "@nestjs/common";
import {
  ADMIN_ROLES,
  EXCHANGE_METHOD_TYPE,
  EXTERNAL_PAYMENT_STATUS,
  START_VERIFY,
  STATUS_EXCHANGE,
  STATUS_VERIFY,
  TELEGRAM_BOT_FUNCTIONALITY,
} from "@prisma/client";
import { createHmac, randomUUID, timingSafeEqual } from "crypto";
import { Request, Response } from "express";
import * as XLSX from "xlsx";
import { Markup, Telegraf } from "telegraf";

import { ExchangeService } from "src/exchange/exchange.service";
import { CalculateExchangeDto } from "src/exchange/dto/exchange.dto";
import { RubPaymentProviderService } from "src/exchange/rub-payment-provider.service";
import { PrismaService } from "src/prisma/prisma.service";
import { RatesService } from "src/rates/rates.service";
import { CURRENCIES } from "src/shared/constants/currencies";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { QrImageService } from "src/shared/services/qr-image.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { DiditVerificationService } from "src/user/didit-verification.service";
import type { RubPaymentProvider } from "src/exchange/rub-payment-provider.service";
import {
  CreateExternalPaymentPartnerDto,
  CreateExternalPaymentServiceDto,
  UpdateExternalPaymentPartnerDto,
  UpdateExternalPaymentServiceDto,
} from "./dto/external-payment-service.dto";
import { PartnerPaymentVerificationDecisionDto } from "./dto/partner-payment-api.dto";
import {
  signDigisellerPayload,
  verifyDigisellerSignature,
} from "./lib/digiseller-signature";

export type ExternalRubPaymentRateSource = RubPaymentProvider;

@Injectable()
export class ExternalPaymentsService {
  private readonly logger = new Logger(ExternalPaymentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly exchangeService: ExchangeService,
    private readonly ratesService: RatesService,
    private readonly rubPaymentProvider: RubPaymentProviderService,
    private readonly secretCrypto: SecretCryptoService,
    private readonly qrImages: QrImageService,
    private readonly diditVerification: DiditVerificationService,
    private readonly telegramMessage: TelegramMessageService,
    private readonly telegramButton: TelegramButtonService,
  ) {}

  async list(query: Record<string, unknown> = {}) {
    const type = this.optionalString(query.type);
    const services = await this.prisma.externalPaymentService.findMany({
      where: {
        ...(type ? { type: type as any } : {}),
      },
      orderBy: { createdAt: "desc" },
    });

    return {
      data: services.map((service) => this.maskService(service)),
      total: services.length,
    };
  }

  async get(id: string) {
    const service = await this.prisma.externalPaymentService.findUnique({
      where: { id },
    });

    if (!service) {
      throw new NotFoundException("External payment service was not found");
    }

    return this.maskService(service);
  }

  /**
   * Changes the RUB payment provider/rate source for all active external
   * payment services. This is intentionally a single operation so the
   * Telegram admin bot can switch the source without exposing provider
   * credentials or requiring a separate admin-panel session.
   */
  async updateRubPaymentRateSource(source: ExternalRubPaymentRateSource) {
    const normalized = this.normalizeRubPaymentProvider(source);
    const rateSource =
      normalized === "ARBIPAY" ||
      normalized === "TWO_CAN" ||
      normalized === "MULTIFLOW"
        ? "RAPIRA"
        : normalized === "DOVERKAPAY"
          ? "CBR"
          : normalized;

    // Reject an unavailable ARBIPAY before changing the global setting or
    // active services. Existing providers retain their legacy configuration.
    if (
      normalized === "ARBIPAY" ||
      normalized === "TWO_CAN" ||
      normalized === "MULTIFLOW" ||
      normalized === "DOVERKAPAY"
    ) {
      await this.rubPaymentProvider.validateConfiguration(normalized);
    }

    await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default", rubPaymentProvider: normalized },
      update: { rubPaymentProvider: normalized },
    });
    const result = await this.prisma.externalPaymentService.updateMany({
      where: { isActive: true },
      data: {
        rubPaymentProvider: normalized,
        rubPaymentRateSource: rateSource,
      },
    });

    return {
      source: normalized,
      updated: result.count,
    };
  }

  async getRubPaymentProvider(): Promise<RubPaymentProvider> {
    return this.rubPaymentProvider.resolveRubPaymentProvider();
  }

  async create(dto: CreateExternalPaymentServiceDto) {
    const type = dto.type || "DIGISELLER";
    const provider = this.normalizeRubPaymentProvider(
      dto.rubPaymentProvider || dto.rubPaymentRateSource,
    );

    const service = await this.prisma.externalPaymentService.create({
      data: {
        title: dto.title,
        type,
        apiKey: dto.apiKey || null,
        sellerId: dto.sellerId || null,
        paymentMethodId: dto.paymentMethodId || null,
        secret: this.secretCrypto.encrypt(dto.secret)!,
        allowedIps: dto.allowedIps || [],
        rubPaymentApiUrl: dto.rubPaymentApiUrl || null,
        rubPaymentApiKeyAuth: dto.rubPaymentApiKeyAuth
          ? this.secretCrypto.encrypt(dto.rubPaymentApiKeyAuth)
          : null,
        rubPaymentTerminalName: dto.rubPaymentTerminalName || null,
        rubPaymentTerminalKey: dto.rubPaymentTerminalKey
          ? this.secretCrypto.encrypt(dto.rubPaymentTerminalKey)
          : null,
        rubPaymentRateSource:
          provider === "ARBIPAY" ||
          provider === "TWO_CAN" ||
          provider === "MULTIFLOW"
            ? "RAPIRA"
            : this.normalizeRubPaymentRateSource(dto.rubPaymentRateSource),
        rubPaymentProvider: provider,
        rubPaymentCostPercent: dto.rubPaymentCostPercent ?? 0,
        rubPaymentMarginPercent: dto.rubPaymentMarginPercent ?? 0,
        multiflowKycUserId: dto.multiflowKycUserId || null,
        telegramStatusChatId:
          type === "API"
            ? this.normalizeTelegramStatusChatId(dto.telegramStatusChatId)
            : null,
        isActive: dto.isActive ?? true,
      },
    });

    return this.maskService(service);
  }

  async update(id: string, dto: UpdateExternalPaymentServiceDto) {
    const current = await this.prisma.externalPaymentService.findUnique({
      where: { id },
    });

    if (!current) {
      throw new NotFoundException("External payment service was not found");
    }

    const service = await this.prisma.externalPaymentService.update({
      where: { id },
      data: {
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.type !== undefined ? { type: dto.type } : {}),
        ...(dto.apiKey !== undefined ? { apiKey: dto.apiKey || null } : {}),
        ...(dto.sellerId !== undefined
          ? { sellerId: dto.sellerId || null }
          : {}),
        ...(dto.paymentMethodId !== undefined
          ? { paymentMethodId: dto.paymentMethodId || null }
          : {}),
        ...(dto.secret
          ? { secret: this.secretCrypto.encrypt(dto.secret)! }
          : {}),
        ...(dto.allowedIps !== undefined ? { allowedIps: dto.allowedIps } : {}),
        ...(dto.rubPaymentApiUrl !== undefined
          ? { rubPaymentApiUrl: dto.rubPaymentApiUrl || null }
          : {}),
        ...(dto.rubPaymentApiKeyAuth
          ? {
              rubPaymentApiKeyAuth: this.secretCrypto.encrypt(
                dto.rubPaymentApiKeyAuth,
              ),
            }
          : {}),
        ...(dto.rubPaymentTerminalName !== undefined
          ? { rubPaymentTerminalName: dto.rubPaymentTerminalName || null }
          : {}),
        ...(dto.rubPaymentTerminalKey
          ? {
              rubPaymentTerminalKey: this.secretCrypto.encrypt(
                dto.rubPaymentTerminalKey,
              ),
            }
          : {}),
        ...(dto.rubPaymentRateSource !== undefined ||
        dto.rubPaymentProvider !== undefined
          ? {
              rubPaymentRateSource:
                this.normalizeRubPaymentProvider(
                  dto.rubPaymentProvider || dto.rubPaymentRateSource,
                ) === "ARBIPAY" ||
                this.normalizeRubPaymentProvider(
                  dto.rubPaymentProvider || dto.rubPaymentRateSource,
                ) === "TWO_CAN" ||
                this.normalizeRubPaymentProvider(
                  dto.rubPaymentProvider || dto.rubPaymentRateSource,
                ) === "MULTIFLOW"
                  ? "RAPIRA"
                  : this.normalizeRubPaymentRateSource(
                      dto.rubPaymentRateSource,
                    ),
            }
          : {}),
        ...(dto.rubPaymentRateSource !== undefined ||
        dto.rubPaymentProvider !== undefined
          ? {
              rubPaymentProvider: this.normalizeRubPaymentProvider(
                dto.rubPaymentProvider || dto.rubPaymentRateSource,
              ),
            }
          : {}),
        ...(dto.rubPaymentCostPercent !== undefined
          ? { rubPaymentCostPercent: dto.rubPaymentCostPercent ?? 0 }
          : {}),
        ...(dto.rubPaymentMarginPercent !== undefined
          ? { rubPaymentMarginPercent: dto.rubPaymentMarginPercent ?? 0 }
          : {}),
        ...(dto.multiflowKycUserId !== undefined
          ? { multiflowKycUserId: dto.multiflowKycUserId || null }
          : {}),
        ...(dto.telegramStatusChatId !== undefined
          ? {
              telegramStatusChatId:
                (dto.type || current.type) === "API"
                  ? this.normalizeTelegramStatusChatId(dto.telegramStatusChatId)
                  : null,
            }
          : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
    });

    return this.maskService(service);
  }

  async remove(id: string) {
    await this.prisma.externalPaymentService.delete({ where: { id } });

    return { id };
  }

  async listPartners(query: Record<string, unknown> = {}) {
    const serviceId = this.optionalString(query.serviceId);
    const partners = await this.prisma.externalPaymentPartner.findMany({
      where: {
        ...(serviceId ? { serviceId } : {}),
      },
      include: { service: true },
      orderBy: [{ service: { title: "asc" } }, { title: "asc" }],
    });

    return {
      data: partners.map((partner) => this.maskPartner(partner)),
      total: partners.length,
    };
  }

  async getPartner(id: string) {
    const partner = await this.prisma.externalPaymentPartner.findUnique({
      where: { id },
      include: { service: true },
    });

    if (!partner) {
      throw new NotFoundException("External payment partner was not found");
    }

    return this.maskPartner(partner);
  }

  async createPartner(dto: CreateExternalPaymentPartnerDto) {
    await this.assertApiExternalPaymentServiceExists(dto.serviceId);
    const partner = await this.prisma.externalPaymentPartner.create({
      data: {
        serviceId: dto.serviceId,
        title: dto.title,
        apiKey: dto.apiKey,
        secret: this.secretCrypto.encrypt(dto.secret)!,
        allowedIps: dto.allowedIps || [],
        isActive: dto.isActive ?? true,
      },
      include: { service: true },
    });

    return this.maskPartner(partner);
  }

  async updatePartner(id: string, dto: UpdateExternalPaymentPartnerDto) {
    const current = await this.prisma.externalPaymentPartner.findUnique({
      where: { id },
    });

    if (!current) {
      throw new NotFoundException("External payment partner was not found");
    }

    if (dto.serviceId) {
      await this.assertApiExternalPaymentServiceExists(dto.serviceId);
    }

    const partner = await this.prisma.externalPaymentPartner.update({
      where: { id },
      data: {
        ...(dto.serviceId !== undefined ? { serviceId: dto.serviceId } : {}),
        ...(dto.title !== undefined ? { title: dto.title } : {}),
        ...(dto.apiKey !== undefined ? { apiKey: dto.apiKey } : {}),
        ...(dto.secret
          ? { secret: this.secretCrypto.encrypt(dto.secret)! }
          : {}),
        ...(dto.allowedIps !== undefined ? { allowedIps: dto.allowedIps } : {}),
        ...(dto.isActive !== undefined ? { isActive: dto.isActive } : {}),
      },
      include: { service: true },
    });

    return this.maskPartner(partner);
  }

  async removePartner(id: string) {
    await this.prisma.externalPaymentPartner.delete({ where: { id } });

    return { id };
  }

  async listInvoices(query: Record<string, unknown>) {
    const { where, page, limit } = this.buildInvoiceQuery(query);
    const [items, total] = await this.prisma.$transaction([
      this.prisma.externalPaymentInvoice.findMany({
        where,
        include: { service: true, partner: true },
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
      }),
      this.prisma.externalPaymentInvoice.count({ where }),
    ]);

    return {
      data: items.map((invoice) => this.toAdminInvoiceRow(invoice)),
      total,
    };
  }

  async exportInvoices(query: Record<string, unknown>, response: Response) {
    const { where } = this.buildInvoiceQuery({
      ...query,
      page: 1,
      limit: 100000,
    });
    const rows = await this.prisma.externalPaymentInvoice.findMany({
      where,
      include: { service: true, partner: true },
      orderBy: { createdAt: "desc" },
      take: 100000,
    });
    const worksheet = XLSX.utils.json_to_sheet(
      rows.map((invoice) => {
        const row = this.toAdminInvoiceRow(invoice);

        return {
          "ID заявки EX88": row.id,
          "Дата создания": row.createdAt,
          "Дата обновления": row.updatedAt,
          Сервис: row.serviceTitle,
          "Тип сервиса": row.serviceType,
          Партнёр: row.partnerTitle,
          "API key партнёра": row.partnerApiKey,
          "ID заявки партнёра": row.partnerInvoiceId,
          "External ID партнёра": row.partnerExternalId,
          "Provider payment ID": row.providerPaymentId,
          Сумма: row.amount,
          Валюта: row.currency,
          Статус: row.status,
          Описание: row.description,
          "Payment URL": row.paymentUrl,
          "QR URL": row.qrUrl,
          Ошибка: row.lastStatusSendError,
        };
      }),
    );
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, "External payments");
    const buffer = XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;

    response.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="external-payments-${new Date()
        .toISOString()
        .slice(0, 10)}.xlsx"`,
    );

    return response.send(buffer);
  }

  async initializeDigisellerPayment(
    serviceId: string,
    body: Record<string, unknown>,
    request: Request,
    response: Response,
  ) {
    try {
      return await this.initializeDigisellerPaymentUnsafe(
        serviceId,
        body,
        request,
        response,
      );
    } catch (error) {
      console.error("[external-payments:digiseller] init failed", {
        serviceId,
        invoiceId: this.optionalString(body.invoice_id),
        currency: this.optionalString(body.currency),
        paymentId: this.optionalString(body.payment_id),
        test: this.optionalString(body.test),
        message: error instanceof Error ? error.message : String(error),
      });

      throw error;
    }
  }

  private async initializeDigisellerPaymentUnsafe(
    serviceId: string,
    body: Record<string, unknown>,
    request: Request,
    response: Response,
  ) {
    const service = await this.getActiveDigisellerService(serviceId, request);
    const secret = this.secretCrypto.decrypt(service.secret)!;

    if (this.isDigisellerConnectivityCheck(body)) {
      this.assertDigisellerSignatureIfPresent(body, secret, [
        "invoice_id",
        "amount",
        "currency",
        "payment_id",
      ]);

      return this.sendDigisellerInitCheckResponse(response);
    }

    this.assertDigisellerSignature(body, secret, [
      "invoice_id",
      "amount",
      "currency",
      "payment_id",
    ]);

    const invoiceId = this.requiredString(body.invoice_id, "invoice_id");
    const amountText = this.requiredString(body.amount, "amount");
    const currency = this.requiredString(
      body.currency,
      "currency",
    ).toUpperCase();
    const amount = Number(amountText.replace(",", "."));

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Invalid amount");
    }

    if (currency !== CURRENCIES.RUB) {
      throw new BadRequestException("Only RUB payments are supported");
    }

    const existing = await this.prisma.externalPaymentInvoice.findFirst({
      where: {
        serviceId: service.id,
        invoiceId,
      },
    });

    if (existing?.paymentId) {
      return this.redirectToPayPage(response, service.id, existing.id);
    }

    const invoice =
      existing ||
      (await this.prisma.externalPaymentInvoice.create({
        data: {
          serviceId: service.id,
          invoiceId,
          amount,
          currency,
          description: this.optionalString(body.description),
          email: this.optionalString(body.email),
          lang: this.optionalString(body.lang),
          digisellerPaymentId:
            this.optionalString(body.payment_id) || service.paymentMethodId,
          returnUrl: this.getSafeHttpUrl(this.optionalString(body.return_url)),
          rawInitPayload: this.toJson(body),
        },
      }));

    try {
      const user = await this.getOrCreateTechnicalUser(service.id);
      const provider = this.normalizeRubPaymentProvider(
        service.rubPaymentProvider || service.rubPaymentRateSource,
      );
      const rateSource =
        provider === "ARBIPAY" ||
        provider === "TWO_CAN" ||
        provider === "MULTIFLOW"
          ? "RAPIRA"
          : this.normalizeRubPaymentRateSource(service.rubPaymentRateSource);
      const payment = await this.exchangeService.createExternalRubQrPayment(
        {
          userId: user.id,
          externalId: this.buildExternalOrderId(service.id, invoiceId),
          amount,
          description:
            this.optionalString(body.description) ||
            `Digiseller invoice ${invoiceId}`,
        },
        {
          rubPaymentRateSource: rateSource,
          rubPaymentProvider: provider,
          externalPaymentServiceId: service.id,
          externalPaymentCostPercent: service.rubPaymentCostPercent,
          multiflowKycUserId: service.multiflowKycUserId,
          externalPaymentMarginPercent: service.rubPaymentMarginPercent,
        },
      );
      const paymentData = payment.data as any;

      await this.prisma.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: {
          exchangeId: paymentData.id,
          paymentId: paymentData.payment?.id,
          status: EXTERNAL_PAYMENT_STATUS.WAIT,
        },
      });

      return this.redirectToPayPage(response, service.id, invoice.id);
    } catch (error) {
      await this.prisma.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: {
          status: EXTERNAL_PAYMENT_STATUS.ERROR,
          lastStatusSendError:
            error instanceof Error ? error.message : String(error),
        },
      });

      throw error;
    }
  }

  async getDigisellerPaymentStatus(
    serviceId: string,
    query: Record<string, unknown>,
    request: Request,
  ) {
    const service = await this.getActiveDigisellerService(serviceId, request);
    const secret = this.secretCrypto.decrypt(service.secret)!;

    this.assertDigisellerSignature(query, secret, [
      "invoice_id",
      "seller_id",
      "amount",
      "currency",
    ]);

    if (
      service.sellerId &&
      query.seller_id &&
      String(query.seller_id) !== service.sellerId
    ) {
      throw new ForbiddenException("Invalid seller_id");
    }

    const invoiceId = this.requiredString(query.invoice_id, "invoice_id");
    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: {
        serviceId: service.id,
        invoiceId,
      },
    });

    if (!invoice) {
      return this.buildDigisellerStatusResponse(secret, {
        invoice_id: invoiceId,
        amount: this.formatAmount(
          Number(this.optionalString(query.amount) || 0),
        ),
        currency: (
          this.optionalString(query.currency) || CURRENCIES.RUB
        ).toUpperCase(),
        status: "error",
        error: "Payment was not found",
      });
    }

    const refreshed = await this.refreshExternalPaymentInvoiceStatus(invoice);

    await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: { rawStatusPayload: this.toJson(query) },
    });

    return this.buildDigisellerStatusResponse(secret, {
      invoice_id: refreshed.invoiceId,
      amount: this.formatAmount(refreshed.amount),
      currency: refreshed.currency,
      status: this.toDigisellerStatus(refreshed.status),
      error: refreshed.lastStatusSendError || "",
    });
  }

  async getDigisellerStandaloneConfig(
    serviceId: string,
    payload: Record<string, unknown>,
    request: Request,
  ) {
    const service = await this.getActiveDigisellerService(serviceId, request);
    const secret = this.secretCrypto.decrypt(service.secret)!;
    const signedKeys = this.optionalString(payload.seller_id)
      ? ["invoice_id", "seller_id", "amount", "currency"]
      : ["invoice_id", "amount", "currency", "payment_id"];

    this.assertDigisellerSignature(payload, secret, signedKeys);

    if (
      service.sellerId &&
      payload.seller_id &&
      String(payload.seller_id) !== service.sellerId
    ) {
      throw new ForbiddenException("Invalid seller_id");
    }

    return {
      service: {
        id: service.id,
        sellerId: service.sellerId,
        paymentMethodId: service.paymentMethodId,
        rubPaymentRateSource: this.normalizeRubPaymentRateSource(
          service.rubPaymentRateSource,
        ),
        rubPaymentProvider: this.normalizeRubPaymentProvider(
          service.rubPaymentProvider || service.rubPaymentRateSource,
        ),
        rubPaymentCostPercent: service.rubPaymentCostPercent,
        rubPaymentMarginPercent: service.rubPaymentMarginPercent,
      },
      digiseller: { verified: true },
    };
  }

  async initializeDigisellerStandalonePayment(
    serviceId: string,
    payload: Record<string, unknown>,
    request: Request,
  ) {
    const service = await this.getActiveDigisellerService(serviceId, request);
    const secret = this.secretCrypto.decrypt(service.secret)!;

    this.assertDigisellerSignature(payload, secret, [
      "invoice_id",
      "amount",
      "currency",
      "payment_id",
    ]);

    const invoiceId = this.requiredString(payload.invoice_id, "invoice_id");
    const amountText = this.requiredString(payload.amount, "amount");
    const currency = this.requiredString(
      payload.currency,
      "currency",
    ).toUpperCase();
    const amount = Number(amountText.replace(",", "."));

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Invalid amount");
    }

    const existing = await this.prisma.externalPaymentInvoice.findFirst({
      where: { serviceId: service.id, invoiceId },
    });
    const invoice = existing
      ? await this.prisma.externalPaymentInvoice.update({
          where: { id: existing.id },
          data: {
            amount,
            currency,
            description: this.optionalString(payload.description),
            email: this.optionalString(payload.email),
            lang: this.optionalString(payload.lang),
            digisellerPaymentId:
              this.optionalString(payload.payment_id) ||
              service.paymentMethodId,
            returnUrl: this.getSafeHttpUrl(
              this.optionalString(payload.return_url),
            ),
            rawInitPayload: this.toJson(payload),
          },
        })
      : await this.prisma.externalPaymentInvoice.create({
          data: {
            serviceId: service.id,
            invoiceId,
            amount,
            currency,
            description: this.optionalString(payload.description),
            email: this.optionalString(payload.email),
            lang: this.optionalString(payload.lang),
            digisellerPaymentId:
              this.optionalString(payload.payment_id) ||
              service.paymentMethodId,
            returnUrl: this.getSafeHttpUrl(
              this.optionalString(payload.return_url),
            ),
            rawInitPayload: this.toJson(payload),
          },
        });
    const token = this.buildStandaloneToken(
      secret,
      invoice.id,
      invoice.invoiceId,
    );

    return {
      invoice: {
        id: invoice.id,
        invoiceId: invoice.invoiceId,
        amount: this.formatAmount(invoice.amount),
        currency: invoice.currency,
        description: invoice.description || "",
        returnUrl: invoice.returnUrl || "",
        status: this.toDigisellerStatus(invoice.status),
        standaloneExternalId:
          invoice.standaloneExternalId ||
          this.buildExternalOrderId(service.id, invoice.invoiceId),
        paymentUrl: invoice.paymentUrl || "",
        qrUrl: invoice.qrUrl || "",
        providerPaymentId: invoice.providerPaymentId || "",
      },
      service: {
        id: service.id,
        paymentMethodId: service.paymentMethodId,
        rubPaymentRateSource: this.normalizeRubPaymentRateSource(
          service.rubPaymentRateSource,
        ),
        rubPaymentProvider: this.normalizeRubPaymentProvider(
          service.rubPaymentProvider || service.rubPaymentRateSource,
        ),
        rubPaymentCostPercent: service.rubPaymentCostPercent,
        rubPaymentMarginPercent: service.rubPaymentMarginPercent,
      },
      token,
    };
  }

  async updateDigisellerStandaloneProvider(
    serviceId: string,
    invoiceRecordId: string,
    payload: Record<string, unknown>,
  ) {
    const service = await this.prisma.externalPaymentService.findUnique({
      where: { id: serviceId },
    });
    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: { id: invoiceRecordId, serviceId },
    });

    if (!service || !invoice) {
      throw new NotFoundException("External payment invoice was not found");
    }

    const secret = this.secretCrypto.decrypt(service.secret)!;
    this.assertStandaloneToken(
      secret,
      invoice.id,
      invoice.invoiceId,
      this.optionalString(payload.token),
    );

    const providerStatus = this.optionalString(payload.providerStatus);
    const status =
      this.toExternalPaymentStatusFromProvider(providerStatus) ||
      EXTERNAL_PAYMENT_STATUS.WAIT;

    const updated = await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: {
        standaloneExternalId:
          this.optionalString(payload.standaloneExternalId) ||
          invoice.standaloneExternalId,
        providerPaymentId:
          this.optionalString(payload.providerPaymentId) ||
          invoice.providerPaymentId,
        paymentUrl:
          this.optionalString(payload.paymentUrl) || invoice.paymentUrl,
        qrUrl: this.optionalString(payload.qrUrl) || invoice.qrUrl,
        providerStatus: providerStatus || invoice.providerStatus,
        providerPayload: this.toJson(payload.providerPayload || payload),
        status,
        lastStatusSendError:
          status === EXTERNAL_PAYMENT_STATUS.ERROR
            ? this.optionalString(payload.error)
            : null,
      },
    });

    return { data: updated };
  }

  async createDigisellerStandaloneProvider(
    serviceId: string,
    invoiceRecordId: string,
    payload: Record<string, unknown>,
  ) {
    const service = await this.prisma.externalPaymentService.findUnique({
      where: { id: serviceId },
    });
    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: { id: invoiceRecordId, serviceId },
    });
    if (!service || !invoice) {
      throw new NotFoundException("External payment invoice was not found");
    }
    const secret = this.secretCrypto.decrypt(service.secret)!;
    this.assertStandaloneToken(
      secret,
      invoice.id,
      invoice.invoiceId,
      this.optionalString(payload.token),
    );
    return this.createStandaloneProvider(invoice, service, "digiseller");
  }

  async handleDigisellerStandaloneCallback(
    serviceId: string,
    payload: Record<string, unknown>,
  ) {
    const lookupId = this.firstString(payload, [
      "id_order",
      "idOrder",
      "external_id",
      "externalId",
      "order_id",
      "orderId",
      "payment_id",
      "paymentId",
      "externalPaymentId",
      "external_payment_id",
      "transaction_id",
      "transactionId",
      "id",
    ]);

    if (!lookupId) {
      throw new BadRequestException("Payment callback id is required");
    }

    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: {
        serviceId,
        OR: [
          { standaloneExternalId: lookupId },
          { providerPaymentId: lookupId },
          { invoiceId: lookupId },
        ],
      },
    });

    if (!invoice) {
      throw new NotFoundException("External payment invoice was not found");
    }

    const providerStatus = this.firstString(payload, [
      "Status",
      "status",
      "state",
      "payment_status",
      "providerStatus",
      "result",
    ]);
    const providerPaymentId = this.firstString(payload, [
      "id_order_glob",
      "payment_id",
      "paymentId",
      "transaction_id",
      "transactionId",
      "id",
    ]);
    const status =
      this.toExternalPaymentStatusFromProvider(providerStatus) ||
      invoice.status;
    const updated = await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: {
        status,
        providerStatus: providerStatus || invoice.providerStatus,
        providerPaymentId: providerPaymentId || invoice.providerPaymentId,
        callbackPayload: this.toJson(payload),
      },
    });

    return { data: updated };
  }

  async createPartnerPayment(
    body: Record<string, unknown>,
    headers: Record<string, string | string[] | undefined>,
    request: Request,
  ) {
    const auth = await this.authenticatePartnerRequest(headers, request, true);
    const amount = Number(String(body.amount ?? "").replace(",", "."));
    const currency = (
      this.optionalString(body.currency) || CURRENCIES.RUB
    ).toUpperCase();
    const externalId = this.requiredString(
      body.external_id ?? body.externalId,
      "external_id",
    );

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Invalid amount");
    }

    if (currency !== CURRENCIES.RUB) {
      throw new BadRequestException("Only RUB payments are supported");
    }

    const existing = await this.prisma.externalPaymentInvoice.findFirst({
      where: { partnerId: auth.partner.id, invoiceId: auth.idempotencyKey },
    });
    const invoice =
      existing ||
      (await this.prisma.externalPaymentInvoice.create({
        data: {
          serviceId: auth.partner.service.id,
          partnerId: auth.partner.id,
          invoiceId: auth.idempotencyKey,
          amount,
          currency,
          standaloneExternalId: externalId,
          description: this.optionalString(body.description),
          email: this.optionalString(body.email),
          lang: this.optionalString(body.lang),
          returnUrl: this.getSafeHttpUrl(this.optionalString(body.return_url)),
          rawInitPayload: this.toJson(body),
        },
      }));

    if (invoice.paymentId && (invoice.paymentUrl || invoice.qrUrl)) {
      return { data: await this.toApiInvoiceResponse(invoice) };
    }

    try {
      const created = await this.createStandaloneProvider(
        invoice,
        auth.partner.service,
        "api",
      );

      return { data: await this.toApiInvoiceResponse(created.data) };
    } catch (error) {
      await this.prisma.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: {
          status: EXTERNAL_PAYMENT_STATUS.ERROR,
          lastStatusSendError:
            error instanceof Error ? error.message : String(error),
        },
      });

      throw error;
    }
  }

  async calculatePartnerExchange(
    dto: CalculateExchangeDto,
    headers: Record<string, string | string[] | undefined>,
    request: Request,
  ) {
    await this.authenticatePartnerRequest(headers, request, false);

    const calculation = await this.exchangeService.calculate(dto);

    return {
      data: {
        fromCurrency: calculation.fromCurrency,
        toCurrency: calculation.toCurrency,
        fromAmount: calculation.fromAmount,
        toAmount: calculation.toAmount,
        rate: calculation.rate,
        rateFromAmount: calculation.rateFromAmount,
        rateToAmount: calculation.rateToAmount,
        rateId: calculation.rateId,
        receiveMethodId: calculation.receiveMethodId,
        exchangeMinAmount: calculation.exchangeMinAmount,
        rounded: calculation.rounded,
        roundingStep: calculation.roundingStep,
      },
    };
  }

  async getPartnerExchangeMethods(
    type: string | undefined,
    headers: Record<string, string | string[] | undefined>,
    request: Request,
  ) {
    await this.authenticatePartnerRequest(headers, request, false);

    if (type && type !== "PAYMENT" && type !== "RECEIVE") {
      throw new BadRequestException("type must be PAYMENT or RECEIVE");
    }

    return {
      data: await this.ratesService.getExchangeMethods(
        type ? { type: type as EXCHANGE_METHOD_TYPE } : undefined,
      ),
    };
  }

  async getPartnerPayment(
    externalId: string,
    headers: Record<string, string | string[] | undefined>,
    request: Request,
  ) {
    const auth = await this.authenticatePartnerRequest(headers, request, false);
    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: {
        partnerId: auth.partner.id,
        standaloneExternalId: externalId,
      },
    });

    if (!invoice) {
      throw new NotFoundException("Payment was not found");
    }

    const refreshed = await this.refreshExternalPaymentInvoiceStatus(invoice);

    return { data: await this.toApiInvoiceResponse(refreshed) };
  }

  async submitPartnerVerificationDecision(
    externalId: string,
    body: PartnerPaymentVerificationDecisionDto,
    headers: Record<string, string | string[] | undefined>,
    request: Request,
  ) {
    const auth = await this.authenticatePartnerRequest(headers, request, true);
    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: {
        partnerId: auth.partner.id,
        standaloneExternalId: externalId,
      },
    });

    if (!invoice?.paymentId || !invoice.exchangeId) {
      throw new NotFoundException("Payment was not found");
    }

    const decisionId = this.requiredString(body.decision_id, "decision_id");
    const diditSessionId = this.requiredString(
      body.didit_session_id,
      "didit_session_id",
    );
    const decision = body.decision;
    if (
      invoice.externalDecisionId &&
      invoice.externalDecisionId !== decisionId
    ) {
      throw new ConflictException(
        "A verification decision was already submitted",
      );
    }
    if (
      invoice.externalDecision &&
      invoice.externalDecision.toLowerCase() !== decision
    ) {
      throw new ConflictException(
        "A conflicting verification decision was submitted",
      );
    }
    if (invoice.diditSessionId && invoice.diditSessionId !== diditSessionId) {
      throw new ConflictException(
        "A different Didit session was already submitted",
      );
    }
    if (
      (decision === "approve" && invoice.externalDecision === "APPROVED") ||
      (decision === "reject" && invoice.externalDecision === "REJECTED")
    ) {
      return { data: await this.toApiInvoiceResponse(invoice) };
    }

    const identity =
      await this.diditVerification.getExternalPaymentIdentity(diditSessionId);

    if (decision === "approve" && !identity.approved) {
      throw new BadRequestException("Didit verification is not approved");
    }

    if (decision === "approve") {
      await this.attachApprovedExternalPaymentIdentity(
        invoice.id,
        identity,
        decisionId,
      );
      await this.exchangeService.confirmManualProviderPayment(
        invoice.paymentId,
        { allowMissingPayerIdentity: true },
      );
      const completed =
        await this.prisma.externalPaymentInvoice.findUniqueOrThrow({
          where: { id: invoice.id },
        });
      return { data: await this.toApiInvoiceResponse(completed) };
    }

    const rejected = await this.markExternalPaymentForAdminReview(
      invoice.id,
      identity,
      decisionId,
    );
    await this.sendExternalPaymentKycReview(rejected.id);
    return { data: await this.toApiInvoiceResponse(rejected) };
  }

  async resolveExternalPaymentKycReview(
    invoiceId: string,
    decision: "approve" | "cancel",
  ) {
    const invoice = await this.prisma.externalPaymentInvoice.findUnique({
      where: { id: invoiceId },
    });
    if (
      !invoice?.paymentId ||
      !invoice.diditSessionId ||
      invoice.externalDecision !== "REJECTED"
    ) {
      throw new NotFoundException("External payment review was not found");
    }

    if (decision === "cancel") {
      const payment = await this.prisma.payment.findUnique({
        where: { id: invoice.paymentId },
      });
      if (payment?.provider !== "doverkapay") {
        throw new BadRequestException("Payment cancellation is not available");
      }
      await this.exchangeService.requestDoverkaPayRefund(payment.id);
      const updated = await this.prisma.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: { externalDecision: "ADMIN_REJECTED" },
      });
      await this.updateExternalPaymentKycReviewMessages(updated.id, "canceled");
      return updated;
    }

    const identity = await this.diditVerification.getExternalPaymentIdentity(
      invoice.diditSessionId,
    );
    if (!identity.approved) {
      throw new BadRequestException("Didit verification is not approved");
    }
    await this.attachApprovedExternalPaymentIdentity(
      invoice.id,
      identity,
      invoice.externalDecisionId || `admin:${invoice.id}`,
      "ADMIN_APPROVED",
    );
    await this.exchangeService.confirmManualProviderPayment(invoice.paymentId, {
      allowMissingPayerIdentity: true,
    });
    const updated = await this.prisma.externalPaymentInvoice.findUniqueOrThrow({
      where: { id: invoice.id },
    });
    await this.updateExternalPaymentKycReviewMessages(updated.id, "approved");
    return updated;
  }

  async initializeApiStandalonePayment(
    payload: Record<string, unknown>,
    request: Request,
  ) {
    this.assertStandaloneGatewaySecret(request);
    const auth = this.getForwardedApiAuth(payload);
    const partner = await this.getActiveApiPartnerByKey(auth.apiKey);
    const service = partner.service;
    const secret = this.secretCrypto.decrypt(partner.secret)!;

    this.assertAllowedForwardedIp(service.allowedIps, auth.ip);
    this.assertAllowedForwardedIp(partner.allowedIps, auth.ip);
    this.assertExternalApiSignature(auth, secret);

    const body = this.decodeForwardedJsonBody(auth.bodyBase64);
    if (
      body.amount === undefined ||
      body.amount === null ||
      String(body.amount).trim() === ""
    ) {
      throw new BadRequestException("amount is required");
    }
    const amount = Number(String(body.amount).replace(",", "."));
    const currency = (
      this.optionalString(body.currency) || CURRENCIES.RUB
    ).toUpperCase();
    const idempotencyKey =
      auth.idempotencyKey ||
      this.optionalString(body.idempotency_key) ||
      this.optionalString(body.idempotencyKey);
    const partnerExternalId =
      this.optionalString(body.external_id) ||
      this.optionalString(body.externalId);

    if (!idempotencyKey) {
      throw new BadRequestException("X-Idempotency-Key is required");
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new BadRequestException("Invalid amount");
    }

    const existing = await this.prisma.externalPaymentInvoice.findFirst({
      where: {
        partnerId: partner.id,
        invoiceId: idempotencyKey,
      },
    });
    const invoice = existing
      ? await this.prisma.externalPaymentInvoice.update({
          where: { id: existing.id },
          data: {
            serviceId: service.id,
            partnerId: partner.id,
            amount,
            currency,
            standaloneExternalId: partnerExternalId || undefined,
            description: this.optionalString(body.description),
            email: this.optionalString(body.email),
            lang: this.optionalString(body.lang),
            returnUrl: this.getSafeHttpUrl(
              this.optionalString(body.return_url),
            ),
            rawInitPayload: this.toJson({
              body,
              auth: {
                apiKey: auth.apiKey,
                partnerId: partner.id,
                partnerTitle: partner.title,
                ip: auth.ip,
                path: auth.path,
                query: auth.query,
                timestamp: auth.timestamp,
              },
            }),
          },
        })
      : await this.prisma.externalPaymentInvoice.create({
          data: {
            serviceId: service.id,
            partnerId: partner.id,
            invoiceId: idempotencyKey,
            amount,
            currency,
            standaloneExternalId: partnerExternalId,
            description: this.optionalString(body.description),
            email: this.optionalString(body.email),
            lang: this.optionalString(body.lang),
            returnUrl: this.getSafeHttpUrl(
              this.optionalString(body.return_url),
            ),
            rawInitPayload: this.toJson({
              body,
              auth: {
                apiKey: auth.apiKey,
                partnerId: partner.id,
                partnerTitle: partner.title,
                ip: auth.ip,
                path: auth.path,
                query: auth.query,
                timestamp: auth.timestamp,
              },
            }),
          },
        });
    const token = this.buildStandaloneToken(
      secret,
      invoice.id,
      invoice.invoiceId,
    );

    return {
      invoice: {
        id: invoice.id,
        invoiceId: invoice.invoiceId,
        amount: this.formatAmount(invoice.amount),
        currency: invoice.currency,
        description: invoice.description || "",
        status: invoice.status.toLowerCase(),
        standaloneExternalId:
          invoice.standaloneExternalId ||
          this.buildApiExternalOrderId(service.id, invoice.invoiceId),
        paymentUrl: invoice.paymentUrl || "",
        qrUrl: invoice.qrUrl || "",
        returnUrl: invoice.returnUrl || "",
        providerPaymentId: invoice.providerPaymentId || "",
      },
      service: {
        id: service.id,
        title: service.title,
        rubPaymentRateSource: this.normalizeRubPaymentRateSource(
          service.rubPaymentRateSource,
        ),
        rubPaymentProvider: this.normalizeRubPaymentProvider(
          service.rubPaymentProvider || service.rubPaymentRateSource,
        ),
        rubPaymentCostPercent: service.rubPaymentCostPercent,
        rubPaymentMarginPercent: service.rubPaymentMarginPercent,
      },
      partner: {
        id: partner.id,
        title: partner.title,
        apiKey: partner.apiKey,
      },
      token,
    };
  }

  async updateApiStandaloneProvider(
    invoiceRecordId: string,
    payload: Record<string, unknown>,
    request: Request,
  ) {
    this.assertStandaloneGatewaySecret(request);

    const invoice = await this.prisma.externalPaymentInvoice.findUnique({
      where: { id: invoiceRecordId },
      include: { service: true, partner: true },
    });

    if (!invoice || !invoice.partnerId) {
      throw new NotFoundException("External payment invoice was not found");
    }

    const secret = this.secretCrypto.decrypt(
      invoice.partner?.secret || invoice.service.secret,
    )!;
    this.assertStandaloneToken(
      secret,
      invoice.id,
      invoice.invoiceId,
      this.optionalString(payload.token),
    );

    const providerStatus = this.optionalString(payload.providerStatus);
    const status =
      this.toExternalPaymentStatusFromProvider(providerStatus) ||
      EXTERNAL_PAYMENT_STATUS.WAIT;

    const updated = await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: {
        standaloneExternalId:
          this.optionalString(payload.standaloneExternalId) ||
          invoice.standaloneExternalId,
        providerPaymentId:
          this.optionalString(payload.providerPaymentId) ||
          invoice.providerPaymentId,
        paymentUrl:
          this.optionalString(payload.paymentUrl) || invoice.paymentUrl,
        qrUrl: this.optionalString(payload.qrUrl) || invoice.qrUrl,
        providerStatus: providerStatus || invoice.providerStatus,
        providerPayload: this.toJson(payload.providerPayload || payload),
        status,
        lastStatusSendError:
          status === EXTERNAL_PAYMENT_STATUS.ERROR
            ? this.optionalString(payload.error)
            : null,
      },
    });

    return { data: updated };
  }

  async createApiStandaloneProvider(
    invoiceRecordId: string,
    payload: Record<string, unknown>,
    request: Request,
  ) {
    this.assertStandaloneGatewaySecret(request);
    const invoice = await this.prisma.externalPaymentInvoice.findUnique({
      where: { id: invoiceRecordId },
      include: { service: true, partner: true },
    });
    if (!invoice || invoice.service.type !== "API") {
      throw new NotFoundException("External payment invoice was not found");
    }
    const secret = this.secretCrypto.decrypt(
      invoice.partner?.secret || invoice.service.secret,
    )!;
    this.assertStandaloneToken(
      secret,
      invoice.id,
      invoice.invoiceId,
      this.optionalString(payload.token),
    );
    return this.createStandaloneProvider(invoice, invoice.service, "api");
  }

  private async createStandaloneProvider(
    invoice: {
      id: string;
      invoiceId: string;
      amount: number;
      currency: string;
      status: EXTERNAL_PAYMENT_STATUS;
      description: string | null;
      standaloneExternalId: string | null;
      paymentId?: string | null;
      paymentUrl?: string | null;
      qrUrl?: string | null;
    },
    service: {
      id: string;
      rubPaymentRateSource: string;
      rubPaymentProvider?: string;
      multiflowKycUserId?: string | null;
      rubPaymentCostPercent: number;
      rubPaymentMarginPercent: number;
    },
    kind: "digiseller" | "api",
  ) {
    if (invoice.paymentId && (invoice.paymentUrl || invoice.qrUrl)) {
      return { data: invoice };
    }
    if (invoice.currency.toUpperCase() !== CURRENCIES.RUB) {
      throw new BadRequestException("Only RUB payments are supported");
    }
    const user = await this.getOrCreateTechnicalUser(service.id, kind);
    const externalId =
      invoice.standaloneExternalId ||
      (kind === "api"
        ? this.buildApiExternalOrderId(service.id, invoice.invoiceId)
        : this.buildExternalOrderId(service.id, invoice.invoiceId));
    const provider = this.normalizeRubPaymentProvider(
      service.rubPaymentProvider || service.rubPaymentRateSource,
    );
    const rateSource =
      provider === "ARBIPAY" ||
      provider === "TWO_CAN" ||
      provider === "MULTIFLOW"
        ? "RAPIRA"
        : this.normalizeRubPaymentRateSource(service.rubPaymentRateSource);
    const payment = await this.exchangeService.createExternalRubQrPayment(
      {
        userId: user.id,
        externalId,
        amount: invoice.amount,
        description: invoice.description || undefined,
      },
      {
        paymentMethod: kind === "api" ? "EXTERNAL_API" : "DIGISELLER",
        rubPaymentRateSource: rateSource,
        rubPaymentProvider: provider,
        externalPaymentServiceId: service.id,
        externalPaymentCostPercent: service.rubPaymentCostPercent,
        externalPaymentMarginPercent: service.rubPaymentMarginPercent,
        multiflowKycUserId: service.multiflowKycUserId,
      },
    );
    const data = payment.data as Record<string, any>;
    const providerPayment = data.payment || {};
    const updated = await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: {
        exchangeId: data.id,
        paymentId: providerPayment.id,
        standaloneExternalId: externalId,
        providerPaymentId:
          data.providerPaymentId || providerPayment.providerPaymentId,
        paymentUrl: data.paymentUrl || providerPayment.paymentUrl,
        qrUrl: data.qrUrl || providerPayment.qrUrl,
        providerStatus: "wait",
        providerPayload: this.toJson(data),
        status: EXTERNAL_PAYMENT_STATUS.WAIT,
      },
    });
    return { data: updated };
  }

  async getApiStandaloneStatus(
    payload: Record<string, unknown>,
    request: Request,
  ) {
    this.assertStandaloneGatewaySecret(request);
    const auth = this.getForwardedApiAuth(payload);
    const partner = await this.getActiveApiPartnerByKey(auth.apiKey);
    const service = partner.service;
    const secret = this.secretCrypto.decrypt(partner.secret)!;

    this.assertAllowedForwardedIp(service.allowedIps, auth.ip);
    this.assertAllowedForwardedIp(partner.allowedIps, auth.ip);
    this.assertExternalApiSignature(auth, secret);

    const params = new URLSearchParams(auth.query);
    const id = this.optionalString(params.get("id"));
    const externalId =
      this.optionalString(params.get("external_id")) ||
      this.optionalString(params.get("externalId"));
    const invoiceId =
      this.optionalString(params.get("invoice_id")) ||
      this.optionalString(params.get("idempotency_key")) ||
      this.optionalString(params.get("idempotencyKey"));

    if (!id && !externalId && !invoiceId) {
      throw new BadRequestException(
        "id, external_id or idempotency_key is required",
      );
    }

    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: {
        serviceId: service.id,
        partnerId: partner.id,
        OR: [
          ...(id ? [{ id }] : []),
          ...(externalId ? [{ standaloneExternalId: externalId }] : []),
          ...(invoiceId ? [{ invoiceId }] : []),
        ],
      },
    });

    if (!invoice) {
      throw new NotFoundException("Payment was not found");
    }

    const refreshed = await this.refreshExternalPaymentInvoiceStatus(invoice);

    await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: { rawStatusPayload: this.toJson(Object.fromEntries(params)) },
    });

    return { data: await this.toApiInvoiceResponse(refreshed) };
  }

  async handleApiStandaloneCallback(
    payload: Record<string, unknown>,
    request: Request,
  ) {
    this.assertStandaloneGatewaySecret(request);
    const lookupId = this.firstString(payload, [
      "id_order",
      "idOrder",
      "external_id",
      "externalId",
      "order_id",
      "orderId",
      "payment_id",
      "paymentId",
      "externalPaymentId",
      "external_payment_id",
      "transaction_id",
      "transactionId",
      "id",
    ]);

    if (!lookupId) {
      throw new BadRequestException("Payment callback id is required");
    }

    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: {
        partnerId: { not: null },
        OR: [
          { standaloneExternalId: lookupId },
          { providerPaymentId: lookupId },
          { invoiceId: lookupId },
        ],
      },
    });

    if (!invoice) {
      throw new NotFoundException("External payment invoice was not found");
    }

    const providerStatus = this.firstString(payload, [
      "Status",
      "status",
      "state",
      "payment_status",
      "providerStatus",
      "result",
    ]);
    const providerPaymentId = this.firstString(payload, [
      "id_order_glob",
      "payment_id",
      "paymentId",
      "transaction_id",
      "transactionId",
      "id",
    ]);
    const status =
      this.toExternalPaymentStatusFromProvider(providerStatus) ||
      invoice.status;
    const updated = await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: {
        status,
        providerStatus: providerStatus || invoice.providerStatus,
        providerPaymentId: providerPaymentId || invoice.providerPaymentId,
        callbackPayload: this.toJson(payload),
      },
    });

    return { data: await this.toApiInvoiceResponse(updated) };
  }

  async renderPaymentPage(
    serviceId: string,
    invoiceRecordId: string,
    response: Response,
  ) {
    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: { id: invoiceRecordId, serviceId },
    });

    if (!invoice) {
      throw new NotFoundException("Payment was not found");
    }

    const payment = invoice.paymentId
      ? await this.prisma.payment.findUnique({
          where: { id: invoice.paymentId },
        })
      : null;
    const hasQr = Boolean(this.getPaymentQrValue(payment, invoice.qrUrl));
    const qrImageUrl = `/api/external-payments/digiseller/${encodeURIComponent(
      serviceId,
    )}/pay/${encodeURIComponent(invoiceRecordId)}/qr`;
    const statusUrl = `/api/external-payments/digiseller/${encodeURIComponent(
      serviceId,
    )}/pay/${encodeURIComponent(invoiceRecordId)}/status`;
    const returnUrl = invoice.returnUrl || "";

    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.send(`<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Оплата заказа ${this.escapeHtml(invoice.invoiceId)}</title>
  <style>
    body{font-family:Arial,sans-serif;background:#f6f7fb;margin:0;padding:24px;color:#111827}
    .card{max-width:520px;margin:0 auto;background:#fff;border-radius:16px;padding:24px;box-shadow:0 8px 30px rgba(15,23,42,.12);text-align:center}
    .qr{max-width:280px;width:100%;border-radius:12px;margin:16px auto;display:block}
    .btn{display:inline-block;background:#111827;color:#fff;text-decoration:none;padding:12px 18px;border-radius:10px;margin-top:12px}
    .muted{color:#6b7280;font-size:14px}
  </style>
</head>
<body>
  <div class="card">
    <h1>Оплата заказа #${this.escapeHtml(invoice.invoiceId)}</h1>
    <p>Сумма: <b>${this.formatAmount(invoice.amount)} ${this.escapeHtml(invoice.currency)}</b></p>
    ${
      hasQr
        ? `<img class="qr" src="${this.escapeHtml(qrImageUrl)}" alt="QR для оплаты" />`
        : ""
    }
    ${hasQr ? "" : `<p class="muted">QR для оплаты пока не получен.</p>`}
    <p class="muted">После успешной оплаты страница вернет вас в Digiseller.</p>
  </div>
  <script>
    const returnUrl = ${JSON.stringify(returnUrl)};
    async function poll() {
      try {
        const response = await fetch(${JSON.stringify(statusUrl)}, { cache: "no-store" });
        const data = await response.json();
        if (data.status === "paid" && returnUrl) {
          window.location.href = returnUrl;
          return;
        }
      } catch (error) {}
      setTimeout(poll, 5000);
    }
    poll();
  </script>
</body>
</html>`);
  }

  async getPublicPaymentPageStatus(serviceId: string, invoiceRecordId: string) {
    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: { id: invoiceRecordId, serviceId },
      select: { status: true },
    });

    if (!invoice) {
      throw new NotFoundException("Payment was not found");
    }

    return { status: this.toDigisellerStatus(invoice.status) };
  }

  async getPublicPaymentQr(serviceId: string, invoiceRecordId: string) {
    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: { id: invoiceRecordId, serviceId },
    });

    if (!invoice) {
      throw new NotFoundException("Payment was not found");
    }

    const payment = invoice.paymentId
      ? await this.prisma.payment.findUnique({
          where: { id: invoice.paymentId },
          select: {
            paymentUrl: true,
            qrUrl: true,
            providerPayload: true,
          },
        })
      : null;
    const qrValue = this.getPaymentQrValue(payment, invoice.qrUrl);

    if (!qrValue) {
      throw new NotFoundException("Payment QR was not found");
    }

    return this.qrImages.resolveImage(qrValue);
  }

  async getPublicPaymentPageData(serviceId: string, invoiceRecordId: string) {
    const invoice = await this.prisma.externalPaymentInvoice.findFirst({
      where: { id: invoiceRecordId, serviceId },
    });

    if (!invoice) {
      throw new NotFoundException("Payment was not found");
    }

    const payment = invoice.paymentId
      ? await this.prisma.payment.findUnique({
          where: { id: invoice.paymentId },
          select: {
            paymentUrl: true,
            qrUrl: true,
            providerPayload: true,
            statusPayment: true,
          },
        })
      : null;

    return {
      invoiceId: invoice.invoiceId,
      amount: this.formatAmount(invoice.amount),
      currency: invoice.currency,
      description: invoice.description || "",
      status: this.toDigisellerStatus(invoice.status),
      paymentStatus: payment?.statusPayment || null,
      paymentUrl: payment?.paymentUrl || invoice.paymentUrl || "",
      qrUrl:
        this.getPaymentQrImageSrc(payment) ||
        this.qrImages.toImageSrc(invoice.qrUrl || invoice.paymentUrl || ""),
      returnUrl: invoice.returnUrl || "",
    };
  }

  private async getActiveDigisellerService(
    serviceId: string,
    request: Request,
  ) {
    const service = await this.prisma.externalPaymentService.findUnique({
      where: { id: serviceId },
    });

    if (!service || service.type !== "DIGISELLER" || !service.isActive) {
      throw new NotFoundException("External payment service is not connected");
    }

    this.assertAllowedIp(service.allowedIps, request);

    return service;
  }

  private assertDigisellerSignature(
    payload: Record<string, unknown>,
    secret: string,
    signedKeys?: string[],
  ) {
    const signable = this.flattenSignablePayload(payload, signedKeys);
    const signature =
      typeof payload.signature === "string" ? payload.signature : undefined;

    if (!verifyDigisellerSignature(signable, signature, secret)) {
      throw new ForbiddenException("Invalid Digiseller signature");
    }
  }

  private assertDigisellerSignatureIfPresent(
    payload: Record<string, unknown>,
    secret: string,
    signedKeys?: string[],
  ) {
    if (typeof payload.signature !== "string" || !payload.signature.trim()) {
      return;
    }

    this.assertDigisellerSignature(payload, secret, signedKeys);
  }

  private flattenSignablePayload(
    payload: Record<string, unknown>,
    signedKeys?: string[],
  ) {
    const entries = signedKeys
      ? signedKeys
          .filter((key) => payload[key] !== undefined)
          .map((key) => [key, payload[key]] as const)
      : Object.entries(payload);

    return Object.fromEntries(
      entries
        .filter(([, value]) => typeof value !== "object")
        .map(([key, value]) => [key, value == null ? "" : String(value)]),
    );
  }

  private buildDigisellerStatusResponse(
    secret: string,
    payload: {
      invoice_id: string;
      amount: string;
      currency: string;
      status: string;
      error?: string;
    },
  ) {
    return {
      ...payload,
      error: payload.error || "",
      signature: signDigisellerPayload(
        {
          invoice_id: payload.invoice_id,
          amount: payload.amount,
          currency: payload.currency,
          status: payload.status,
        },
        secret,
      ),
    };
  }

  private buildStandaloneToken(
    secret: string,
    invoiceRecordId: string,
    invoiceId: string,
  ) {
    return signDigisellerPayload(
      {
        invoice_id: invoiceId,
        invoice_record_id: invoiceRecordId,
      },
      secret,
    );
  }

  private assertStandaloneToken(
    secret: string,
    invoiceRecordId: string,
    invoiceId: string,
    token: string | null,
  ) {
    const expected = this.buildStandaloneToken(
      secret,
      invoiceRecordId,
      invoiceId,
    );

    if (!token || token.length !== expected.length || token !== expected) {
      throw new ForbiddenException("Invalid standalone payment token");
    }
  }

  /**
   * The provider callback is the fast path. Polling calls this reconciliation
   * as a recovery path when that callback was lost or delayed.
   */
  private async refreshExternalPaymentInvoiceStatus<
    T extends {
      id: string;
      paymentId?: string | null;
      status: EXTERNAL_PAYMENT_STATUS;
    },
  >(invoice: T): Promise<T> {
    if (!invoice.paymentId || invoice.status !== EXTERNAL_PAYMENT_STATUS.WAIT) {
      return invoice;
    }

    try {
      const paymentStatus =
        await this.exchangeService.refreshExternalPaymentStatus(
          invoice.paymentId,
        );
      const status = this.toExternalPaymentStatus(paymentStatus);

      if (!status || status === invoice.status) {
        return invoice;
      }

      return (await this.prisma.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: { status },
      })) as unknown as T;
    } catch (error) {
      console.warn("[external-payments:api] status refresh failed", {
        invoiceId: invoice.id,
        message: error instanceof Error ? error.message : String(error),
      });

      return invoice;
    }
  }

  private toExternalPaymentStatus(status: STATUS_EXCHANGE | null) {
    const map: Partial<Record<STATUS_EXCHANGE, EXTERNAL_PAYMENT_STATUS>> = {
      [STATUS_EXCHANGE.OK]: EXTERNAL_PAYMENT_STATUS.PAID,
      [STATUS_EXCHANGE.CANCELED]: EXTERNAL_PAYMENT_STATUS.CANCELED,
      [STATUS_EXCHANGE.REFUNDED]: EXTERNAL_PAYMENT_STATUS.REFUNDED,
      [STATUS_EXCHANGE.ERROR_ANTIFRAUD]: EXTERNAL_PAYMENT_STATUS.ERROR,
      [STATUS_EXCHANGE.ERROR_BANK]: EXTERNAL_PAYMENT_STATUS.ERROR,
      [STATUS_EXCHANGE.ERROR_INIT]: EXTERNAL_PAYMENT_STATUS.ERROR,
      [STATUS_EXCHANGE.TIMEOUT]: EXTERNAL_PAYMENT_STATUS.ERROR,
    };

    return status ? map[status] : undefined;
  }

  private toExternalPaymentStatusFromProvider(status?: string | null) {
    const normalized = String(status || "").toUpperCase();

    if (
      [
        "OK",
        "DONE",
        "SUCCESS",
        "SUCCEEDED",
        "PAID",
        "COMPLETED",
        "CONFIRMED",
      ].includes(normalized)
    ) {
      return EXTERNAL_PAYMENT_STATUS.PAID;
    }

    if (
      [
        "CANCELED",
        "CANCELLED",
        "FAILED",
        "DECLINED",
        "REJECTED",
        "CANCEL",
        "FAIL",
      ].includes(normalized)
    ) {
      return EXTERNAL_PAYMENT_STATUS.CANCELED;
    }

    if (["REFUNDED", "REFUND"].includes(normalized)) {
      return EXTERNAL_PAYMENT_STATUS.REFUNDED;
    }

    if (
      [
        "ERROR",
        "ERROR_BANK",
        "BANK_ERROR",
        "ERROR_ANTIFRAUD",
        "ANTIFRAUD_ERROR",
        "TIMEOUT",
        "EXPIRED",
      ].includes(normalized)
    ) {
      return EXTERNAL_PAYMENT_STATUS.ERROR;
    }

    return null;
  }

  private toDigisellerStatus(status: EXTERNAL_PAYMENT_STATUS) {
    const map: Record<EXTERNAL_PAYMENT_STATUS, string> = {
      WAIT: "wait",
      PAID: "paid",
      CANCELED: "canceled",
      REFUNDED: "refunded",
      ERROR: "error",
    };

    return map[status] || "wait";
  }

  private redirectToPayPage(
    response: Response,
    serviceId: string,
    invoiceRecordId: string,
  ) {
    return response.redirect(
      302,
      this.getPaymentPageUrl(serviceId, invoiceRecordId),
    );
  }

  private isDigisellerTestRequest(payload: Record<string, unknown>) {
    return String(payload.test || "").trim() === "1";
  }

  private isDigisellerConnectivityCheck(payload: Record<string, unknown>) {
    if (this.isDigisellerTestRequest(payload)) {
      return true;
    }

    return (
      !this.optionalString(payload.invoice_id) &&
      !this.optionalString(payload.amount) &&
      !this.optionalString(payload.currency) &&
      !this.optionalString(payload.payment_id) &&
      !this.optionalString(payload.signature)
    );
  }

  private sendDigisellerInitCheckResponse(response: Response) {
    response.setHeader("Content-Type", "text/plain; charset=utf-8");

    return response.status(200).send("OK");
  }

  private async getOrCreateTechnicalUser(
    serviceId: string,
    kind: "digiseller" | "api" = "digiseller",
  ) {
    const accountId = `external:${kind}:${serviceId}`;

    const existing = await this.prisma.user.findFirst({
      where: { accountId },
    });

    if (existing) {
      return existing;
    }

    return this.prisma.user.create({
      data: {
        accountId,
        username: `${kind}_${serviceId.slice(0, 8)}`,
        firstName: kind === "api" ? "API" : "Digiseller",
        lastName: "External payment",
      },
    });
  }

  private buildExternalOrderId(serviceId: string, invoiceId: string) {
    return `DG-${serviceId.slice(0, 8)}-${invoiceId}`.slice(0, 120);
  }

  private maskService<
    T extends { secret?: string | null; id: string; type?: string | null },
  >(service: T) {
    const publicApiUrl = this.getPublicApiUrl();
    const isApiService = service.type === "API";

    return {
      ...service,
      secret: null,
      hasSecret: Boolean(service.secret),
      rubPaymentApiKeyAuth: null,
      rubPaymentTerminalKey: null,
      hasRubPaymentApiKeyAuth: Boolean(
        (service as { rubPaymentApiKeyAuth?: string | null })
          .rubPaymentApiKeyAuth,
      ),
      hasRubPaymentTerminalKey: Boolean(
        (service as { rubPaymentTerminalKey?: string | null })
          .rubPaymentTerminalKey,
      ),
      paymentUrl: isApiService
        ? `${publicApiUrl}/api/partner/payments`
        : `${publicApiUrl}/api/external-payments/digiseller/${service.id}/init`,
      paymentStatusUrl: isApiService
        ? `${publicApiUrl}/api/partner/payments/{external_id}`
        : `${publicApiUrl}/api/external-payments/digiseller/${service.id}/status`,
      digisellerStatusCallbackUrl: "https://oplata.info/callback/api",
    };
  }

  private normalizeRubPaymentRateSource(value: unknown): "CBR" | "RAPIRA" {
    const normalized = String(value || "").toUpperCase();
    return normalized === "RAPIRA" ||
      normalized === "ARBIPAY" ||
      normalized === "TWO_CAN" ||
      normalized === "MULTIFLOW"
      ? "RAPIRA"
      : "CBR";
  }

  private normalizeRubPaymentProvider(value: unknown): RubPaymentProvider {
    const normalized = String(value || "")
      .trim()
      .toUpperCase();

    if (normalized === "ARBIPAY") return "ARBIPAY";
    if (normalized === "TWO_CAN" || normalized === "2CAN") return "TWO_CAN";
    if (normalized === "MULTIFLOW") return "MULTIFLOW";
    if (normalized === "DOVERKAPAY") return "DOVERKAPAY";
    if (normalized === "RAPIRA") return "RAPIRA";
    return "CBR";
  }

  private normalizeTelegramStatusChatId(value: unknown) {
    const chatId = this.optionalString(value);
    if (!chatId) return null;
    if (!/^-100\d+$/.test(chatId)) {
      throw new BadRequestException(
        "Telegram status channel ID must use the -100... format",
      );
    }
    return chatId;
  }

  private buildInvoiceQuery(query: Record<string, unknown>) {
    const page = Math.max(1, Number(query.page || 1));
    const limit = Math.min(500, Math.max(1, Number(query.limit || 25)));
    const serviceId = this.optionalString(query.serviceId);
    const partnerId = this.optionalString(query.partnerId);
    const serviceType = this.optionalString(query.serviceType);
    const apiKey = this.optionalString(query.apiKey);
    const status = this.optionalString(query.status)?.toUpperCase();
    const invoiceId = this.optionalString(query.invoiceId);
    const externalId = this.optionalString(query.externalId);
    const providerPaymentId = this.optionalString(query.providerPaymentId);
    const dateFrom = this.optionalDate(query.dateFrom);
    const dateTo = this.optionalDate(query.dateTo, true);
    const where: any = {
      ...(serviceId ? { serviceId } : {}),
      ...(partnerId ? { partnerId } : {}),
      ...(status && status in EXTERNAL_PAYMENT_STATUS ? { status } : {}),
      ...(invoiceId
        ? { invoiceId: { contains: invoiceId, mode: "insensitive" } }
        : {}),
      ...(externalId
        ? {
            standaloneExternalId: { contains: externalId, mode: "insensitive" },
          }
        : {}),
      ...(providerPaymentId
        ? {
            providerPaymentId: {
              contains: providerPaymentId,
              mode: "insensitive",
            },
          }
        : {}),
      ...(dateFrom || dateTo
        ? {
            createdAt: {
              ...(dateFrom ? { gte: dateFrom } : {}),
              ...(dateTo ? { lte: dateTo } : {}),
            },
          }
        : {}),
      ...(serviceType || apiKey
        ? {
            ...(serviceType ? { service: { is: { type: serviceType } } } : {}),
            ...(apiKey
              ? {
                  partner: {
                    is: { apiKey: { contains: apiKey, mode: "insensitive" } },
                  },
                }
              : {}),
          }
        : {}),
    };

    return { where, page, limit };
  }

  private optionalDate(value: unknown, endOfDay = false) {
    const text = this.optionalString(value);

    if (!text) return null;

    const date = new Date(text);

    if (Number.isNaN(date.getTime())) return null;

    if (endOfDay && /^\d{4}-\d{2}-\d{2}$/.test(text)) {
      date.setUTCHours(23, 59, 59, 999);
    }

    return date;
  }

  private toAdminInvoiceRow(invoice: {
    id: string;
    invoiceId: string;
    amount: number;
    currency: string;
    description?: string | null;
    standaloneExternalId?: string | null;
    providerPaymentId?: string | null;
    paymentUrl?: string | null;
    qrUrl?: string | null;
    providerStatus?: string | null;
    status: EXTERNAL_PAYMENT_STATUS;
    lastStatusSendError?: string | null;
    createdAt: Date;
    updatedAt: Date;
    service: {
      id: string;
      title: string;
      type: string;
      apiKey?: string | null;
      sellerId?: string | null;
      paymentMethodId?: string | null;
    };
    partner?: {
      id: string;
      title: string;
      apiKey: string;
    } | null;
  }) {
    return {
      id: invoice.id,
      serviceId: invoice.service.id,
      serviceTitle: invoice.service.title,
      serviceType: invoice.service.type,
      serviceSellerId: invoice.service.sellerId || "",
      servicePaymentMethodId: invoice.service.paymentMethodId || "",
      partnerId: invoice.partner?.id || "",
      partnerTitle: invoice.partner?.title || "",
      partnerApiKey: invoice.partner?.apiKey || "",
      sourceLabel:
        invoice.service.type === "API"
          ? `${invoice.service.title} / ${invoice.partner?.title || "без партнёра"}`
          : `${invoice.service.title} / Digiseller`,
      partnerInvoiceId: invoice.invoiceId,
      partnerExternalId: invoice.standaloneExternalId || "",
      providerPaymentId: invoice.providerPaymentId || "",
      providerStatus: invoice.providerStatus || "",
      amount: this.formatAmount(invoice.amount),
      currency: invoice.currency,
      status: invoice.status,
      description: invoice.description || "",
      paymentUrl: invoice.paymentUrl || "",
      qrUrl: invoice.qrUrl || "",
      lastStatusSendError: invoice.lastStatusSendError || "",
      createdAt: invoice.createdAt.toISOString(),
      updatedAt: invoice.updatedAt.toISOString(),
    };
  }

  private async assertExternalPaymentServiceExists(serviceId: string) {
    const service = await this.prisma.externalPaymentService.findFirst({
      where: { id: serviceId },
    });

    if (!service) {
      throw new NotFoundException("External payment service was not found");
    }
  }

  private async getActiveApiPartnerByKey(apiKey: string) {
    const partner = await this.prisma.externalPaymentPartner.findFirst({
      where: {
        apiKey,
        isActive: true,
        service: { is: { type: "API", isActive: true } },
      },
      include: { service: true },
    });

    if (!partner) {
      throw new ForbiddenException("Invalid API key");
    }

    return partner;
  }

  private async assertApiExternalPaymentServiceExists(serviceId: string) {
    const service = await this.prisma.externalPaymentService.findFirst({
      where: { id: serviceId, type: "API" },
    });

    if (!service) {
      throw new BadRequestException(
        "Partner must be linked to an API external payment service",
      );
    }
  }

  private async authenticatePartnerRequest(
    headers: Record<string, string | string[] | undefined>,
    request: Request,
    requiresIdempotencyKey: boolean,
  ) {
    const apiKey = this.requiredString(
      this.headerString(headers, "x-api-key"),
      "X-API-Key",
    );
    const timestamp = this.requiredString(
      this.headerString(headers, "x-timestamp"),
      "X-Timestamp",
    );
    const signature = this.requiredString(
      this.headerString(headers, "x-signature"),
      "X-Signature",
    )
      .replace(/^sha256=/i, "")
      .toLowerCase();
    const idempotencyKey = this.headerString(headers, "x-idempotency-key");

    if (requiresIdempotencyKey && !idempotencyKey) {
      throw new BadRequestException("X-Idempotency-Key is required");
    }

    const partner = await this.getActiveApiPartnerByKey(apiKey);
    const secret = this.secretCrypto.decrypt(partner.secret)!;
    const requestTimestamp = Number(timestamp);

    if (
      !Number.isFinite(requestTimestamp) ||
      Math.abs(Date.now() / 1000 - requestTimestamp) > 300
    ) {
      throw new ForbiddenException("Request timestamp is expired");
    }

    const rawBody =
      (request as Request & { rawBody?: Buffer }).rawBody?.toString("utf8") ||
      "";
    const originalUrl = request.originalUrl || request.url || "";
    const queryIndex = originalUrl.indexOf("?");
    const path =
      queryIndex === -1 ? originalUrl : originalUrl.slice(0, queryIndex);
    const query = queryIndex === -1 ? "" : originalUrl.slice(queryIndex + 1);
    const expected = createHmac("sha256", secret)
      .update(
        [
          request.method.toUpperCase(),
          path,
          query,
          rawBody,
          timestamp,
          idempotencyKey,
        ].join("\n"),
      )
      .digest("hex");

    if (!this.safeEquals(expected, signature)) {
      throw new ForbiddenException("Invalid request signature");
    }

    return { partner, idempotencyKey };
  }

  private maskPartner<
    T extends {
      secret?: string | null;
      service?: { title?: string | null; type?: string | null } | null;
    },
  >(partner: T) {
    return {
      ...partner,
      secret: null,
      hasSecret: Boolean(partner.secret),
      serviceTitle: partner.service?.title || "",
      serviceType: partner.service?.type || "",
    };
  }

  private assertStandaloneGatewaySecret(request: Request) {
    const expected = process.env.EXTERNAL_PAYMENT_STANDALONE_GATEWAY_SECRET;

    if (!expected?.trim()) {
      throw new ForbiddenException(
        "External payment standalone gateway secret is not configured",
      );
    }

    const received = this.headerString(
      request.headers,
      "x-ex88-gateway-secret",
    );

    if (!this.safeEquals(expected, received)) {
      throw new ForbiddenException("Invalid standalone gateway secret");
    }
  }

  private getForwardedApiAuth(payload: Record<string, unknown>) {
    const apiKey = this.requiredString(payload.apiKey, "apiKey");
    const timestamp = this.requiredString(payload.timestamp, "timestamp");
    const signature = this.requiredString(payload.signature, "signature")
      .replace(/^sha256=/i, "")
      .toLowerCase();
    const method = (
      this.optionalString(payload.method) || "POST"
    ).toUpperCase();
    const path = this.optionalString(payload.path) || "/payment-api";
    const query = this.optionalString(payload.query) || "";
    const bodyBase64 = this.optionalString(payload.bodyBase64) || "";
    const idempotencyKey = this.optionalString(payload.idempotencyKey) || "";
    const ip = this.optionalString(payload.ip) || "";

    return {
      apiKey,
      timestamp,
      signature,
      method,
      path,
      query,
      bodyBase64,
      idempotencyKey,
      ip,
    };
  }

  private assertExternalApiSignature(
    auth: ReturnType<ExternalPaymentsService["getForwardedApiAuth"]>,
    secret: string,
  ) {
    const timestamp = Number(auth.timestamp);

    if (!Number.isFinite(timestamp)) {
      throw new ForbiddenException("Invalid X-Timestamp");
    }

    if (Math.abs(Date.now() / 1000 - timestamp) > 300) {
      throw new ForbiddenException("Request timestamp is expired");
    }

    const rawBody = Buffer.from(auth.bodyBase64 || "", "base64").toString(
      "utf8",
    );
    const signaturePayload = [
      auth.method,
      auth.path,
      auth.query,
      rawBody,
      auth.timestamp,
      auth.idempotencyKey,
    ].join("\n");
    const expected = createHmac("sha256", secret)
      .update(signaturePayload)
      .digest("hex");

    if (!this.safeEquals(expected, auth.signature)) {
      throw new ForbiddenException("Invalid request signature");
    }
  }

  private decodeForwardedJsonBody(bodyBase64: string) {
    const rawBody = Buffer.from(bodyBase64 || "", "base64").toString("utf8");

    try {
      const parsed = JSON.parse(rawBody || "{}");

      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("JSON object is required");
      }

      return parsed as Record<string, unknown>;
    } catch {
      throw new BadRequestException("JSON body is required");
    }
  }

  private assertAllowedForwardedIp(allowedIps: string[], ip?: string) {
    if (!allowedIps.length) return;

    if (!ip || !allowedIps.includes(ip)) {
      throw new ForbiddenException("IP is not allowed");
    }
  }

  private headerString(
    headers: Record<string, string | string[] | undefined>,
    name: string,
  ) {
    const value = headers[name];

    return Array.isArray(value) ? value[0] || "" : value || "";
  }

  private safeEquals(expected: string, received: string) {
    const expectedBuffer = Buffer.from(expected);
    const receivedBuffer = Buffer.from(received || "");

    return (
      expectedBuffer.length === receivedBuffer.length &&
      timingSafeEqual(expectedBuffer, receivedBuffer)
    );
  }

  private buildApiExternalOrderId(serviceId: string, invoiceId: string) {
    return `API-${serviceId.slice(0, 8)}-${invoiceId || randomUUID()}`.slice(
      0,
      120,
    );
  }

  private async attachApprovedExternalPaymentIdentity(
    invoiceId: string,
    identity: Awaited<
      ReturnType<DiditVerificationService["getExternalPaymentIdentity"]>
    >,
    decisionId: string,
    externalDecision = "APPROVED",
  ) {
    if (!identity.passport) {
      throw new BadRequestException(
        "Didit verification has no document number",
      );
    }

    return this.prisma.$transaction(async (tx) => {
      const invoice = await tx.externalPaymentInvoice.findUnique({
        where: { id: invoiceId },
      });
      if (!invoice?.paymentId || !invoice.exchangeId) {
        throw new NotFoundException("Payment was not found");
      }
      const payment = await tx.payment.findUnique({
        where: { id: invoice.paymentId },
      });
      const reviewStatuses: STATUS_EXCHANGE[] = [
        STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
        STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
      ];
      if (!payment || !reviewStatuses.includes(payment.statusPayment)) {
        throw new BadRequestException("Payment is not awaiting verification");
      }

      const existingUser = await tx.user.findFirst({
        where: {
          passport: { equals: identity.passport, mode: "insensitive" },
        },
        orderBy: { createdAt: "asc" },
      });
      const userData = {
        ...(identity.firstName ? { firstName: identity.firstName } : {}),
        ...(identity.lastName ? { lastName: identity.lastName } : {}),
        ...(identity.phone ? { phone: identity.phone } : {}),
        passport: identity.passport,
        diditSessionId: identity.sessionId,
        diditStatus: identity.status,
        diditPayload: identity.payload as any,
        diditVerifiedAt: new Date(),
        startVerify: START_VERIFY.SUCCESS,
        verify: STATUS_VERIFY.FULL,
        error: null,
      };
      const user = existingUser
        ? await tx.user.update({
            where: { id: existingUser.id },
            data: userData,
          })
        : await tx.user.create({ data: userData });

      await tx.payment.update({
        where: { id: payment.id },
        data: { userId: user.id },
      });
      await tx.exchange.update({
        where: { id: invoice.exchangeId },
        data: { userId: user.id },
      });
      await tx.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: {
          externalDecisionId: decisionId,
          externalDecision,
          diditSessionId: identity.sessionId,
          diditPayload: identity.payload as any,
          verifiedUserId: user.id,
        },
      });
      return user;
    });
  }

  private async markExternalPaymentForAdminReview(
    invoiceId: string,
    identity: Awaited<
      ReturnType<DiditVerificationService["getExternalPaymentIdentity"]>
    >,
    decisionId: string,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const invoice = await tx.externalPaymentInvoice.findUnique({
        where: { id: invoiceId },
      });
      if (!invoice?.paymentId || !invoice.exchangeId) {
        throw new NotFoundException("Payment was not found");
      }
      const payment = await tx.payment.findUnique({
        where: { id: invoice.paymentId },
      });
      const reviewStatuses: STATUS_EXCHANGE[] = [
        STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA,
        STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
      ];
      if (!payment || !reviewStatuses.includes(payment.statusPayment)) {
        throw new BadRequestException("Payment is not awaiting verification");
      }
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          statusPayment: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
        },
      });
      await tx.exchange.update({
        where: { id: invoice.exchangeId },
        data: {
          statusExchange: STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA,
        },
      });
      return tx.externalPaymentInvoice.update({
        where: { id: invoice.id },
        data: {
          externalDecisionId: decisionId,
          externalDecision: "REJECTED",
          diditSessionId: identity.sessionId,
          diditPayload: identity.payload as any,
        },
      });
    });
  }

  private async sendExternalPaymentKycReview(invoiceId: string) {
    const invoice = await this.prisma.externalPaymentInvoice.findUnique({
      where: { id: invoiceId },
    });
    if (!invoice?.paymentId) return;
    const payment = await this.prisma.payment.findUnique({
      where: { id: invoice.paymentId },
    });
    if (!payment) return;

    const identity = this.toRecord(invoice.diditPayload);
    const [message, approveButton, cancelButton] = await Promise.all([
      this.telegramMessage.renderTemplate(
        "EXTERNAL_PAYMENT_KYC_REVIEW_REQUIRED",
        {
          paymentId: this.escapeHtml(
            invoice.standaloneExternalId || invoice.invoiceId,
          ),
          amount: this.escapeHtml(
            `${payment.fromAmount} ${payment.fromCurrency}`,
          ),
          payerName: this.escapeHtml(
            this.getDeclaredPayerName(payment.callbackPayload) || "не передано",
          ),
          diditName: this.escapeHtml(
            this.getDiditIdentityName(identity) || "не передано",
          ),
          diditStatus: this.escapeHtml(
            this.getDiditIdentityStatus(identity) || "UNKNOWN",
          ),
        },
      ),
      this.telegramButton.callbackButton(
        "EXTERNAL_PAYMENT_KYC_REVIEW_APPROVE",
        `extkyc:approve:${invoice.id}`,
      ),
      payment.provider === "doverkapay"
        ? this.telegramButton.callbackButton(
            "EXTERNAL_PAYMENT_KYC_REVIEW_CANCEL",
            `extkyc:cancel:${invoice.id}`,
          )
        : Promise.resolve(null),
    ]);
    const keyboard = [
      [approveButton],
      ...(cancelButton ? [[cancelButton]] : []),
    ];
    const bots = await this.prisma.telegramBot.findMany({
      where: {
        functionality: TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_QR,
        isActive: true,
      },
      select: { id: true, botToken: true, allowedAdminIds: true },
    });
    const messages: Array<{
      botId: string;
      chatId: string;
      messageId: number;
    }> = [];

    for (const botConfig of bots) {
      const admins = await this.prisma.admin.findMany({
        where: {
          telegramId: { not: null },
          OR: [
            { id: { in: botConfig.allowedAdminIds } },
            { role: ADMIN_ROLES.SUPER_ADMIN },
            { hasSuperAdminAccess: true },
          ],
        },
        select: { telegramId: true },
      });
      const token = this.secretCrypto.decrypt(botConfig.botToken);
      if (!token) continue;
      const bot = new Telegraf(token);
      await Promise.all(
        admins.map(async (admin) => {
          if (!admin.telegramId) return;
          try {
            const sent = await bot.telegram.sendMessage(
              admin.telegramId,
              message,
              {
                parse_mode: "HTML",
                reply_markup: Markup.inlineKeyboard(keyboard).reply_markup,
              },
            );
            messages.push({
              botId: botConfig.id,
              chatId: admin.telegramId,
              messageId: sent.message_id,
            });
          } catch (error) {
            this.logger.error("QR admin review delivery failed", {
              invoiceId,
              botId: botConfig.id,
              message: error instanceof Error ? error.message : String(error),
            });
          }
        }),
      );
    }
    await this.prisma.externalPaymentInvoice.update({
      where: { id: invoice.id },
      data: { manualReviewMessages: this.toJson(messages) },
    });
  }

  private async updateExternalPaymentKycReviewMessages(
    invoiceId: string,
    outcome: "approved" | "canceled",
  ) {
    const invoice = await this.prisma.externalPaymentInvoice.findUnique({
      where: { id: invoiceId },
    });
    if (!invoice) return;
    const targets = Array.isArray(invoice.manualReviewMessages)
      ? invoice.manualReviewMessages
      : [];
    const message = await this.telegramMessage.renderTemplate(
      outcome === "approved"
        ? "EXTERNAL_PAYMENT_KYC_REVIEW_APPROVED"
        : "EXTERNAL_PAYMENT_KYC_REVIEW_REFUND_REQUESTED",
      {
        paymentId: this.escapeHtml(
          invoice.standaloneExternalId || invoice.invoiceId,
        ),
      },
    );
    await Promise.all(
      targets.map(async (target) => {
        const review = this.toRecord(target);
        const botId = this.optionalString(review?.botId);
        const chatId = this.optionalString(review?.chatId);
        const messageId = Number(review?.messageId);
        if (!botId || !chatId || !Number.isInteger(messageId)) return;
        const botConfig = await this.prisma.telegramBot.findUnique({
          where: { id: botId },
          select: { botToken: true },
        });
        const token = this.secretCrypto.decrypt(botConfig?.botToken);
        if (!token) return;
        await new Telegraf(token).telegram
          .editMessageText(chatId, messageId, undefined, message, {
            parse_mode: "HTML",
            reply_markup: { inline_keyboard: [] },
          })
          .catch(() => undefined);
      }),
    );
  }

  private getDeclaredPayerName(callbackPayload: unknown) {
    const root = this.toRecord(callbackPayload);
    const callback =
      this.toRecord(root?.latestCallback) ||
      this.toRecord(root?.callback) ||
      root;
    return (
      this.firstString(this.toRecord(callback?.payer), [
        "declared_name",
        "provider_name",
      ]) || this.firstString(callback, ["payer_name"])
    );
  }

  private getDiditIdentityName(payload: Record<string, unknown> | null) {
    return (
      this.firstString(payload, ["fullName"]) ||
      [
        this.firstString(payload, ["firstName"]),
        this.firstString(payload, ["lastName"]),
      ]
        .filter(Boolean)
        .join(" ")
    );
  }

  private getDiditIdentityStatus(payload: Record<string, unknown> | null) {
    return this.firstString(payload, ["status"]);
  }

  private async toApiInvoiceResponse(invoice: {
    id: string;
    invoiceId: string;
    amount: number;
    currency: string;
    status: EXTERNAL_PAYMENT_STATUS;
    description?: string | null;
    standaloneExternalId?: string | null;
    paymentId?: string | null;
    providerPaymentId?: string | null;
    paymentUrl?: string | null;
    qrUrl?: string | null;
    returnUrl?: string | null;
    lastStatusSendError?: string | null;
    createdAt?: Date;
    updatedAt?: Date;
  }) {
    const payment = invoice.paymentId
      ? await this.prisma.payment.findUnique({
          where: { id: invoice.paymentId },
          include: { exchange: true },
        })
      : null;
    const exchange = payment?.exchange;
    return {
      id: invoice.id,
      idempotencyKey: invoice.invoiceId,
      externalId: invoice.standaloneExternalId || "",
      amount: this.formatAmount(invoice.amount),
      currency: invoice.currency,
      status: this.toPartnerPaymentStatus(
        payment?.statusPayment,
        invoice.status,
      ),
      rate: exchange?.rate || payment?.rate || null,
      from_currency: exchange?.fromCurrency || payment?.fromCurrency || null,
      to_currency: exchange?.toCurrency || payment?.toCurrency || null,
      from_amount: exchange
        ? this.formatAmount(exchange.fromAmount)
        : payment
          ? this.formatAmount(payment.fromAmount)
          : null,
      to_amount: exchange
        ? this.formatAmount(exchange.toAmount)
        : payment
          ? this.formatAmount(payment.toAmount)
          : null,
      declared_name: payment
        ? this.getDeclaredPayerName(payment.callbackPayload)
        : null,
      description: invoice.description || "",
      providerPaymentId: invoice.providerPaymentId || "",
      paymentUrl: invoice.paymentUrl || "",
      qrUrl: invoice.qrUrl || "",
      returnUrl: invoice.returnUrl || "",
      error: invoice.lastStatusSendError || "",
      createdAt: invoice.createdAt?.toISOString?.() || "",
      updatedAt: invoice.updatedAt?.toISOString?.() || "",
    };
  }

  private toPartnerPaymentStatus(
    paymentStatus: STATUS_EXCHANGE | null | undefined,
    invoiceStatus: EXTERNAL_PAYMENT_STATUS,
  ) {
    if (paymentStatus) return paymentStatus.toLowerCase();

    const fallback: Record<EXTERNAL_PAYMENT_STATUS, STATUS_EXCHANGE> = {
      [EXTERNAL_PAYMENT_STATUS.WAIT]: STATUS_EXCHANGE.IN_PROGRESS,
      [EXTERNAL_PAYMENT_STATUS.PAID]: STATUS_EXCHANGE.OK,
      [EXTERNAL_PAYMENT_STATUS.CANCELED]: STATUS_EXCHANGE.CANCELED,
      [EXTERNAL_PAYMENT_STATUS.REFUNDED]: STATUS_EXCHANGE.REFUNDED,
      [EXTERNAL_PAYMENT_STATUS.ERROR]: STATUS_EXCHANGE.ERROR_INIT,
    };
    return fallback[invoiceStatus].toLowerCase();
  }

  private assertAllowedIp(allowedIps: string[], request: Request) {
    if (!allowedIps.length) return;

    const ip = this.getRequestIp(request);

    if (!allowedIps.includes(ip)) {
      throw new ForbiddenException("IP is not allowed");
    }
  }

  private getRequestIp(request: Request) {
    const forwardedFor = request.headers["x-forwarded-for"];
    const raw = Array.isArray(forwardedFor)
      ? forwardedFor[0]
      : forwardedFor?.split(",")[0];

    return (raw || request.ip || "").replace(/^::ffff:/, "").trim();
  }

  private requiredString(value: unknown, field: string) {
    if (typeof value !== "string" || !value.trim()) {
      throw new BadRequestException(`${field} is required`);
    }

    return value.trim();
  }

  private optionalString(value: unknown) {
    return typeof value === "string" && value.trim() ? value.trim() : null;
  }

  private getSafeHttpUrl(value?: string | null) {
    if (!value) return null;

    try {
      const url = new URL(value);

      return url.protocol === "http:" || url.protocol === "https:"
        ? url.toString()
        : null;
    } catch {
      return null;
    }
  }

  private formatAmount(value: number) {
    return Number(value || 0).toFixed(2);
  }

  private getPaymentQrValue(
    payment?: {
      paymentUrl?: string | null;
      qrUrl?: string | null;
      providerPayload?: unknown;
    } | null,
    fallbackQrUrl?: string | null,
  ) {
    const directQr = this.optionalString(payment?.qrUrl);

    if (directQr) return directQr;

    const fallbackQr = this.optionalString(fallbackQrUrl);

    if (fallbackQr) return fallbackQr;

    const payload = this.toRecord(payment?.providerPayload);
    const response = this.toRecord(payload?.response);
    const value = this.toRecord(response?.value);
    const paymentDetails = this.toRecord(value?.paymentDetails);
    const provider = this.toRecord(paymentDetails?.provider);

    const payloadQr =
      this.firstString(provider, [
        "qrImageUrl",
        "qrUrl",
        "qrImageBase64",
        "qrPayload",
      ]) ||
      this.firstString(paymentDetails, [
        "qrImageUrl",
        "qrUrl",
        "qrImageBase64",
        "qrPayload",
      ]) ||
      this.firstString(value, [
        "qrImageUrl",
        "qrUrl",
        "qrImageBase64",
        "qrPayload",
      ]) ||
      this.firstString(response, [
        "qrImageUrl",
        "qrUrl",
        "qrImageBase64",
        "qrPayload",
      ]) ||
      this.firstString(payload, [
        "qrImageUrl",
        "qrUrl",
        "qrImageBase64",
        "qrPayload",
      ]);

    if (payloadQr) return payloadQr;

    const paymentUrl = this.optionalString(payment?.paymentUrl);

    return paymentUrl || "";
  }

  private getPaymentQrImageSrc(
    payment?: {
      paymentUrl?: string | null;
      qrUrl?: string | null;
      providerPayload?: unknown;
    } | null,
    fallbackQrUrl?: string | null,
  ) {
    const qrValue = this.getPaymentQrValue(payment, fallbackQrUrl);

    return qrValue ? this.qrImages.toImageSrc(qrValue) : "";
  }

  private firstString(
    source: Record<string, unknown> | null | undefined,
    keys: string[],
  ) {
    if (!source) return null;

    for (const key of keys) {
      const value = this.optionalString(source[key]);

      if (value) return value;
    }

    return null;
  }

  private toRecord(value: unknown) {
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  }

  private getPublicApiUrl() {
    return (
      process.env.PUBLIC_API_URL ||
      process.env.APP_URL_API ||
      process.env.APP_URL ||
      ""
    ).replace(/\/$/, "");
  }

  private getPaymentPageUrl(serviceId: string, invoiceRecordId: string) {
    const siteUrl = this.getPublicSiteUrl();
    const path = `/ru/pay/digiseller/${encodeURIComponent(
      serviceId,
    )}/${encodeURIComponent(invoiceRecordId)}`;

    if (siteUrl) {
      return `${siteUrl}${path}`;
    }

    return `/api/external-payments/digiseller/${encodeURIComponent(
      serviceId,
    )}/pay/${encodeURIComponent(invoiceRecordId)}`;
  }

  private getPublicSiteUrl() {
    return (
      process.env.EXTERNAL_PAYMENT_SITE_URL ||
      process.env.PUBLIC_SITE_URL ||
      process.env.FRONTEND_URL ||
      process.env.APP_FRONTEND_URL ||
      ""
    ).replace(/\/$/, "");
  }

  private toJson(value: unknown) {
    return JSON.parse(JSON.stringify(value || {}));
  }

  private escapeHtml(value: string) {
    return value
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }
}
