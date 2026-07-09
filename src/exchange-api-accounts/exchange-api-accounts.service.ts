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

type WalletBalance = { wallet: string; totalUsd: number; rawTotal?: string };
type AccountBalanceReport = {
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
        default:
          throw new BadRequestException(
            `Unsupported exchange: ${account.exchangeId}`,
          );
      }
    } catch (error) {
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

  private async bybitGet(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string>,
  ) {
    const query = new URLSearchParams(params).toString();
    const timestamp = Date.now().toString();
    const recvWindow = "5000";
    const payload = timestamp + account.apiKey + recvWindow + query;
    const apiSecret = this.secretCrypto.decrypt(account.apiSecret)!;
    const sign = createHmac("sha256", apiSecret).update(payload).digest("hex");
    const response = await axios.get<Record<string, any>>(
      `${account.apiBaseUrl.replace(/\/$/, "")}${path}?${query}`,
      {
        timeout: 15000,
        headers: {
          "X-BAPI-API-KEY": account.apiKey,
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
        ? { apiSecret: this.secretCrypto.encrypt(dto.apiSecret)! }
        : {}),
      ...(dto.apiBaseUrl
        ? { apiBaseUrl: dto.apiBaseUrl.replace(/\/$/, "") }
        : {}),
    };
  }

  private safe(item: ExchangeApiAccount) {
    return { ...item, apiSecret: "", hasApiSecret: true };
  }

  private toNumber(value: unknown) {
    const number = Number(value);
    return Number.isFinite(number) ? number : 0;
  }

  private formatMoney(value: number) {
    return (
      new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 }).format(
        value,
      ) + " USD"
    );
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
        retMsg?: string;
        message?: string;
      }>;
      return (
        axiosError.response?.data?.retMsg ||
        axiosError.response?.data?.message ||
        axiosError.message
      );
    }
    return error instanceof Error ? error.message : "неизвестная ошибка";
  }
}
