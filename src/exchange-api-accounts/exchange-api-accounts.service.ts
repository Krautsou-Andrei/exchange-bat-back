import { BadRequestException, Injectable } from "@nestjs/common";
import { EXCHANGE_API_PROVIDER, ExchangeApiAccount } from "@prisma/client";
import axios, { AxiosError } from "axios";
import { createHmac } from "crypto";
import { PrismaService } from "src/prisma/prisma.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import {
  CreateExchangeApiAccountDto,
  UpdateExchangeApiAccountDto,
} from "./dto/exchange-api-account.dto";

export type WalletBalance = {
  wallet: string;
  totalUsd: number;
  rawTotal?: string;
};
type CoinAmount = { coin: string; amount: number };
export type AccountBalanceReport = {
  accountId: string;
  title: string;
  exchangeId: EXCHANGE_API_PROVIDER;
  wallets: WalletBalance[];
  totalUsd: number;
  error?: string;
};

@Injectable()
export class ExchangeApiAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secretCrypto: SecretCryptoService,
  ) {}

  async list() {
    const data = await this.prisma.exchangeApiAccount.findMany({
      orderBy: { createdAt: "desc" },
    });
    return { data: data.map((item) => this.safe(item)), total: data.length };
  }

  async get(id: string) {
    return this.safe(
      await this.prisma.exchangeApiAccount.findUniqueOrThrow({ where: { id } }),
    );
  }

  async create(dto: CreateExchangeApiAccountDto) {
    const item = await this.prisma.exchangeApiAccount.create({
      data: this.clean(dto),
    });
    return this.safe(item);
  }

  async update(id: string, dto: UpdateExchangeApiAccountDto) {
    const item = await this.prisma.exchangeApiAccount.update({
      where: { id },
      data: this.clean(dto),
    });
    return this.safe(item);
  }

  async remove(id: string) {
    await this.prisma.exchangeApiAccount.delete({ where: { id } });
    return { id };
  }

  async checkAllBalances() {
    const accounts = await this.prisma.exchangeApiAccount.findMany({
      where: { isActive: true },
      orderBy: { title: "asc" },
    });

    return Promise.all(
      accounts.map((account) => this.checkAccountBalanceSafe(account)),
    );
  }

  private async checkAccountBalanceSafe(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    try {
      switch (account.exchangeId) {
        case EXCHANGE_API_PROVIDER.BYBIT:
          return await this.checkBybitBalance(account);
        case EXCHANGE_API_PROVIDER.BINGX:
          return await this.checkBingxBalance(account);
        case EXCHANGE_API_PROVIDER.BINANCE:
          return await this.checkBinanceBalance(account);
        case EXCHANGE_API_PROVIDER.OKX:
          return await this.checkOkxBalance(account);
        case EXCHANGE_API_PROVIDER.MEXC:
          return await this.checkMexcBalance(account);
        case EXCHANGE_API_PROVIDER.HTX:
          return await this.checkHtxBalance(account);
        default:
          throw new BadRequestException(
            `Unsupported exchange: ${account.exchangeId}`,
          );
      }
    } catch (error) {
      this.logExchangeApiError(account, error);

      return {
        accountId: account.id,
        title: account.title,
        exchangeId: account.exchangeId,
        wallets: [],
        totalUsd: 0,
        error: this.getErrorMessage(error),
      };
    }
  }

  private async checkBybitBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const [unified, fund] = await Promise.all([
      this.bybitGet(account, "/v5/account/wallet-balance", {
        accountType: "UNIFIED",
      }).catch((error) => ({ __error: error })),
      this.bybitGet(account, "/v5/asset/transfer/query-account-coins-balance", {
        accountType: "FUND",
      }).catch((error) => ({ __error: error })),
    ]);
    const wallets: WalletBalance[] = [];

    if (!("__error" in unified)) {
      const row = Array.isArray(unified.result?.list)
        ? unified.result.list[0]
        : undefined;
      const total = this.toNumber(row?.totalWalletBalance || row?.totalEquity);
      wallets.push({
        wallet: "UNIFIED",
        totalUsd: total,
        rawTotal: String(row?.totalWalletBalance || row?.totalEquity || "0"),
      });
    } else {
      this.logExchangeApiError(account, unified.__error, "BYBIT_UNIFIED");
    }

    if (!("__error" in fund)) {
      const balances = Array.isArray(fund.result?.balance)
        ? fund.result.balance
        : [];
      const total = balances.reduce(
        (sum: number, coin: { walletBalance?: unknown; coin?: unknown }) => {
          if (
            String(coin.coin || "").toUpperCase() === "USDT" ||
            String(coin.coin || "").toUpperCase() === "USDC"
          ) {
            return sum + this.toNumber(coin.walletBalance);
          }
          return sum;
        },
        0,
      );
      wallets.push({
        wallet: "FUND",
        totalUsd: total,
        rawTotal: String(total),
      });
    } else {
      this.logExchangeApiError(account, fund.__error, "BYBIT_FUND");
    }

    const totalUsd = wallets.reduce((sum, wallet) => sum + wallet.totalUsd, 0);
    return {
      accountId: account.id,
      title: account.title,
      exchangeId: account.exchangeId,
      wallets,
      totalUsd,
    };
  }

  private async checkBingxBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const data = await this.signedQuery(
      account,
      "/openApi/spot/v1/account/balance",
      {},
      "X-BX-APIKEY",
      "signature",
    );
    const balances = this.extractCoins(
      data.data?.balances || data.data || data.balances,
    );
    return this.coinReport(account, [this.walletFromCoins("SPOT", balances)]);
  }

  private async checkBinanceBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const data = await this.signedQuery(
      account,
      "/api/v3/account",
      {},
      "X-MBX-APIKEY",
      "signature",
    );
    return this.coinReport(account, [
      this.walletFromCoins("SPOT", this.extractCoins(data.balances)),
    ]);
  }

  private async checkMexcBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const data = await this.signedQuery(
      account,
      "/api/v3/account",
      {},
      "X-MEXC-APIKEY",
      "signature",
    );
    return this.coinReport(account, [
      this.walletFromCoins("SPOT", this.extractCoins(data.balances)),
    ]);
  }

  private async checkOkxBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const path = "/api/v5/account/balance";
    const timestamp = new Date().toISOString();
    const sign = createHmac("sha256", this.getApiSecret(account))
      .update(timestamp + "GET" + path)
      .digest("base64");
    const response = await axios.get<Record<string, any>>(
      this.getBaseUrl(account) + path,
      {
        timeout: 15000,
        headers: {
          "OK-ACCESS-KEY": this.getApiKey(account),
          "OK-ACCESS-SIGN": sign,
          "OK-ACCESS-TIMESTAMP": timestamp,
          "OK-ACCESS-PASSPHRASE":
            this.secretCrypto.decrypt(account.apiPassphrase) ||
            account.apiPassphrase ||
            "",
          "Content-Type": "application/json",
        },
      },
    );
    if (response.data.code !== "0") {
      throw new BadRequestException(response.data.msg || "OKX balance error");
    }
    const row = response.data.data?.[0];
    const details = this.extractCoins(row?.details || []);
    const total = this.toNumber(row?.totalEq) || this.stableTotal(details);
    return this.coinReport(account, [
      { wallet: "TRADING", totalUsd: total, rawTotal: String(total) },
    ]);
  }

  private async checkHtxBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const accounts = await this.htxSignedGet(
      account,
      "/v1/account/accounts",
      {},
    );
    const rows = Array.isArray(accounts.data) ? accounts.data : [];
    const wallets: WalletBalance[] = [];
    for (const row of rows.filter((item: any) => item.state === "working")) {
      const balance = await this.htxSignedGet(
        account,
        "/v1/account/accounts/" + row.id + "/balance",
        {},
      );
      wallets.push(
        this.walletFromCoins(
          String(row.type || row.id).toUpperCase(),
          this.extractCoins(balance.data?.list || []),
        ),
      );
    }
    return this.coinReport(account, wallets);
  }

  private async signedQuery(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string>,
    apiKeyHeader: string,
    signatureParam: string,
  ) {
    const query = new URLSearchParams({
      ...params,
      timestamp: Date.now().toString(),
      recvWindow: "5000",
    });
    const sign = createHmac("sha256", this.getApiSecret(account))
      .update(query.toString())
      .digest("hex");
    query.set(signatureParam, sign);
    const response = await axios.get<Record<string, any>>(
      this.getBaseUrl(account) + path + "?" + query.toString(),
      {
        timeout: 15000,
        headers: {
          [apiKeyHeader]: this.getApiKey(account),
          "Content-Type": "application/json",
        },
      },
    );
    if (response.data.code && ![0, "0"].includes(response.data.code)) {
      throw new BadRequestException(
        response.data.msg || response.data.message || "Exchange balance error",
      );
    }
    return response.data;
  }

  private async htxSignedGet(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string>,
  ) {
    const host = new URL(this.getBaseUrl(account)).host;
    const authParams: Record<string, string> = {
      AccessKeyId: this.getApiKey(account),
      SignatureMethod: "HmacSHA256",
      SignatureVersion: "2",
      Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, ""),
      ...params,
    };
    const canonical = Object.keys(authParams)
      .sort()
      .map(
        (key) =>
          encodeURIComponent(key) + "=" + encodeURIComponent(authParams[key]),
      )
      .join("&");
    const payload = ["GET", host, path, canonical].join("\n");
    const signature = createHmac("sha256", this.getApiSecret(account))
      .update(payload)
      .digest("base64");
    const query = canonical + "&Signature=" + encodeURIComponent(signature);
    const response = await axios.get<Record<string, any>>(
      this.getBaseUrl(account) + path + "?" + query,
      { timeout: 15000 },
    );
    if (response.data.status && response.data.status !== "ok") {
      throw new BadRequestException(
        response.data["err-msg"] || "HTX balance error",
      );
    }
    return response.data;
  }

  private coinReport(
    account: ExchangeApiAccount,
    wallets: WalletBalance[],
  ): AccountBalanceReport {
    const totalUsd = wallets.reduce((sum, wallet) => sum + wallet.totalUsd, 0);
    return {
      accountId: account.id,
      title: account.title,
      exchangeId: account.exchangeId,
      wallets,
      totalUsd,
    };
  }

  private walletFromCoins(wallet: string, coins: CoinAmount[]): WalletBalance {
    const total = this.stableTotal(coins);
    return { wallet, totalUsd: total, rawTotal: String(total) };
  }

  private stableTotal(coins: CoinAmount[]) {
    return coins
      .filter((coin) =>
        ["USDT", "USDC", "USD"].includes(coin.coin.toUpperCase()),
      )
      .reduce((sum, coin) => sum + coin.amount, 0);
  }

  private extractCoins(source: unknown): CoinAmount[] {
    if (!Array.isArray(source)) return [];
    return source
      .map((item: any) => ({
        coin: String(
          item.coin || item.asset || item.ccy || item.currency || "",
        ),
        amount:
          this.toNumber(item.walletBalance) ||
          this.toNumber(item.eqUsd) ||
          this.toNumber(item.eq) ||
          this.toNumber(item.cashBal) ||
          this.toNumber(item.balance) ||
          this.toNumber(item.bal) ||
          this.toNumber(item.free) + this.toNumber(item.locked) ||
          this.toNumber(item.available),
      }))
      .filter((item) => item.coin);
  }

  private async bybitGet(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string>,
  ) {
    const query = new URLSearchParams(params).toString();
    const timestamp = Date.now().toString();
    const recvWindow = "5000";
    const payload = timestamp + this.getApiKey(account) + recvWindow + query;
    const apiSecret = this.getApiSecret(account);
    const sign = createHmac("sha256", apiSecret).update(payload).digest("hex");
    const response = await axios.get<Record<string, any>>(
      `${this.getBaseUrl(account)}${path}?${query}`,
      {
        timeout: 15000,
        headers: {
          "X-BAPI-API-KEY": this.getApiKey(account),
          "X-BAPI-TIMESTAMP": timestamp,
          "X-BAPI-RECV-WINDOW": recvWindow,
          "X-BAPI-SIGN": sign,
        },
      },
    );

    if (response.data.retCode !== 0) {
      throw new BadRequestException(
        response.data.retMsg || `Bybit retCode ${response.data.retCode}`,
      );
    }

    return response.data;
  }

  formatReports(reports: AccountBalanceReport[]) {
    const lines = ["<b>Балансы бирж</b>"];
    let total = 0;
    for (const report of reports) {
      if (report.error) {
        lines.push(`- ${report.title}: ошибка — ${report.error}`);
        continue;
      }
      total += report.totalUsd;
      const wallets = report.wallets
        .map(
          (wallet) => `${wallet.wallet}: ${this.formatMoney(wallet.totalUsd)}`,
        )
        .join("; ");
      lines.push(
        `- ${report.title}: ${this.formatMoney(report.totalUsd)}${wallets ? ` (${wallets})` : ""}`,
      );
    }
    lines.push(`Итого: <b>${this.formatMoney(total)}</b>`);
    return lines.join("\n");
  }

  private clean<T extends Partial<CreateExchangeApiAccountDto>>(dto: T) {
    return {
      ...dto,
      ...(dto.apiSecret
        ? { apiSecret: this.secretCrypto.encrypt(dto.apiSecret.trim())! }
        : {}),
      ...(dto.apiPassphrase
        ? { apiPassphrase: this.secretCrypto.encrypt(dto.apiPassphrase)! }
        : {}),
      ...(dto.apiBaseUrl
        ? { apiBaseUrl: dto.apiBaseUrl.trim().replace(/\/$/, "") }
        : {}),
      ...(dto.apiKey ? { apiKey: dto.apiKey.trim() } : {}),
    };
  }

  private safe(item: ExchangeApiAccount) {
    return {
      ...item,
      apiSecret: "",
      apiPassphrase: "",
      hasApiSecret: true,
      hasApiPassphrase: Boolean(item.apiPassphrase),
    };
  }

  private toNumber(value: unknown) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  formatMoney(value: number) {
    return (
      new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(
        value,
      ) + " USD"
    );
  }

  private getBaseUrl(account: ExchangeApiAccount) {
    return account.apiBaseUrl.trim().replace(/\/$/, "");
  }

  private getApiKey(account: ExchangeApiAccount) {
    return account.apiKey.trim();
  }

  private getApiSecret(account: ExchangeApiAccount) {
    return this.secretCrypto.decrypt(account.apiSecret)!.trim();
  }

  private logExchangeApiError(
    account: ExchangeApiAccount,
    error: unknown,
    wallet?: string,
  ) {
    const context = {
      accountId: account.id,
      title: account.title,
      exchangeId: account.exchangeId,
      apiBaseUrl: this.getBaseUrl(account),
      wallet,
    };

    if (axios.isAxiosError(error)) {
      console.error("[exchange-api] balance check failed", {
        ...context,
        status: error.response?.status,
        statusText: error.response?.statusText,
        method: error.config?.method?.toUpperCase(),
        url: this.sanitizeRequestUrl(error.config?.url),
        response: this.sanitizeResponseData(error.response?.data),
        message: error.message,
      });
      return;
    }

    console.error("[exchange-api] balance check failed", {
      ...context,
      message: error instanceof Error ? error.message : String(error),
    });
  }

  private sanitizeRequestUrl(url?: string) {
    if (!url) return undefined;
    try {
      const parsed = new URL(url);
      if (parsed.searchParams.has("signature")) {
        parsed.searchParams.set("signature", "***");
      }
      if (parsed.searchParams.has("Signature")) {
        parsed.searchParams.set("Signature", "***");
      }
      if (parsed.searchParams.has("AccessKeyId")) {
        parsed.searchParams.set("AccessKeyId", "***");
      }
      return parsed.toString();
    } catch {
      return url
        .replace(/signature=[^&]+/gi, "signature=***")
        .replace(/Signature=[^&]+/g, "Signature=***")
        .replace(/AccessKeyId=[^&]+/g, "AccessKeyId=***");
    }
  }

  private sanitizeResponseData(data: unknown) {
    if (!data || typeof data !== "object") return data;
    try {
      return JSON.parse(JSON.stringify(data));
    } catch {
      return String(data);
    }
  }

  private getErrorMessage(error: unknown) {
    if (error instanceof BadRequestException) {
      const response = error.getResponse();
      if (typeof response === "string") return response;
      if (response && typeof response === "object" && "message" in response) {
        const message = (response as { message?: unknown }).message;
        if (typeof message === "string") return message;
      }
    }
    if (axios.isAxiosError(error)) {
      const axiosError = error as AxiosError<{
        code?: string | number;
        retMsg?: string;
        ret_msg?: string;
        message?: string;
        msg?: string;
        "err-code"?: string;
        "err-msg"?: string;
      }>;
      const data = axiosError.response?.data;
      const message =
        axiosError.response?.data?.retMsg ||
        axiosError.response?.data?.ret_msg ||
        axiosError.response?.data?.message ||
        axiosError.response?.data?.msg ||
        axiosError.response?.data?.["err-msg"] ||
        axiosError.message;
      const code =
        data?.code || data?.["err-code"] || axiosError.response?.status;

      return code ? `${message} (${code})` : message;
    }
    return error instanceof Error ? error.message : "неизвестная ошибка";
  }
}
