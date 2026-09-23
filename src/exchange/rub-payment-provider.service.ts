/* eslint-disable no-console */
import {
  BadRequestException,
  HttpException,
  Injectable,
  ServiceUnavailableException,
} from "@nestjs/common";
import axios, { AxiosError } from "axios";
import { Buffer } from "buffer";
import { createHash, createHmac } from "crypto";
import { PrismaService } from "src/prisma/prisma.service";
import { ENV_KEYS, PAYMENT_PROVIDERS } from "src/shared/constants/currencies";
import { sleep } from "src/shared/lib/sleep";

type CreateRubPaymentParams = {
  externalId: string;
  amount: number;
  callbackUrl: string;
  rateSource?: RubPaymentRateSource;
  rubPaymentEnv?: RubPaymentEnv;
};

export type RubPaymentRateSource = "CBR" | "RAPIRA";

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

@Injectable()
export class RubPaymentProviderService {
  constructor(private readonly prisma: PrismaService) {}

  getProviderName() {
    return PAYMENT_PROVIDERS.RUB_SBP_BUSINESS;
  }

  async getCallbackUrl(rateSource?: RubPaymentRateSource) {
    const callbackUrl = (await this.isNspkProviderEnabled(rateSource))
      ? this.getNspkCallbackUrl()
      : this.getSbpBusinessCallbackUrl();

    if (!/^https?:\/\//i.test(callbackUrl)) {
      throw new BadRequestException(
        "RUB payment callback url must be an absolute HTTP(S) URL",
      );
    }

    return callbackUrl;
  }

  async createPayment(
    params: CreateRubPaymentParams,
  ): Promise<RubPaymentProviderResponse> {
    if (params.rubPaymentEnv) {
      return this.createSbpBusinessPayment(params, params.rubPaymentEnv);
    }

    if (await this.isNspkProviderEnabled(params.rateSource)) {
      return this.createNspkPayment(params);
    }

    return this.createSbpBusinessPayment(params);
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

  async isNspkProviderEnabled(rateSource?: RubPaymentRateSource) {
    const source = rateSource || (await this.resolveRubPaymentRateSource());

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
        typeof responseData === "string"
          ? responseData.trim()
          : "";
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
        message ? `RUB payment provider rejected the request: ${message}` :
          "RUB payment provider returned an empty response",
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
    const apiUrl =
      process.env[ENV_KEYS.EXTERNAL_RUB_PAYMENT_API_URL]?.trim();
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
