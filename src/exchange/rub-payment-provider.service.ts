/* eslint-disable no-console */
import {
  BadRequestException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import axios, { AxiosError } from "axios";
import { Buffer } from "buffer";
// eslint-disable-next-line @typescript-eslint/no-require-imports
import FormData = require("form-data");
import { randomUUID } from "crypto";
import {
  createHash,
  createHmac,
  createPrivateKey,
  createSign,
  timingSafeEqual,
} from "crypto";
import { PrismaService } from "src/prisma/prisma.service";
import { ENV_KEYS, PAYMENT_PROVIDERS } from "src/shared/constants/currencies";
import { sleep } from "src/shared/lib/sleep";

type CreateRubPaymentParams = {
  externalId: string;
  amount: number;
  currency?: string;
  callbackUrl: string;
  description?: string | null;
  customer?: {
    id: string;
    externalId: string;
    firstName?: string | null;
    lastName?: string | null;
    email?: string | null;
    phone?: string | null;
    address?: string | null;
    idNumber?: string | null;
  };
  multiflowKyc?: {
    externalId: string;
    fullName?: string | null;
    phone?: string;
    document: { buffer: Buffer; filename: string };
    selfie: { buffer: Buffer; filename: string };
  };
  rateSource?: RubPaymentRateSource;
  provider?: RubPaymentProvider;
  rubPaymentEnv?: RubPaymentEnv;
};

export type RubPaymentRateSource = "CBR" | "RAPIRA";
export type RubPaymentProvider =
  | "CBR"
  | "RAPIRA"
  | "ARBIPAY"
  | "TWO_CAN"
  | "MULTIFLOW"
  | "DOVERKAPAY";
export type QrPaymentProviderScope = "admin" | "staff";

export type RubPaymentEnv = {
  apiUrl: string;
  apiKeyAuth: string;
  terminalName: string;
  terminalKey: string;
};

type NspkPaymentEnv = {
  apiUrl: string;
  name: string;
  merchant: string;
  secret: string;
};

type TwoCanPaymentEnv = {
  apiUrl: string;
  shopId: string;
  secretKey: string;
  callbackUrl?: string;
  returnUrl: string;
  test: boolean;
};
type MultiflowPaymentEnv = {
  apiUrl: string;
  apiKey: string;
  pointId: number;
  test: boolean;
};
type DoverkaPayPaymentEnv = {
  apiUrl: string;
  apiKey: string;
  returnUrl?: string;
};
type DoverkaPayCurrency = {
  currency_id: number;
  currency_name?: string | null;
  symbol?: string | null;
  is_active?: boolean | null;
};

const DOVERKAPAY_QR_SETTLEMENT_CURRENCY = "USD";

type RubPaymentProviderResponse = {
  provider: string;
  providerPaymentId?: string;
  paymentUrl?: string;
  qrUrl?: string;
  paymentUrl2?: string;
  qrUrl2?: string;
  qrCookie?: string;
  status?: string;
  raw: Record<string, unknown>;
};

export type NspkPaymentStatusItem = {
  id?: string;
  providerPaymentId?: string;
  externalPaymentId?: string;
  status?: string;
  providerStatus?: string | null;
  providerExpectedAmount?: number | null;
  providerActualAmount?: number | null;
  updatedAt?: string;
  error?: unknown;
  raw: Record<string, unknown>;
};

export type ArbipayPaymentStatusItem = {
  id?: string;
  status?: string;
  providerPaymentId?: string;
  qrUrl?: string;
  paymentUrl?: string;
  raw: Record<string, unknown>;
};

export type TwoCanPaymentStatusItem = {
  id?: string;
  status?: string;
  providerPaymentId?: string;
  qrUrl?: string;
  paymentUrl?: string;
  raw: Record<string, unknown>;
};
export type MultiflowPaymentStatusItem = TwoCanPaymentStatusItem;
export type DoverkaPayPaymentStatusItem = TwoCanPaymentStatusItem;

export type ArbipayWebhookSignatureInspection = {
  accepted: boolean;
  signaturePresent: boolean;
  signatureLength: number;
  signatureLooksHex: boolean;
  rawBodyAvailable: boolean;
  matchingAlgorithm:
    | "recursive-sorted"
    | "top-level-sorted"
    | "json-stringify"
    | "raw-body"
    | null;
};

@Injectable()
export class RubPaymentProviderService {
  private doverkaPayCurrenciesCache:
    | { expiresAt: number; currencies: DoverkaPayCurrency[] }
    | undefined;
  constructor(private readonly prisma: PrismaService) {}

  getProviderName() {
    return PAYMENT_PROVIDERS.RUB_SBP_BUSINESS;
  }

  async getCallbackUrl(
    provider?: RubPaymentProvider,
    rateSource?: RubPaymentRateSource,
  ) {
    const selectedProvider =
      provider || (await this.resolveRubPaymentProvider(rateSource));
    const callbackUrl =
      selectedProvider === "ARBIPAY"
        ? this.getArbipayCallbackUrl()
        : selectedProvider === "TWO_CAN"
          ? this.getTwoCanCallbackUrl()
          : selectedProvider === "MULTIFLOW"
            ? this.getSbpBusinessCallbackUrl()
            : selectedProvider === "DOVERKAPAY"
              ? this.getDoverkaPayCallbackUrl()
              : selectedProvider === "RAPIRA"
                ? this.getNspkCallbackUrl()
                : this.getSbpBusinessCallbackUrl();

    if (!/^https?:\/\//i.test(callbackUrl)) {
      throw new BadRequestException(
        "RUB payment callback url must be an absolute HTTP(S) URL",
      );
    }

    return callbackUrl;
  }

  inspectMultiflowWebhookSignature(
    rawBody: string | undefined,
    timestamp: string | undefined,
    signatureV2: string | undefined,
    legacySignature: string | undefined,
  ) {
    const secret = process.env[ENV_KEYS.MULTIFLOW_WEBHOOK_SECRET]?.trim();
    if (!secret)
      return {
        configured: false,
        accepted: true,
        algorithm: null as string | null,
      };
    if (!rawBody)
      return {
        configured: true,
        accepted: false,
        algorithm: null as string | null,
      };
    if (timestamp) {
      const timestampNumber = Number(timestamp);
      const timestampMs = Number.isFinite(timestampNumber)
        ? timestampNumber > 1e12
          ? timestampNumber
          : timestampNumber * 1000
        : Date.parse(timestamp);
      if (
        Number.isFinite(timestampMs) &&
        Math.abs(Date.now() - timestampMs) > 5 * 60 * 1000
      ) {
        return {
          configured: true,
          accepted: false,
          algorithm: null as string | null,
        };
      }
    }
    const candidates: Array<{ value: string; algorithm: string }> = [];
    if (signatureV2 && timestamp) {
      candidates.push({
        value: createHmac("sha256", secret)
          .update(`${timestamp}.${rawBody}`)
          .digest("hex"),
        algorithm: "timestamp.raw-body",
      });
    }
    if (legacySignature) {
      candidates.push({
        value: createHmac("sha256", secret).update(rawBody).digest("hex"),
        algorithm: "raw-body",
      });
    }
    const match = candidates.find(({ value, algorithm }) => {
      const signature =
        algorithm === "timestamp.raw-body" ? signatureV2 : legacySignature;
      const provided = (signature || "").trim().replace(/^sha256=/i, "");
      const expected = Buffer.from(value, "utf8");
      const actual = Buffer.from(provided, "utf8");
      return (
        expected.length === actual.length && timingSafeEqual(expected, actual)
      );
    });
    return {
      configured: true,
      accepted: Boolean(match),
      algorithm: match?.algorithm || null,
    };
  }

  async createPayment(
    params: CreateRubPaymentParams,
  ): Promise<RubPaymentProviderResponse> {
    if (params.rubPaymentEnv) {
      return this.createSbpBusinessPayment(params, params.rubPaymentEnv);
    }

    const provider =
      params.provider ||
      (await this.resolveRubPaymentProvider(params.rateSource));

    if (provider === "ARBIPAY") {
      return this.createArbipayPayment(params);
    }

    if (provider === "TWO_CAN") {
      return this.createTwoCanPayment(params);
    }
    if (provider === "MULTIFLOW") return this.createMultiflowPayment(params);
    if (provider === "DOVERKAPAY") return this.createDoverkaPayPayment(params);

    if (provider === "RAPIRA") {
      return this.createNspkPayment(params);
    }

    return this.createSbpBusinessPayment(params);
  }

  /**
   * Checks only local credentials and configuration. It never makes a
   * payment-provider request, so it is safe to call before a provider switch.
   */
  async validateConfiguration(provider: RubPaymentProvider) {
    if (provider === "ARBIPAY") {
      const env = this.getArbipayEnv();

      try {
        createPrivateKey({
          key: env.privateKey,
          format: "pem",
          type: "pkcs8",
        });
      } catch {
        throw new BadRequestException(
          "ARBIPAY private key is not a valid PKCS#8 PEM key",
        );
      }

      return;
    }

    if (provider === "TWO_CAN") {
      this.getTwoCanEnv();
    }
    if (provider === "MULTIFLOW") await this.getMultiflowEnv();
    if (provider === "DOVERKAPAY") this.getDoverkaPayEnv();
  }

  async resolveRubPaymentProvider(
    rateSource?: RubPaymentRateSource,
  ): Promise<RubPaymentProvider> {
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });

    const configured = String(config.rubPaymentProvider || "")
      .trim()
      .toUpperCase();

    if (configured === "ARBIPAY") return "ARBIPAY";
    if (configured === "TWO_CAN" || configured === "2CAN") return "TWO_CAN";
    if (configured === "MULTIFLOW") return "MULTIFLOW";
    if (configured === "DOVERKAPAY") return "DOVERKAPAY";
    if (configured === "RAPIRA") return "RAPIRA";

    // Keep compatibility with installations created before the separate
    // provider selector existed.
    if (rateSource) {
      return rateSource === "RAPIRA" ? "RAPIRA" : "CBR";
    }

    return String(config.rubUsdtRateSource || "").toUpperCase() === "RAPIRA"
      ? "RAPIRA"
      : "CBR";
  }

  async resolveQrPaymentProvider(
    scope: QrPaymentProviderScope,
  ): Promise<RubPaymentProvider> {
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });
    const configured = String(
      scope === "admin"
        ? config.adminQrPaymentProvider || config.rubPaymentProvider
        : config.staffQrPaymentProvider || config.rubPaymentProvider,
    )
      .trim()
      .toUpperCase();

    return this.normalizeProvider(configured);
  }

  async getQrPaymentProviders(): Promise<
    Record<QrPaymentProviderScope, RubPaymentProvider>
  > {
    return {
      admin: await this.resolveQrPaymentProvider("admin"),
      staff: await this.resolveQrPaymentProvider("staff"),
    };
  }

  async updateQrPaymentProvider(
    scope: QrPaymentProviderScope,
    provider: RubPaymentProvider,
  ): Promise<RubPaymentProvider> {
    const normalized = this.normalizeProvider(provider);
    await this.validateConfiguration(normalized);
    await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create:
        scope === "admin"
          ? { id: "default", adminQrPaymentProvider: normalized }
          : { id: "default", staffQrPaymentProvider: normalized },
      update:
        scope === "admin"
          ? { adminQrPaymentProvider: normalized }
          : { staffQrPaymentProvider: normalized },
    });
    return normalized;
  }

  async resolveRubPaymentRateSource(): Promise<RubPaymentRateSource> {
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
    });

    return String(config.rubUsdtRateSource || "").toUpperCase() === "RAPIRA"
      ? "RAPIRA"
      : "CBR";
  }

  private normalizeProvider(value: unknown): RubPaymentProvider {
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

  async isNspkProviderEnabled(rateSource?: RubPaymentRateSource) {
    const source = rateSource || (await this.resolveRubPaymentProvider());

    return source === "RAPIRA";
  }

  async getNspkPaymentStatus(
    externalPaymentId: string,
  ): Promise<NspkPaymentStatusItem | null> {
    const env = this.getNspkEnv();
    const pathWithQuery = "/api/v1/payments/statuses";
    const body = { externalIds: [externalPaymentId] };
    const rawBody = JSON.stringify(body);

    const response = await axios.post<Record<string, unknown>>(
      `${env.apiUrl.replace(/\/$/, "")}${pathWithQuery}`,
      rawBody,
      {
        headers: this.getNspkSignedHeaders(env, "POST", pathWithQuery, rawBody),
        timeout: this.getPaymentTimeoutMs(),
      },
    );

    const data = this.getObject(response.data, "value") || response.data;
    const items = Array.isArray(data.items)
      ? data.items
      : Array.isArray(response.data)
        ? response.data
        : [data];
    const item =
      items.find(
        (candidate) =>
          candidate &&
          typeof candidate === "object" &&
          !Array.isArray(candidate) &&
          this.firstString(candidate as Record<string, unknown>, [
            "externalPaymentId",
            "externalId",
          ]) === externalPaymentId,
      ) || items[0];

    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return null;
    }

    const statusItem = item as Record<string, unknown>;

    return {
      id: this.firstString(statusItem, ["id"]),
      providerPaymentId: this.firstString(statusItem, ["providerPaymentId"]),
      externalPaymentId: this.firstString(statusItem, ["externalPaymentId"]),
      status: this.firstString(statusItem, ["status"]),
      providerStatus: this.firstString(statusItem, ["providerStatus"]),
      providerExpectedAmount: this.firstNumber(statusItem, [
        "providerExpectedAmount",
      ]),
      providerActualAmount: this.firstNumber(statusItem, [
        "providerActualAmount",
      ]),
      updatedAt: this.firstString(statusItem, ["updatedAt"]),
      error: statusItem.error,
      raw: statusItem,
    };
  }

  async cancelNspkPayment(paymentId: string) {
    const env = this.getNspkEnv();
    const pathWithQuery = `/api/v1/payments/${encodeURIComponent(
      paymentId,
    )}/cancel`;
    const rawBody = "";

    try {
      const response = await axios.post<Record<string, unknown>>(
        `${env.apiUrl.replace(/\/$/, "")}${pathWithQuery}`,
        undefined,
        {
          headers: this.getNspkSignedHeaders(
            env,
            "POST",
            pathWithQuery,
            rawBody,
          ),
          timeout: this.getPaymentTimeoutMs(),
        },
      );

      return response.data;
    } catch (error) {
      const details = this.getProviderErrorDetails(error);

      throw new ServiceUnavailableException({
        message: "Failed to cancel NSPK payment",
        providerMessage: details.message,
        code: details.code,
        status: details.status,
        failures: details.failures,
        response: details.response,
      });
    }
  }

  private async createSbpBusinessPayment(
    params: CreateRubPaymentParams,
    overrideEnv?: RubPaymentEnv,
  ): Promise<RubPaymentProviderResponse> {
    const env = overrideEnv || this.getEnv();
    const json = {
      rub: this.formatAmount(params.amount),
      type: "3",
      id_order: params.externalId,
      CallbackUrl: params.callbackUrl,
    };
    const auth = Buffer.from(`${env.terminalName}:${env.terminalKey}`).toString(
      "base64",
    );
    const maxAttempts = 3;

    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        const response = await axios.post<Record<string, unknown>>(
          env.apiUrl,
          json,
          {
            headers: {
              "Content-Type": "application/json",
              "x-api-key": env.apiKeyAuth,
              Authorization: `Basic ${auth}`,
            },
            timeout: this.getPaymentTimeoutMs(),
          },
        );

        return this.normalizeSbpBusinessResponse(
          response.data,
          response.headers["set-cookie"],
        );
      } catch (error) {
        // Provider validation/rejection (for example "Error 002") is a
        // client/provider error and must not be disguised as HTTP 503.
        if (error instanceof HttpException) {
          throw error;
        }
        const details = this.getProviderErrorDetails(error);
        const canRetry =
          attempt < maxAttempts &&
          (details.code === "EAI_AGAIN" || details.code === "ENOTFOUND");

        console.error("[rub-payment] create payment failed", {
          ...details,
          attempt,
          maxAttempts,
          retrying: canRetry,
        });

        if (canRetry) {
          await sleep(attempt * 1000);
          continue;
        }

        throw new ServiceUnavailableException({
          message: "Failed to create RUB payment",
          error: details.message,
          code: details.code,
        });
      }
    }

    throw new ServiceUnavailableException("Failed to create RUB payment");
  }

  private async createNspkPayment(
    params: CreateRubPaymentParams,
  ): Promise<RubPaymentProviderResponse> {
    const env = this.getNspkEnv();
    const pathWithQuery = "/api/v1/payments";
    const body = {
      externalPaymentId: params.externalId,
      amount: Number(this.formatAmount(params.amount)),
      currency: "RUB",
      paymentType: "nspk",
      callbackUrl: params.callbackUrl,
    };
    const rawBody = JSON.stringify(body);

    try {
      const response = await axios.post<Record<string, unknown>>(
        `${env.apiUrl.replace(/\/$/, "")}${pathWithQuery}`,
        rawBody,
        {
          headers: this.getNspkSignedHeaders(
            env,
            "POST",
            pathWithQuery,
            rawBody,
          ),
          timeout: this.getPaymentTimeoutMs(),
        },
      );

      return this.normalizeNspkResponse(response.data, env.name, body);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      const details = this.getProviderErrorDetails(error);
      console.error("[rub-payment:nspk] create payment failed", {
        ...details,
        merchant: env.merchant,
        name: env.name,
      });

      throw new ServiceUnavailableException({
        message: "Failed to create RUB payment",
        error: details.message,
        code: details.code,
      });
    }
  }

  private async createArbipayPayment(
    params: CreateRubPaymentParams,
  ): Promise<RubPaymentProviderResponse> {
    const env = this.getArbipayEnv();
    const data: Record<string, unknown> = {
      input_amount: Number(this.formatAmount(params.amount)),
      payment_method: 1,
      input_currency_code: "RUB",
      metadata: { order_id: params.externalId },
    };

    if (env.returnUrl) {
      data.return_url = env.returnUrl;
    }

    try {
      const response = await axios.post<Record<string, unknown>>(
        `${env.apiUrl.replace(/\/$/, "")}/api/payments/`,
        undefined,
        {
          headers: {
            Authorization: `Bearer ${this.createArbipayJwt(env, data)}`,
          },
          timeout: this.getPaymentTimeoutMs(),
        },
      );
      let normalized = this.normalizeArbipayResponse(response.data);

      // ARBIPAY may return the payment id before qr_link is generated.
      // A status read fills the QR/link when it is already available.
      if (
        normalized.providerPaymentId &&
        (!normalized.qrUrl || !normalized.paymentUrl)
      ) {
        try {
          const refreshed = await this.getArbipayPaymentStatus(
            normalized.providerPaymentId,
          );
          if (refreshed) {
            normalized = {
              ...normalized,
              providerPaymentId:
                refreshed.providerPaymentId || normalized.providerPaymentId,
              paymentUrl: refreshed.paymentUrl || normalized.paymentUrl,
              qrUrl: refreshed.qrUrl || normalized.qrUrl,
              status: refreshed.status || normalized.status,
              raw: { create: normalized.raw, status: refreshed.raw },
            };
          }
        } catch (error) {
          console.warn("[rub-payment:arbipay] initial status read failed", {
            paymentId: normalized.providerPaymentId,
            message: error instanceof Error ? error.message : String(error),
          });
        }
      }

      return normalized;
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }
      const details = this.getProviderErrorDetails(error);
      console.error("[rub-payment:arbipay] create payment failed", {
        message: details.message,
        code: details.code,
        status: details.status,
      });

      throw new ServiceUnavailableException({
        message: "Failed to create ARBIPAY RUB payment",
        error: details.message,
        code: details.code,
      });
    }
  }

  private async createTwoCanPayment(
    params: CreateRubPaymentParams,
  ): Promise<RubPaymentProviderResponse> {
    const env = this.getTwoCanEnv();
    const callbackUrl = env.callbackUrl || params.callbackUrl;
    const customer = params.customer;
    const request = {
      amount: Math.round(params.amount * 100),
      currency: "RUB",
      // 2can exposes this field to the payer as the payment comment.
      description: `${params.description?.trim() || "Pay comment"}; UID:${customer?.id ?? ""}`,
      test: env.test,
      ip: "127.0.0.1",
      tracking_id: params.externalId,
      language: "ru",
      notification_url: callbackUrl,
      return_url: env.returnUrl,
      customer: {
        id: customer?.id || "",
        external_id: customer?.externalId || "",
        ...(customer?.firstName?.trim()
          ? { first_name: customer.firstName.trim() }
          : {}),
        ...(customer?.lastName?.trim()
          ? { last_name: customer.lastName.trim() }
          : {}),
        ...(customer?.email?.trim() ? { email: customer.email.trim() } : {}),
        ...(customer?.phone?.trim() ? { phone: customer.phone.trim() } : {}),
        ...(customer?.address?.trim()
          ? { address: customer.address.trim() }
          : {}),
        ...(customer?.idNumber?.trim()
          ? { id_number: customer.idNumber.trim() }
          : {}),
      },
      method: { type: "sbp" },
    };
    const url = `${env.apiUrl.replace(/\/$/, "")}/beyag/transactions/payments`;

    try {
      console.info("[rub-payment:2can] create payment request", {
        url,
        request,
        // Basic Auth credentials are deliberately never written to logs.
        shopId: env.shopId,
      });
      const response = await axios.post<Record<string, unknown>>(
        url,
        { request },
        {
          auth: { username: env.shopId, password: env.secretKey },
          headers: { "Content-Type": "application/json" },
          timeout: this.getPaymentTimeoutMs(),
        },
      );

      console.info("[rub-payment:2can] create payment response", {
        status: response.status,
        headers: response.headers,
        data: response.data,
      });

      return this.normalizeTwoCanResponse(response.data);
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const details = this.getProviderErrorDetails(error);
      console.error("[rub-payment:2can] create payment failed", {
        url,
        request,
        message: details.message,
        code: details.code,
        status: details.status,
        response: details.response,
      });
      throw new ServiceUnavailableException({
        message: "Failed to create 2can RUB payment",
        error: details.message,
        code: details.code,
      });
    }
  }

  private async createMultiflowPayment(
    params: CreateRubPaymentParams,
  ): Promise<RubPaymentProviderResponse> {
    const env = await this.getMultiflowEnv();
    const kyc = params.multiflowKyc;
    if (!kyc) {
      throw new BadRequestException(
        "A verified MultiFlow KYC user must be assigned",
      );
    }
    const clientExists = await this.getMultiflowClient(env, kyc.externalId);
    const form = new FormData();
    form.append("point_id", String(env.pointId));
    form.append("amount_rub", this.formatAmount(params.amount));
    form.append("kyc_type", "verified");
    form.append("client_external_id", kyc.externalId);
    form.append("external_id", params.externalId.slice(0, 64));
    if (kyc.fullName?.trim()) form.append("client_name", kyc.fullName.trim());
    // Files are uploaded only for a client absent from the merchant's KYC base.
    if (!clientExists) {
      form.append("file_document", kyc.document.buffer, {
        filename: kyc.document.filename,
      });
      form.append("file_selfie", kyc.selfie.buffer, {
        filename: kyc.selfie.filename,
      });
    }
    const url = `${env.apiUrl.replace(/\/$/, "")}/v1/orders`;

    console.info("[rub-payment:multiflow] create order request", {
      url,
      form: {
        point_id: env.pointId,
        amount_rub: this.formatAmount(params.amount),
        kyc_type: "verified",
        client_external_id: kyc.externalId,
        external_id: params.externalId.slice(0, 64),
        has_client_name: kyc.fullName?.trim(),
        documents: clientExists
          ? []
          : [
              {
                field: "file_document",
                filename: kyc.document.filename,
                bytes: kyc.document.buffer.length,
              },
              {
                field: "file_selfie",
                filename: kyc.selfie.filename,
                bytes: kyc.selfie.buffer.length,
              },
            ],
      },
      clientAlreadyExists: clientExists,
    });
    try {
      const response = await axios.post<Record<string, unknown>>(url, form, {
        headers: {
          ...form.getHeaders(),
          Authorization: `Bearer ${env.apiKey}`,
          "Idempotency-Key": randomUUID(),
        },
        timeout: this.getPaymentTimeoutMs(),
      });
      console.info("[rub-payment:multiflow] create order response", {
        status: response.status,
        data: this.sanitizeMultiflowLogValue(response.data),
      });
      const order = this.getObject(response.data, "order") || response.data;
      const providerPaymentId = this.firstString(order, [
        "id",
        "global_id",
        "order_number",
      ]);
      const paymentUrl = this.firstString(response.data, ["payment_url"]);
      if (!providerPaymentId || !paymentUrl) {
        throw new BadRequestException(
          "MultiFlow returned no order identifier or payment URL",
        );
      }
      // Direct QR requisites are an optional MultiFlow capability. The hosted
      // payment URL remains the compatible QR value when it is not enabled.
      let qrUrl = paymentUrl;
      try {
        const requisitesUrl = `${url}/${encodeURIComponent(providerPaymentId)}/requisites`;
        console.info("[rub-payment:multiflow] QR requisites request", {
          url: requisitesUrl,
          providerPaymentId,
        });
        const requisites = await axios.post<Record<string, unknown>>(
          requisitesUrl,
          {},
          {
            headers: { Authorization: `Bearer ${env.apiKey}` },
            timeout: this.getPaymentTimeoutMs(),
          },
        );
        console.info("[rub-payment:multiflow] QR requisites response", {
          status: requisites.status,
          data: this.sanitizeMultiflowLogValue(requisites.data),
        });
        qrUrl =
          this.firstString(requisites.data, ["qr_link", "qr"]) || paymentUrl;
      } catch (error) {
        console.error("[rub-payment:multiflow] QR requisites request failed", {
          providerPaymentId,
          ...this.getMultiflowErrorDetails(error),
        });
      }
      return {
        provider: PAYMENT_PROVIDERS.RUB_MULTIFLOW,
        providerPaymentId,
        paymentUrl,
        qrUrl,
        status: this.firstString(order, ["status"]),
        raw: {
          create: response.data,
          clientExternalId: kyc.externalId,
          uploadedDocuments: !clientExists,
          testMode: env.test,
        },
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const details = this.getProviderErrorDetails(error);
      console.error("[rub-payment:multiflow] create order request failed", {
        url,
        ...this.getMultiflowErrorDetails(error),
      });
      throw new ServiceUnavailableException({
        message: "Failed to create MultiFlow RUB payment",
        error: details.message,
        code: details.code,
        status: details.status,
        response: details.response,
      });
    }
  }

  private async createDoverkaPayPayment(
    params: CreateRubPaymentParams,
  ): Promise<RubPaymentProviderResponse> {
    const env = this.getDoverkaPayEnv();
    const url = `${env.apiUrl.replace(/\/$/, "")}/v1/payments`;
    const resolvedCurrency = await this.resolveDoverkaPayCurrency(env);
    const request = {
      // The amount is calculated by EX88. DoverkaPay's currency rates must
      // never affect an exchange quote, margin, or payment amount.
      currency_id: resolvedCurrency.currency_id,
      amount_rub: this.formatAmount(params.amount),
      order_title: params.description?.trim() || `Оплата ${params.externalId}`,
      order_transaction_id: params.externalId,
      callback_url: params.callbackUrl,
      ...(env.returnUrl ? { approve_url: env.returnUrl } : {}),
      require_verification: false,
      payment_method: "SBP",
    };

    try {
      console.info(
        "[rub-payment:doverkapay] create payment request\n" +
          JSON.stringify(
            {
              url,
              authorizationConfigured: Boolean(env.apiKey),
              paymentCurrency: params.currency || "RUB",
              settlementCurrency: DOVERKAPAY_QR_SETTLEMENT_CURRENCY,
              resolvedCurrency,
              returnUrlConfigured: Boolean(env.returnUrl),
              request,
            },
            null,
            2,
          ),
      );
      const response = await axios.post<Record<string, unknown>>(url, request, {
        headers: {
          Authorization: `Bearer ${env.apiKey}`,
          "Content-Type": "application/json",
        },
        timeout: this.getPaymentTimeoutMs(),
      });
      console.info(
        "[rub-payment:doverkapay] create payment response\n" +
          JSON.stringify(
            {
              url,
              httpStatus: response.status,
              headers: this.extractDoverkaPayResponseHeaders(response.headers),
              payload: response.data,
            },
            null,
            2,
          ),
      );
      return {
        ...this.normalizeDoverkaPayResponse(response.data),
        // DoverkaPay uses this value, not its numeric `id`, in the status
        // endpoint. We supplied it ourselves in the creation request.
        providerPaymentId: params.externalId,
      };
    } catch (error) {
      if (error instanceof HttpException) throw error;
      const details = this.getProviderErrorDetails(error);
      console.error(
        "[rub-payment:doverkapay] create payment failed\n" +
          JSON.stringify(
            {
              url,
              request,
              message: details.message,
              code: details.code,
              status: details.status,
              response: details.response,
            },
            null,
            2,
          ),
      );
      throw new ServiceUnavailableException({
        message: "Failed to create DoverkaPay RUB payment",
        error: details.message,
        code: details.code,
      });
    }
  }

  private async resolveDoverkaPayCurrency(env: DoverkaPayPaymentEnv) {
    const currencies = await this.getDoverkaPayCurrencies(env);
    const selected = currencies.find(
      (currency) =>
        currency.symbol?.trim().toUpperCase() ===
        DOVERKAPAY_QR_SETTLEMENT_CURRENCY,
    );

    if (selected) {
      console.info(
        "[rub-payment:doverkapay] currency resolved\n" +
          JSON.stringify(
            { settlementCurrency: DOVERKAPAY_QR_SETTLEMENT_CURRENCY, selected },
            null,
            2,
          ),
      );
      return selected;
    }

    const availableCurrencies = currencies.map((currency) => ({
      currency_id: currency.currency_id,
      symbol: currency.symbol || null,
      currency_name: currency.currency_name || null,
    }));
    console.error(
      "[rub-payment:doverkapay] settlement currency is unavailable\n" +
        JSON.stringify(
          {
            settlementCurrency: DOVERKAPAY_QR_SETTLEMENT_CURRENCY,
            availableCurrencies,
          },
          null,
          2,
        ),
    );
    throw new BadRequestException(
      `DoverkaPay has no active settlement currency ${DOVERKAPAY_QR_SETTLEMENT_CURRENCY}. Available: ${
        availableCurrencies
          .map((currency) => currency.symbol || currency.currency_id)
          .join(", ") || "none"
      }`,
    );
  }

  private async getDoverkaPayCurrencies(env: DoverkaPayPaymentEnv) {
    const now = Date.now();
    if (
      this.doverkaPayCurrenciesCache &&
      this.doverkaPayCurrenciesCache.expiresAt > now
    ) {
      console.info(
        "[rub-payment:doverkapay] currencies cache hit\n" +
          JSON.stringify(
            {
              currencies: this.doverkaPayCurrenciesCache.currencies,
              expiresAt: new Date(
                this.doverkaPayCurrenciesCache.expiresAt,
              ).toISOString(),
            },
            null,
            2,
          ),
      );
      return this.doverkaPayCurrenciesCache.currencies;
    }

    const url = `${env.apiUrl.replace(/\/$/, "")}/v1/currencies`;
    try {
      console.info(
        "[rub-payment:doverkapay] currencies request\n" +
          JSON.stringify(
            { url, authorizationConfigured: Boolean(env.apiKey) },
            null,
            2,
          ),
      );
      const response = await axios.get<unknown>(url, {
        headers: { Authorization: `Bearer ${env.apiKey}` },
        timeout: this.getPaymentTimeoutMs(),
      });
      const responseObject =
        response.data &&
        typeof response.data === "object" &&
        !Array.isArray(response.data)
          ? (response.data as Record<string, unknown>)
          : null;
      const payload = Array.isArray(response.data)
        ? response.data
        : Array.isArray(responseObject?.items)
          ? responseObject.items
          : [];
      const currencies = payload
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item) && typeof item === "object" && !Array.isArray(item),
        )
        .map((item) => ({
          currency_id: Number(item.currency_id),
          currency_name:
            typeof item.currency_name === "string" ? item.currency_name : null,
          symbol: typeof item.symbol === "string" ? item.symbol : null,
          is_active:
            typeof item.is_active === "boolean" ? item.is_active : undefined,
        }))
        .filter(
          (item) =>
            Number.isInteger(item.currency_id) &&
            item.currency_id > 0 &&
            item.is_active !== false,
        );
      console.info(
        "[rub-payment:doverkapay] currencies response\n" +
          JSON.stringify(
            {
              url,
              httpStatus: response.status,
              headers: this.extractDoverkaPayResponseHeaders(response.headers),
              payload: response.data,
              activeCurrencies: currencies,
            },
            null,
            2,
          ),
      );
      this.doverkaPayCurrenciesCache = {
        currencies,
        expiresAt: now + 5 * 60 * 1000,
      };
      return currencies;
    } catch (error) {
      const details = this.getProviderErrorDetails(error);
      console.error(
        "[rub-payment:doverkapay] currencies request failed\n" +
          JSON.stringify(
            {
              url,
              message: details.message,
              code: details.code,
              status: details.status,
              response: details.response,
            },
            null,
            2,
          ),
      );
      throw new ServiceUnavailableException({
        message: "Failed to load DoverkaPay currencies",
        error: details.message,
        code: details.code,
      });
    }
  }

  private async getMultiflowClient(
    env: MultiflowPaymentEnv,
    externalId: string,
  ) {
    const url = `${env.apiUrl.replace(/\/$/, "")}/v1/clients/${encodeURIComponent(externalId)}`;
    try {
      console.info("[rub-payment:multiflow] client lookup request", {
        url,
        clientExternalId: externalId,
      });
      const response = await axios.get<Record<string, unknown>>(url, {
        headers: { Authorization: `Bearer ${env.apiKey}` },
        timeout: this.getPaymentTimeoutMs(),
      });
      console.info("[rub-payment:multiflow] client lookup response", {
        status: response.status,
        data: this.sanitizeMultiflowLogValue(response.data),
      });
      const client = this.getObject(response.data, "client") || response.data;
      // MultiFlow creates the reusable client record with the first order.
      // Its KYC decision may still be submitted/pending, but re-uploading the
      // same Didit files is neither required nor desired on later QR codes.
      return Boolean(this.firstString(client, ["id", "external_id"]));
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        console.info("[rub-payment:multiflow] client lookup response", {
          status: 404,
          clientExternalId: externalId,
          found: false,
        });
        return false;
      }
      console.error("[rub-payment:multiflow] client lookup request failed", {
        url,
        ...this.getMultiflowErrorDetails(error),
      });
      throw error;
    }
  }

  async getArbipayPaymentStatus(
    paymentId: string,
  ): Promise<ArbipayPaymentStatusItem | null> {
    const env = this.getArbipayEnv();
    const response = await axios.get<Record<string, unknown>>(
      `${env.apiUrl.replace(/\/$/, "")}/api/payments/${encodeURIComponent(
        paymentId,
      )}`,
      {
        headers: {
          Authorization: `Bearer ${this.createArbipayJwt(env)}`,
        },
        timeout: this.getPaymentTimeoutMs(),
      },
    );

    console.info(
      "[rub-payment:arbipay] status response\n" +
        JSON.stringify(
          { paymentId, httpStatus: response.status, payload: response.data },
          null,
          2,
        ),
    );
    return this.normalizeArbipayResponse(response.data);
  }

  async getTwoCanPaymentStatus(
    paymentId: string,
  ): Promise<TwoCanPaymentStatusItem | null> {
    if (!paymentId) return null;
    const env = this.getTwoCanEnv();
    const url = `${env.apiUrl.replace(/\/$/, "")}/beyag/transactions/${encodeURIComponent(paymentId)}`;

    try {
      console.info("[rub-payment:2can] status request", {
        url,
        paymentId,
        shopId: env.shopId,
      });
      const response = await axios.get<Record<string, unknown>>(url, {
        auth: { username: env.shopId, password: env.secretKey },
        timeout: this.getPaymentTimeoutMs(),
      });
      console.info("[rub-payment:2can] status response", {
        status: response.status,
        headers: response.headers,
        data: response.data,
      });
      return this.normalizeTwoCanResponse(response.data);
    } catch (error) {
      const details = this.getProviderErrorDetails(error);
      console.error("[rub-payment:2can] status request failed", {
        url,
        paymentId,
        message: details.message,
        code: details.code,
        status: details.status,
        response: details.response,
      });
      throw error;
    }
  }

  async getMultiflowPaymentStatus(
    paymentId: string,
    testMode?: boolean,
  ): Promise<MultiflowPaymentStatusItem | null> {
    if (!paymentId) return null;
    const env = await this.getMultiflowEnv(testMode);
    try {
      const response = await axios.get<Record<string, unknown>>(
        `${env.apiUrl.replace(/\/$/, "")}/v1/orders/${encodeURIComponent(paymentId)}`,
        {
          headers: { Authorization: `Bearer ${env.apiKey}` },
          timeout: this.getPaymentTimeoutMs(),
        },
      );
      const order = this.getObject(response.data, "order") || response.data;
      console.group("[rub-payment:multiflow] GET /v1/orders/{id} response");
      console.dir(
        { paymentId, status: response.status, data: response.data },
        { depth: null, colors: true },
      );
      console.groupEnd();
      const id = this.firstString(order, ["id", "global_id", "order_number"]);
      return {
        id,
        providerPaymentId: id,
        status: this.firstString(order, ["status"]),
        paymentUrl: this.firstString(response.data, ["payment_url"]),
        raw: response.data,
      };
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 404)
        return null;
      throw error;
    }
  }

  async getDoverkaPayPaymentStatus(
    orderTransactionId: string,
  ): Promise<DoverkaPayPaymentStatusItem | null> {
    if (!orderTransactionId) return null;
    const env = this.getDoverkaPayEnv();
    const url = `${env.apiUrl.replace(/\/$/, "")}/v1/payments/${encodeURIComponent(orderTransactionId)}`;
    try {
      console.info(
        "[rub-payment:doverkapay] status request\n" +
          JSON.stringify(
            {
              url,
              orderTransactionId,
              authorizationConfigured: Boolean(env.apiKey),
            },
            null,
            2,
          ),
      );
      const response = await axios.get<Record<string, unknown>>(url, {
        headers: { Authorization: `Bearer ${env.apiKey}` },
        timeout: this.getPaymentTimeoutMs(),
      });
      console.info(
        "[rub-payment:doverkapay] status response\n" +
          JSON.stringify(
            {
              orderTransactionId,
              httpStatus: response.status,
              payload: response.data,
            },
            null,
            2,
          ),
      );
      return this.normalizeDoverkaPayStatus(response.data);
    } catch (error) {
      if (axios.isAxiosError(error) && error.response?.status === 404) {
        console.info(
          "[rub-payment:doverkapay] status response\n" +
            JSON.stringify(
              {
                url,
                orderTransactionId,
                httpStatus: 404,
                payload: error.response.data,
              },
              null,
              2,
            ),
        );
        return null;
      }
      const details = this.getProviderErrorDetails(error);
      console.error(
        "[rub-payment:doverkapay] status request failed\n" +
          JSON.stringify(
            {
              url,
              orderTransactionId,
              message: details.message,
              code: details.code,
              status: details.status,
              response: details.response,
            },
            null,
            2,
          ),
      );
      throw error;
    }
  }

  private extractDoverkaPayResponseHeaders(headers: unknown) {
    if (!headers || typeof headers !== "object") return undefined;
    const source = headers as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(source).filter(([name]) =>
        [
          "content-type",
          "content-length",
          "x-request-id",
          "x-correlation-id",
        ].includes(name.toLowerCase()),
      ),
    );
  }

  async createDoverkaPayRefund(orderTransactionId: string) {
    if (!orderTransactionId) {
      throw new BadRequestException(
        "DoverkaPay order transaction id is required",
      );
    }
    const env = this.getDoverkaPayEnv();
    const url = `${env.apiUrl.replace(/\/$/, "")}/v1/refunds`;
    try {
      const response = await axios.post<Record<string, unknown>>(
        url,
        { order_transaction_id: orderTransactionId },
        {
          headers: {
            Authorization: `Bearer ${env.apiKey}`,
            "Content-Type": "application/json",
          },
          timeout: this.getPaymentTimeoutMs(),
        },
      );
      console.info(
        "[rub-payment:doverkapay] refund response\n" +
          JSON.stringify(
            {
              orderTransactionId,
              httpStatus: response.status,
              payload: response.data,
            },
            null,
            2,
          ),
      );
      return response.data;
    } catch (error) {
      const details = this.getProviderErrorDetails(error);
      console.error("[rub-payment:doverkapay] refund failed", {
        orderTransactionId,
        message: details.message,
        code: details.code,
        status: details.status,
        response: details.response,
      });
      throw new ServiceUnavailableException({
        message: "Failed to create DoverkaPay refund",
        error: details.message,
        code: details.code,
      });
    }
  }

  verifyArbipayWebhook(
    payload: Record<string, unknown>,
    signature: string | undefined,
  ) {
    return this.inspectArbipayWebhookSignature(payload, signature).accepted;
  }

  /**
   * Inspects a rejected webhook without exposing its secret, payload or HMAC.
   * The provider may sign either the canonical payload or the exact raw body.
   */
  inspectArbipayWebhookSignature(
    payload: Record<string, unknown>,
    signature: string | undefined,
    rawBody?: string,
  ): ArbipayWebhookSignatureInspection {
    const secret = process.env[ENV_KEYS.ARBIPAY_WEBHOOK_SECRET]?.trim();
    const normalizedSignature = signature
      ?.trim()
      .replace(/^sha256=/i, "")
      .toLowerCase();

    const diagnostics: ArbipayWebhookSignatureInspection = {
      accepted: false,
      signaturePresent: Boolean(normalizedSignature),
      signatureLength: normalizedSignature?.length || 0,
      signatureLooksHex: Boolean(
        normalizedSignature && /^[0-9a-f]+$/i.test(normalizedSignature),
      ),
      rawBodyAvailable: rawBody !== undefined,
      matchingAlgorithm: null,
    };

    if (!secret || !normalizedSignature) return diagnostics;

    const candidates: Array<{
      algorithm: Exclude<
        ArbipayWebhookSignatureInspection["matchingAlgorithm"],
        null
      >;
      payload: string;
    }> = [
      ...(rawBody === undefined
        ? []
        : [{ algorithm: "raw-body" as const, payload: rawBody }]),
      { algorithm: "recursive-sorted", payload: this.stableJson(payload) },
      {
        algorithm: "top-level-sorted",
        payload: this.topLevelSortedJson(payload),
      },
      { algorithm: "json-stringify", payload: JSON.stringify(payload) },
    ];

    for (const candidate of candidates) {
      const expected = createHmac("sha256", secret)
        .update(candidate.payload)
        .digest("hex");

      if (this.isArbipaySignatureMatch(normalizedSignature, expected)) {
        diagnostics.matchingAlgorithm = candidate.algorithm;
        diagnostics.accepted =
          candidate.algorithm === "recursive-sorted" ||
          candidate.algorithm === "raw-body";
        break;
      }
    }

    return diagnostics;
  }

  private getNspkSignedHeaders(
    env: NspkPaymentEnv,
    method: string,
    pathWithQuery: string,
    rawBody: string,
  ) {
    const timestamp = Math.floor(Date.now() / 1000).toString();
    const bodyHash = createHash("sha256").update(rawBody).digest("hex");
    const signaturePayload = [
      timestamp,
      method.toUpperCase(),
      pathWithQuery,
      bodyHash,
    ].join(";");
    const signature = createHmac("sha512", env.secret)
      .update(signaturePayload)
      .digest("hex");

    return {
      ...(rawBody ? { "Content-Type": "application/json" } : {}),
      MERCHANT: env.merchant,
      TIMESTAMP: timestamp,
      SIGNATURE: signature,
    };
  }

  private getPaymentTimeoutMs() {
    const configured = Number(process.env[ENV_KEYS.RUB_PAYMENT_TIMEOUT_MS]);

    return Number.isFinite(configured) && configured > 0 ? configured : 35000;
  }

  private getProviderErrorDetails(error: unknown) {
    if (axios.isAxiosError(error)) {
      const axiosError = error as AxiosError<unknown>;
      const responseData = axiosError.response?.data;
      const responseObject =
        responseData &&
        typeof responseData === "object" &&
        !Array.isArray(responseData)
          ? (responseData as {
              message?: unknown;
              error?: unknown;
              failures?: Array<{ id?: unknown; description?: unknown }>;
            })
          : undefined;
      const failures = Array.isArray(responseObject?.failures)
        ? responseObject.failures
        : [];
      const firstFailure = failures[0];
      const responseText =
        typeof responseData === "string" ? responseData.trim() : "";
      const responseMessage =
        responseText ||
        this.valueToString(responseObject?.message) ||
        this.valueToString(responseObject?.error) ||
        this.valueToString(firstFailure?.description) ||
        this.valueToString(firstFailure?.id);

      return {
        message:
          responseMessage || axiosError.message || "Provider request failed",
        code: axiosError.code || String(axiosError.cause?.["code"] || ""),
        status: axiosError.response?.status,
        failures,
        response: axiosError.response?.data,
      };
    }

    if (error instanceof Error) {
      return {
        message: error.message,
        code: (error as { code?: string }).code || "",
        status: undefined,
      };
    }

    return {
      message: String(error || "Provider request failed"),
      code: "",
      status: undefined,
    };
  }

  private sanitizeMultiflowLogValue(value: unknown): unknown {
    if (Array.isArray(value)) {
      return value.map((item) => this.sanitizeMultiflowLogValue(item));
    }

    if (!value || typeof value !== "object") {
      return value;
    }

    const sensitiveKeys = [
      "authorization",
      "api_key",
      "token",
      "secret",
      "phone",
      "email",
      "client_name",
      "client_external_id",
      "external_id",
      "payer_info",
      "document",
      "selfie",
      "image",
      "qr",
      "payment_url",
      "payment_reference",
    ];

    return Object.entries(value as Record<string, unknown>).reduce(
      (result, [key, nestedValue]) => {
        const normalizedKey = key.toLowerCase();
        result[key] = sensitiveKeys.some((sensitiveKey) =>
          normalizedKey.includes(sensitiveKey),
        )
          ? "[redacted]"
          : this.sanitizeMultiflowLogValue(nestedValue);

        return result;
      },
      {} as Record<string, unknown>,
    );
  }

  private getMultiflowErrorDetails(error: unknown) {
    const details = this.getProviderErrorDetails(error);

    return {
      ...details,
      response: this.sanitizeMultiflowLogValue(details.response),
    };
  }

  private valueToString(value: unknown) {
    if (typeof value === "string") {
      return value;
    }

    if (Array.isArray(value)) {
      return value.filter((item) => typeof item === "string").join("; ");
    }

    return "";
  }

  private normalizeSbpBusinessResponse(
    response: Record<string, unknown> | string,
    setCookie?: string[] | string,
  ): RubPaymentProviderResponse {
    if (typeof response === "string") {
      const message = response.trim();
      throw new BadRequestException(
        message
          ? `RUB payment provider rejected the request: ${message}`
          : "RUB payment provider returned an empty response",
      );
    }
    const data = this.getObject(response, "data") || response;
    const paymentUrl = this.firstString(data, ["url_pay", "url_pay2"]);
    const qrUrl = this.firstString(data, ["qr", "qr2"]);
    const providerPaymentId = this.firstString(data, [
      "id_order_glob",
      "id_order",
    ]);
    const paymentUrl2 = this.firstString(data, ["url_pay2"]);
    const qrUrl2 = this.firstString(data, ["qr2"]);
    const status = this.firstString(data, ["Status", "status"]);
    const qrCookie = Array.isArray(setCookie)
      ? setCookie.map((cookie) => cookie.split(";")[0]).join("; ")
      : setCookie?.split(";")[0];

    if (!paymentUrl && !qrUrl && !paymentUrl2 && !qrUrl2) {
      throw new BadRequestException(
        "RUB payment provider returned no payment data",
      );
    }

    return {
      provider: PAYMENT_PROVIDERS.RUB_SBP_BUSINESS,
      providerPaymentId,
      paymentUrl,
      qrUrl,
      paymentUrl2,
      qrUrl2,
      qrCookie,
      status,
      raw: {
        ...response,
        ...(qrCookie ? { __setCookie: qrCookie } : {}),
      },
    };
  }

  private normalizeNspkResponse(
    response: Record<string, unknown>,
    merchantName: string,
    requestBody: Record<string, unknown>,
  ): RubPaymentProviderResponse {
    const data = this.getObject(response, "value") || response;
    const paymentDetails =
      this.getObject(data, "paymentDetails") ||
      this.getObject(data, "details") ||
      data;
    const providerDetails =
      this.getObject(paymentDetails, "provider") || paymentDetails;
    const paymentUrl =
      this.firstString(providerDetails, ["paymentUrl", "url"]) ||
      this.firstString(data, ["paymentUrl", "url"]);
    const qrPayload =
      this.firstString(providerDetails, ["qrPayload"]) ||
      this.firstString(data, ["qrPayload"]);
    const qrImageUrl =
      this.firstString(providerDetails, ["qrImageUrl", "qrUrl"]) ||
      this.firstString(data, ["qrImageUrl", "qrUrl"]);
    const qrImageBase64 =
      this.firstString(providerDetails, ["qrImageBase64"]) ||
      this.firstString(data, ["qrImageBase64"]);
    const qrUrl =
      qrImageUrl ||
      this.normalizeBase64Qr(qrImageBase64) ||
      (qrPayload ? this.buildQrImageUrl(qrPayload) : undefined);
    const providerPaymentId = this.firstString(data, [
      "id",
      "paymentId",
      "providerPaymentId",
      "externalPaymentId",
    ]);
    const status = this.firstString(data, ["status", "providerStatus"]);

    if (response.isFailure === true || response.isSuccess === false) {
      throw new BadRequestException(this.formatNspkFailures(response));
    }

    if (!paymentUrl && !qrUrl && !qrPayload) {
      throw new BadRequestException(
        "NSPK payment provider returned no payment data",
      );
    }

    return {
      provider: PAYMENT_PROVIDERS.RUB_NSPK,
      providerPaymentId,
      paymentUrl,
      qrUrl,
      status,
      raw: {
        provider: PAYMENT_PROVIDERS.RUB_NSPK,
        merchantName,
        request: requestBody,
        response,
        ...(qrPayload ? { qrPayload } : {}),
      },
    };
  }

  private normalizeArbipayResponse(
    response: Record<string, unknown>,
  ): RubPaymentProviderResponse & ArbipayPaymentStatusItem {
    const providerPaymentId = this.firstString(response, ["id"]);
    const qrUrl = this.firstString(response, ["qr_link"]);
    const paymentUrl = this.firstString(response, ["payment_link"]);
    const status = this.firstString(response, ["payment_status"]);

    if (!providerPaymentId) {
      throw new BadRequestException("ARBIPAY returned no payment identifier");
    }

    return {
      provider: PAYMENT_PROVIDERS.RUB_ARBIPAY,
      providerPaymentId,
      id: providerPaymentId,
      status,
      paymentUrl,
      qrUrl,
      raw: response,
    };
  }

  private normalizeTwoCanResponse(
    response: Record<string, unknown>,
  ): RubPaymentProviderResponse & TwoCanPaymentStatusItem {
    const transaction = this.getObject(response, "transaction") || response;
    const form = this.getObject(transaction, "form");
    const providerPaymentId = this.firstString(transaction, ["uid", "id"]);
    const paymentUrl = this.firstString(form || transaction, ["action"]);
    const status = this.firstString(transaction, ["status"]);

    if (!providerPaymentId) {
      throw new BadRequestException("2can returned no payment identifier");
    }
    if (!paymentUrl) {
      throw new BadRequestException("2can returned no payment URL");
    }

    return {
      provider: PAYMENT_PROVIDERS.RUB_2CAN,
      id: providerPaymentId,
      providerPaymentId,
      status,
      paymentUrl,
      // 2can returns a hosted payment page. It is intentionally also exposed
      // as qrUrl so all existing clients keep receiving the same string fields.
      qrUrl: paymentUrl,
      raw: response,
    };
  }

  private normalizeDoverkaPayResponse(response: Record<string, unknown>) {
    const providerPaymentId = this.firstString(response, [
      "order_transaction_id",
      "id",
    ]);
    // `link` is the actual bank/SBP payment link. `public_link` is only a
    // DoverkaPay hosted page and must not be returned to QR consumers.
    const paymentUrl = this.firstString(response, ["link"]);
    const qrUrl = paymentUrl;
    const status = this.firstString(response, ["status"]);
    if (response.requires_verification === true) {
      throw new BadRequestException(
        "DoverkaPay KYC is enabled for this API key. Disable it in DoverkaPay before using this provider",
      );
    }
    if (!providerPaymentId) {
      throw new BadRequestException(
        "DoverkaPay returned no payment identifier",
      );
    }
    if (!paymentUrl) {
      throw new BadRequestException("DoverkaPay returned no payment link");
    }
    return {
      provider: PAYMENT_PROVIDERS.RUB_DOVERKAPAY,
      providerPaymentId,
      paymentUrl,
      qrUrl,
      status,
      raw: response,
    };
  }

  private normalizeDoverkaPayStatus(response: Record<string, unknown>) {
    const paymentUrl = this.firstString(response, ["link"]);
    const providerPaymentId = this.firstString(response, [
      "order_transaction_id",
    ]);
    return {
      provider: PAYMENT_PROVIDERS.RUB_DOVERKAPAY,
      providerPaymentId,
      status: this.firstString(response, ["status"]),
      paymentUrl,
      qrUrl: paymentUrl,
      raw: response,
    };
  }

  private formatNspkFailures(response: Record<string, unknown>) {
    const failures = Array.isArray(response.failures) ? response.failures : [];
    const message = failures
      .map((failure) => {
        if (!failure || typeof failure !== "object") return "";
        const row = failure as Record<string, unknown>;
        return [row.id, row.description].filter(Boolean).join(": ");
      })
      .filter(Boolean)
      .join("; ");

    return message || "NSPK payment provider returned failure";
  }

  private normalizeBase64Qr(value?: string) {
    if (!value) return undefined;
    if (/^data:image\//i.test(value)) return value;

    return `data:image/png;base64,${value}`;
  }

  private buildQrImageUrl(qrPayload: string) {
    return `https://api.qrserver.com/v1/create-qr-code/?size=480x480&data=${encodeURIComponent(
      qrPayload,
    )}`;
  }

  private formatAmount(amount: number) {
    return amount.toFixed(2);
  }

  private getEnv(): RubPaymentEnv {
    const apiUrl = process.env[ENV_KEYS.RUB_PAYMENT_API_URL]?.trim();
    const apiKeyAuth = process.env[ENV_KEYS.RUB_PAYMENT_API_KEY_AUTH]?.trim();
    const terminalName =
      process.env[ENV_KEYS.RUB_PAYMENT_TERMINAL_NAME]?.trim();
    const terminalKey = process.env[ENV_KEYS.RUB_PAYMENT_TERMINAL_KEY]?.trim();

    if (!apiUrl || !apiKeyAuth || !terminalName || !terminalKey) {
      throw new BadRequestException("RUB payment env is not configured");
    }

    return { apiUrl, apiKeyAuth, terminalName, terminalKey };
  }

  private getArbipayEnv() {
    const apiUrl =
      process.env[ENV_KEYS.ARBIPAY_API_URL]?.trim() || "https://arbipay.online";
    const clientId = process.env[ENV_KEYS.ARBIPAY_CLIENT_ID]?.trim();
    const privateKeyBase64 =
      process.env[ENV_KEYS.ARBIPAY_PRIVATE_KEY_BASE64]?.trim();

    const privateKey = this.normalizeArbipayPrivateKey(privateKeyBase64);

    const missing = [
      !apiUrl ? ENV_KEYS.ARBIPAY_API_URL : "",
      !clientId ? ENV_KEYS.ARBIPAY_CLIENT_ID : "",
      !privateKey ? ENV_KEYS.ARBIPAY_PRIVATE_KEY_BASE64 : "",
    ].filter(Boolean);

    if (missing.length || !clientId || !privateKey) {
      throw new BadRequestException(
        `ARBIPAY payment env is not configured: ${missing.join(", ")}`,
      );
    }

    return {
      apiUrl,
      clientId,
      privateKey,
      returnUrl: process.env[ENV_KEYS.ARBIPAY_RETURN_URL]?.trim() || undefined,
    };
  }

  private getTwoCanEnv(): TwoCanPaymentEnv {
    const apiUrl =
      process.env[ENV_KEYS.TWO_CAN_API_URL]?.trim() ||
      "https://api-ecom-gateway.2can.ru";
    const shopId = process.env[ENV_KEYS.TWO_CAN_SHOP_ID]?.trim();
    const secretKey = process.env[ENV_KEYS.TWO_CAN_SECRET_KEY]?.trim();
    const callbackUrl = this.getTwoCanCallbackUrl();
    const returnUrl =
      process.env[ENV_KEYS.TWO_CAN_RETURN_URL]?.trim() ||
      this.getPublicApiUrl();
    const testValue = String(process.env[ENV_KEYS.TWO_CAN_TEST_MODE] || "")
      .trim()
      .toLowerCase();
    const test = ["1", "true", "yes", "on"].includes(testValue);
    const missing = [
      !shopId ? ENV_KEYS.TWO_CAN_SHOP_ID : "",
      !secretKey ? ENV_KEYS.TWO_CAN_SECRET_KEY : "",
      !returnUrl ? ENV_KEYS.TWO_CAN_RETURN_URL : "",
    ].filter(Boolean);

    if (missing.length || !shopId || !secretKey || !returnUrl) {
      throw new BadRequestException(
        `2can payment env is not configured: ${missing.join(", ")}`,
      );
    }

    if (!/^https?:\/\//i.test(returnUrl)) {
      throw new BadRequestException(
        "2can return URL must be an absolute HTTP(S) URL",
      );
    }
    if (callbackUrl && !/^https?:\/\//i.test(callbackUrl)) {
      throw new BadRequestException(
        "2can callback URL must be an absolute HTTP(S) URL",
      );
    }

    return { apiUrl, shopId, secretKey, callbackUrl, returnUrl, test };
  }

  private async getMultiflowEnv(
    testMode?: boolean,
  ): Promise<MultiflowPaymentEnv> {
    const apiUrl =
      process.env[ENV_KEYS.MULTIFLOW_API_URL]?.trim() ||
      "https://multiflow.cc/api";
    const envTestMode = ["1", "true", "yes", "on"].includes(
      String(process.env[ENV_KEYS.MULTIFLOW_TEST_MODE] || "")
        .trim()
        .toLowerCase(),
    );
    const config = await this.prisma.diditConfig
      .findUnique({
        where: { id: "default" },
        select: { multiflowTestMode: true },
      })
      .catch(() => null);
    const test = testMode ?? config?.multiflowTestMode ?? envTestMode;
    const apiKey = (
      test
        ? process.env[ENV_KEYS.MULTIFLOW_TEST_API_KEY]
        : process.env[ENV_KEYS.MULTIFLOW_API_KEY]
    )?.trim();
    const pointIdKey =
      test && process.env[ENV_KEYS.MULTIFLOW_TEST_POINT_ID]?.trim()
        ? ENV_KEYS.MULTIFLOW_TEST_POINT_ID
        : ENV_KEYS.MULTIFLOW_POINT_ID;
    const pointId = Number(process.env[pointIdKey]?.trim());
    if (!apiKey || !Number.isInteger(pointId) || pointId <= 0) {
      throw new BadRequestException(
        `MultiFlow payment env is not configured: API key and ${pointIdKey} are required`,
      );
    }
    return { apiUrl, apiKey, pointId, test };
  }

  private getDoverkaPayEnv(): DoverkaPayPaymentEnv {
    const apiUrl =
      process.env[ENV_KEYS.DOVERKAPAY_API_URL]?.trim() ||
      "https://api.doverkapay.com";
    const apiKey = process.env[ENV_KEYS.DOVERKAPAY_API_KEY]?.trim();
    const returnUrl = process.env[ENV_KEYS.DOVERKAPAY_RETURN_URL]?.trim();
    if (!apiKey) {
      throw new BadRequestException(
        "DoverkaPay payment env is not configured: DOVERKAPAY_API_KEY is required",
      );
    }
    if (returnUrl && !/^https?:\/\//i.test(returnUrl)) {
      throw new BadRequestException(
        "DoverkaPay return URL must be an absolute HTTP(S) URL",
      );
    }
    return { apiUrl, apiKey, returnUrl };
  }

  private getTwoCanCallbackUrl() {
    return (
      process.env[ENV_KEYS.TWO_CAN_CALLBACK_URL]?.trim() ||
      this.getSbpBusinessCallbackUrl()
    );
  }

  private getDoverkaPayCallbackUrl() {
    const callbackUrl =
      process.env[ENV_KEYS.DOVERKAPAY_CALLBACK_URL]?.trim() ||
      `${this.getPublicApiUrl()}/api/exchange/payment/doverkapay/callback`;
    if (!/^https?:\/\//i.test(callbackUrl)) {
      throw new BadRequestException(
        "DoverkaPay callback URL must be an absolute HTTP(S) URL",
      );
    }
    return callbackUrl;
  }

  /**
   * Accept base64-encoded PEM or base64-encoded PKCS#8 DER.
   */
  private normalizeArbipayPrivateKey(value: string | undefined) {
    if (!value) return undefined;

    const decoded = Buffer.from(value.replace(/\s+/g, ""), "base64");
    const text = decoded.toString("utf8");
    const pemMatch = text.match(
      /-----BEGIN ([^-]+)-----([\s\S]*?)(?:-----END \1-----|$)/,
    );

    try {
      if (pemMatch) {
        const type = pemMatch[1];
        const body = pemMatch[2].replace(/\s+/g, "");
        const pem = `-----BEGIN ${type}-----\n${body.match(/.{1,64}/g)?.join("\n")}\n-----END ${type}-----\n`;
        return createPrivateKey({
          key: pem,
          format: "pem",
          type: "pkcs8",
        })
          .export({ type: "pkcs8", format: "pem" })
          .toString();
      }

      return createPrivateKey({
        key: decoded,
        format: "der",
        type: "pkcs8",
      })
        .export({ type: "pkcs8", format: "pem" })
        .toString();
    } catch {
      return undefined;
    }
  }

  private createArbipayJwt(
    env: ReturnType<RubPaymentProviderService["getArbipayEnv"]>,
    data?: Record<string, unknown>,
  ) {
    const encode = (value: string) =>
      Buffer.from(value, "utf8")
        .toString("base64")
        .replace(/=/g, "")
        .replace(/\+/g, "-")
        .replace(/\//g, "_");
    const header = encode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
    const payload = encode(
      JSON.stringify({
        // ARBIPAY documents client_id as a string claim. Keep the value
        // unchanged even when it contains only digits.
        client_id: env.clientId,
        exp: Math.floor(Date.now() / 1000) + 300,
        ...(data ? { data } : {}),
      }),
    );
    const signingInput = `${header}.${payload}`;

    const keyObject = createPrivateKey({
      key: env.privateKey,
      format: "pem",
      type: "pkcs8",
    });

    const signer = createSign("RSA-SHA256");
    signer.update(signingInput);
    signer.end();

    const signature = signer
      .sign(keyObject)
      .toString("base64")
      .replace(/=/g, "")
      .replace(/\+/g, "-")
      .replace(/\//g, "_");

    return `${signingInput}.${signature}`;
  }

  private getArbipayCallbackUrl() {
    return (
      process.env[ENV_KEYS.ARBIPAY_CALLBACK_URL]?.trim() ||
      `${this.getPublicApiUrl()}/api/exchange/payment/arbipay/callback`
    );
  }

  getSbpBusinessCallbackUrl() {
    return (
      process.env[ENV_KEYS.RUB_PAYMENT_CALLBACK_URL]?.trim() ||
      `${this.getPublicApiUrl()}/api/exchange/payment/callback`
    );
  }

  getExternalSbpBusinessCallbackUrl() {
    const callbackUrl =
      process.env[ENV_KEYS.EXTERNAL_RUB_PAYMENT_CALLBACK_URL]?.trim() ||
      this.getSbpBusinessCallbackUrl();

    if (!/^https?:\/\//i.test(callbackUrl)) {
      throw new BadRequestException(
        "External RUB payment callback url must be an absolute HTTP(S) URL",
      );
    }

    return callbackUrl;
  }

  getExternalSbpBusinessEnv(): RubPaymentEnv {
    const apiUrl = process.env[ENV_KEYS.EXTERNAL_RUB_PAYMENT_API_URL]?.trim();
    const apiKeyAuth =
      process.env[ENV_KEYS.EXTERNAL_RUB_PAYMENT_API_KEY_AUTH]?.trim();
    const terminalName =
      process.env[ENV_KEYS.EXTERNAL_RUB_PAYMENT_TERMINAL_NAME]?.trim();
    const terminalKey =
      process.env[ENV_KEYS.EXTERNAL_RUB_PAYMENT_TERMINAL_KEY]?.trim();

    if (!apiUrl || !apiKeyAuth || !terminalName || !terminalKey) {
      throw new BadRequestException(
        "External SBP payment env is not configured",
      );
    }

    return { apiUrl, apiKeyAuth, terminalName, terminalKey };
  }

  private getNspkEnv(): NspkPaymentEnv {
    const apiUrl =
      process.env[ENV_KEYS.NSPK_PAYMENT_API_URL]?.trim() ||
      "https://adm-obmenka.bot";
    const name = process.env[ENV_KEYS.NSPK_PAYMENT_NAME]?.trim();
    const merchant = process.env[ENV_KEYS.NSPK_PAYMENT_MERCHANT]?.trim();
    const secret = process.env[ENV_KEYS.NSPK_PAYMENT_SECRET]?.trim();

    if (!apiUrl || !name || !merchant || !secret) {
      throw new BadRequestException("NSPK payment env is not configured");
    }

    return { apiUrl, name, merchant, secret };
  }

  private getNspkCallbackUrl() {
    return (
      process.env[ENV_KEYS.NSPK_PAYMENT_CALLBACK_URL]?.trim() ||
      this.getSbpBusinessCallbackUrl()
    );
  }

  private getPublicApiUrl() {
    return (process.env.PUBLIC_API_URL || "").replace(/\/$/, "");
  }

  private stableJson(value: unknown): string {
    if (Array.isArray(value)) {
      return `[${value.map((item) => this.stableJson(item)).join(",")}]`;
    }

    if (value && typeof value === "object") {
      const record = value as Record<string, unknown>;
      return `{${Object.keys(record)
        .sort()
        .map((key) => `${JSON.stringify(key)}:${this.stableJson(record[key])}`)
        .join(",")}}`;
    }

    return JSON.stringify(value);
  }

  private topLevelSortedJson(payload: Record<string, unknown>) {
    return JSON.stringify(
      Object.fromEntries(
        Object.keys(payload)
          .sort()
          .map((key) => [key, payload[key]]),
      ),
    );
  }

  private isArbipaySignatureMatch(signature: string, expected: string) {
    if (signature.length !== expected.length) return false;

    return timingSafeEqual(
      Buffer.from(signature, "utf8"),
      Buffer.from(expected, "utf8"),
    );
  }

  private getObject(source: Record<string, unknown>, key: string) {
    const value = source[key];

    return value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : null;
  }

  private firstString(source: Record<string, unknown>, keys: string[]) {
    for (const key of keys) {
      const value = source[key];

      if (typeof value === "string" && value.trim()) {
        return value;
      }

      if (typeof value === "number") {
        return String(value);
      }
    }

    return undefined;
  }

  private firstNumber(source: Record<string, unknown>, keys: string[]) {
    for (const key of keys) {
      const value = source[key];

      if (typeof value === "number" && Number.isFinite(value)) {
        return value;
      }

      if (typeof value === "string" && value.trim()) {
        const numberValue = Number(value);

        if (Number.isFinite(numberValue)) {
          return numberValue;
        }
      }
    }

    return undefined;
  }
}
