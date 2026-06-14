import { BadRequestException, Injectable } from "@nestjs/common";
import axios from "axios";
import { Buffer } from "buffer";
import {
  ENV_KEYS,
  PAYMENT_PROVIDERS,
} from "src/shared/constants/currencies";

type CreateRubPaymentParams = {
  externalId: string;
  amount: number;
  callbackUrl: string;
};

type RubPaymentEnv = {
  apiUrl: string;
  apiKeyAuth: string;
  terminalName: string;
  terminalKey: string;
};

type RubPaymentProviderResponse = {
  providerPaymentId?: string;
  paymentUrl?: string;
  qrUrl?: string;
  paymentUrl2?: string;
  qrUrl2?: string;
  qrCookie?: string;
  status?: string;
  raw: Record<string, unknown>;
};

@Injectable()
export class RubPaymentProviderService {
  getProviderName() {
    return PAYMENT_PROVIDERS.RUB_SBP_BUSINESS;
  }

  getCallbackUrl() {
    return (
      process.env[ENV_KEYS.RUB_PAYMENT_CALLBACK_URL] ||
      `${this.getPublicApiUrl()}/api/exchange/payment/callback`
    );
  }

  async createPayment(
    params: CreateRubPaymentParams,
  ): Promise<RubPaymentProviderResponse> {
    const env = this.getEnv();

    const json = {
      rub: this.formatAmount(params.amount),
      type: "3",
      id_order: params.externalId,
      CallbackUrl: params.callbackUrl,
    };
    const auth = Buffer.from(`${env.terminalName}:${env.terminalKey}`).toString(
      "base64",
    );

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
          timeout: Number(process.env[ENV_KEYS.RUB_PAYMENT_TIMEOUT_MS] || 15000),
        },
      );
      return this.normalizeResponse(response.data, response.headers["set-cookie"]);
    } catch (error) {
      console.error("[rub-payment] create payment failed", error);
      throw new BadRequestException("Failed to create RUB payment");
    }
  }

  private normalizeResponse(
    response: Record<string, unknown>,
    setCookie?: string[] | string,
  ): RubPaymentProviderResponse {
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

  private formatAmount(amount: number) {
    return amount.toFixed(2);
  }

  private getEnv(): RubPaymentEnv {
    const apiUrl = process.env[ENV_KEYS.RUB_PAYMENT_API_URL]?.trim();
    const apiKeyAuth = process.env[ENV_KEYS.RUB_PAYMENT_API_KEY_AUTH]?.trim();
    const terminalName = process.env[ENV_KEYS.RUB_PAYMENT_TERMINAL_NAME]?.trim();
    const terminalKey = process.env[ENV_KEYS.RUB_PAYMENT_TERMINAL_KEY]?.trim();

    if (!apiUrl || !apiKeyAuth || !terminalName || !terminalKey) {
      throw new BadRequestException("RUB payment env is not configured");
    }

    return { apiUrl, apiKeyAuth, terminalName, terminalKey };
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
}
