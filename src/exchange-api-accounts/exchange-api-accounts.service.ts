import { BadRequestException, Injectable } from "@nestjs/common";
import { EXCHANGE_API_PROVIDER, ExchangeApiAccount } from "@prisma/client";
import axios, { AxiosError } from "axios";
import { createHmac } from "crypto";
import { PrismaService } from "src/prisma/prisma.service";
import { ExchangeApiRawLogger } from "src/shared/lib/exchange-api-raw-logger";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import {
  CreateExchangeApiAccountDto,
  UpdateExchangeApiAccountDto,
} from "./dto/exchange-api-account.dto";

export type WalletBalance = {
  wallet: string;
  totalUsd: number;
  rawTotal?: string;
  error?: string;
};
type CoinAmount = { coin: string; amount: number };
export type AccountBalanceReport = {
  accountId: string;
  title: string;
  exchangeId: EXCHANGE_API_PROVIDER;
  wallets: WalletBalance[];
  balanceHoldUsd: number;
  grossTotalUsd: number;
  totalUsd: number;
  error?: string;
};
export type P2pOpenOrder = {
  orderId: string;
  status?: string;
  cryptoAmount?: string;
  cryptoCurrency?: string;
  fiatAmount?: string;
  fiatCurrency?: string;
  counterpartyName?: string;
  counterpartyId?: string;
  createdAt?: string;
  raw: Record<string, any>;
};
export type P2pOpenOrdersReport = {
  accountId: string;
  title: string;
  exchangeId: EXCHANGE_API_PROVIDER;
  orders: P2pOpenOrder[];
  error?: string;
};

@Injectable()
export class ExchangeApiAccountsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly secretCrypto: SecretCryptoService,
  ) {}

  async list(query?: Record<string, unknown>) {
    const data = await this.prisma.exchangeApiAccount.findMany({
      where: {
        ...this.booleanFilter(query, "isActive"),
        ...this.booleanFilter(query, "balanceBotEnabled"),
        ...this.booleanFilter(query, "p2pBotEnabled"),
      },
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
      where: { isActive: true, balanceBotEnabled: true },
      orderBy: { title: "asc" },
    });

    const reports = await Promise.all(
      accounts.map((account) => this.checkAccountBalanceSafe(account)),
    );

    return reports;
  }

  async checkP2pOpenOrders(accountIds: string[]) {
    const ids = accountIds.map((id) => String(id || "").trim()).filter(Boolean);

    if (!ids.length) {
      return [];
    }

    const accounts = await this.prisma.exchangeApiAccount.findMany({
      where: { id: { in: ids }, isActive: true, p2pBotEnabled: true },
      orderBy: { title: "asc" },
    });

    return Promise.all(
      accounts.map((account) => this.checkAccountP2pOpenOrdersSafe(account)),
    );
  }

  private async checkAccountP2pOpenOrdersSafe(
    account: ExchangeApiAccount,
  ): Promise<P2pOpenOrdersReport> {
    try {
      switch (account.exchangeId) {
        case EXCHANGE_API_PROVIDER.BYBIT:
          return await this.checkBybitP2pOpenOrders(account);
        case EXCHANGE_API_PROVIDER.BINANCE:
          return await this.checkBinanceP2pOpenOrders(account);
        case EXCHANGE_API_PROVIDER.HTX:
          return await this.checkHtxP2pOpenOrders(account);
        case EXCHANGE_API_PROVIDER.BITGET:
          return await this.checkBitgetP2pOpenOrders(account);
        case EXCHANGE_API_PROVIDER.BINGX:
        case EXCHANGE_API_PROVIDER.OKX:
        case EXCHANGE_API_PROVIDER.MEXC:
        case EXCHANGE_API_PROVIDER.POLONIEX:
          return await this.checkGenericConfiguredP2pOpenOrders(account);
        default:
          throw new BadRequestException(
            `P2P open orders are not implemented for ${account.exchangeId}`,
          );
      }
    } catch (error) {
      this.logExchangeApiError(account, error, "P2P_OPEN_ORDERS");

      return {
        accountId: account.id,
        title: account.title,
        exchangeId: account.exchangeId,
        orders: [],
        error: this.getErrorMessage(error),
      };
    }
  }

  private async checkBybitP2pOpenOrders(
    account: ExchangeApiAccount,
  ): Promise<P2pOpenOrdersReport> {
    const endpoint = this.resolveP2pOpenOrdersEndpoint(
      account,
      "/v5/p2p/order/pending/simplifyList",
    );
    const response = await this.bybitPost(
      account,
      endpoint.path,
      { page: 1, size: 50 },
      endpoint.baseUrl,
    );
    const rows = this.extractP2pRows(
      response.result || response.data || response,
    );

    return {
      accountId: account.id,
      title: account.title,
      exchangeId: account.exchangeId,
      orders: rows
        .map((row) => this.normalizeP2pOrder(row))
        .filter((order) => this.isOpenP2pOrder(order)),
    };
  }

  private async checkHtxP2pOpenOrders(
    account: ExchangeApiAccount,
  ): Promise<P2pOpenOrdersReport> {
    const endpoint = this.resolveP2pOpenOrdersEndpoint(
      account,
      "/v1/api/c2c/order/history",
    );
    const requestPayload = {
      direct: "prev",
      limit: "100",
      ...endpoint.params,
    };
    const response =
      endpoint.method === "POST"
        ? await this.htxSignedPost(
            account,
            endpoint.path,
            requestPayload,
            endpoint.baseUrl,
          )
        : await this.htxSignedGet(
            account,
            endpoint.path,
            requestPayload,
            endpoint.baseUrl,
          );
    const rows = this.extractP2pRows(response.data || response);

    return {
      accountId: account.id,
      title: account.title,
      exchangeId: account.exchangeId,
      orders: rows
        .map((row) => this.normalizeP2pOrder(row))
        .filter((order) => this.isOpenP2pOrder(order)),
    };
  }

  private async checkBinanceP2pOpenOrders(
    account: ExchangeApiAccount,
  ): Promise<P2pOpenOrdersReport> {
    const endpoint = this.resolveP2pOpenOrdersEndpoint(
      account,
      "/sapi/v1/c2c/orderMatch/listUserOrderHistory",
    );
    const baseParams = {
      page: "1",
      rows: "100",
      ...endpoint.params,
    };
    const responses = endpoint.params.tradeType
      ? [
          await this.signedQuery(
            account,
            endpoint.path,
            baseParams,
            "X-MBX-APIKEY",
            "signature",
            endpoint.baseUrl,
          ),
        ]
      : await Promise.all(
          ["BUY", "SELL"].map((tradeType) =>
            this.signedQuery(
              account,
              endpoint.path,
              { ...baseParams, tradeType },
              "X-MBX-APIKEY",
              "signature",
              endpoint.baseUrl,
            ),
          ),
        );
    const rows = responses.flatMap((response) =>
      this.extractP2pRows(response.data || response),
    );

    return {
      accountId: account.id,
      title: account.title,
      exchangeId: account.exchangeId,
      orders: rows
        .map((row) => this.normalizeP2pOrder(row))
        .filter((order) => this.isOpenP2pOrder(order)),
    };
  }

  private async checkBitgetP2pOpenOrders(
    account: ExchangeApiAccount,
  ): Promise<P2pOpenOrdersReport> {
    const endpoint = this.resolveP2pOpenOrdersEndpoint(
      account,
      "/api/v3/p2p/pending-orders",
    );
    const response = await this.bitgetGet(
      account,
      endpoint.path,
      { limit: "10", ...endpoint.params },
      endpoint.baseUrl,
    );
    const rows = this.extractP2pRows(response.data || response);

    return {
      accountId: account.id,
      title: account.title,
      exchangeId: account.exchangeId,
      orders: rows
        .map((row) => this.normalizeP2pOrder(row))
        .filter((order) => this.isOpenP2pOrder(order)),
    };
  }

  private async checkGenericConfiguredP2pOpenOrders(
    account: ExchangeApiAccount,
  ): Promise<P2pOpenOrdersReport> {
    if (!this.cleanOptionalString(account.p2pOpenOrdersPath)) {
      throw new BadRequestException(
        `Укажите P2P endpoint/path для ${account.exchangeId}`,
      );
    }

    const endpoint = this.resolveP2pOpenOrdersEndpoint(account, "");
    const response = await this.callConfiguredP2pEndpoint(account, endpoint);
    const responseRecord: Record<string, any> = this.isRecord(response)
      ? (response as Record<string, any>)
      : {};
    const rows = this.extractP2pRows(
      responseRecord.data || responseRecord.result || response,
    );

    return {
      accountId: account.id,
      title: account.title,
      exchangeId: account.exchangeId,
      orders: rows
        .map((row) => this.normalizeP2pOrder(row))
        .filter((order) => this.isOpenP2pOrder(order)),
    };
  }

  private async callConfiguredP2pEndpoint(
    account: ExchangeApiAccount,
    endpoint: {
      baseUrl: string;
      method: "GET" | "POST";
      path: string;
      params: Record<string, string>;
    },
  ) {
    if (endpoint.method !== "GET") {
      throw new BadRequestException(
        `Для ${account.exchangeId} P2P endpoint сейчас поддерживает только GET`,
      );
    }

    switch (account.exchangeId) {
      case EXCHANGE_API_PROVIDER.BINANCE:
        return this.signedQuery(
          account,
          endpoint.path,
          endpoint.params,
          "X-MBX-APIKEY",
          "signature",
          endpoint.baseUrl,
        );
      case EXCHANGE_API_PROVIDER.BINGX:
        return this.signedQuery(
          account,
          endpoint.path,
          endpoint.params,
          "X-BX-APIKEY",
          "signature",
          endpoint.baseUrl,
        );
      case EXCHANGE_API_PROVIDER.MEXC:
        return this.signedQuery(
          account,
          endpoint.path,
          endpoint.params,
          "X-MEXC-APIKEY",
          "signature",
          endpoint.baseUrl,
        );
      case EXCHANGE_API_PROVIDER.HTX:
        return this.htxSignedGet(
          account,
          endpoint.path,
          endpoint.params,
          endpoint.baseUrl,
        );
      case EXCHANGE_API_PROVIDER.OKX:
        return this.okxGet(
          account,
          endpoint.path,
          endpoint.params,
          endpoint.baseUrl,
        );
      case EXCHANGE_API_PROVIDER.BITGET:
        return this.bitgetGet(
          account,
          endpoint.path,
          endpoint.params,
          endpoint.baseUrl,
        );
      case EXCHANGE_API_PROVIDER.POLONIEX:
        return this.poloniexGet(
          account,
          endpoint.path,
          endpoint.params,
          endpoint.baseUrl,
        );
      default:
        throw new BadRequestException(
          `P2P open orders are not implemented for ${account.exchangeId}`,
        );
    }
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
        case EXCHANGE_API_PROVIDER.BITGET:
          return await this.checkBitgetBalance(account);
        case EXCHANGE_API_PROVIDER.POLONIEX:
          return await this.checkPoloniexBalance(account);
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
        balanceHoldUsd: this.normalizeHold(account.balanceHoldUsd),
        grossTotalUsd: 0,
        totalUsd: 0,
        error: this.getErrorMessage(error),
      };
    }
  }

  private async checkBybitBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const accountTypes = ["SPOT", "FUND"];
    const responses = await Promise.all(
      accountTypes.map((accountType) =>
        this.bybitGet(
          account,
          "/v5/asset/transfer/query-account-coins-balance",
          {
            accountType,
          },
        )
          .then((data) => ({ accountType, data }))
          .catch((error) => ({ accountType, __error: error })),
      ),
    );
    const wallets: WalletBalance[] = [];
    const errors: unknown[] = [];

    for (const response of responses) {
      if (!("__error" in response)) {
        wallets.push(
          this.walletFromCoins(
            response.accountType,
            this.extractCoins(response.data.result?.balance || []),
          ),
        );
      } else {
        if (response.accountType === "SPOT") {
          try {
            wallets.push(await this.getBybitSpotFallback(account));
            continue;
          } catch (fallbackError) {
            this.logExchangeApiError(
              account,
              fallbackError,
              "BYBIT_SPOT_WALLET",
            );
          }
        }
        errors.push(response.__error);
        wallets.push(this.walletError(response.accountType, response.__error));
        this.logExchangeApiError(
          account,
          response.__error,
          `BYBIT_${response.accountType}`,
        );
      }
    }

    if (!wallets.length && errors.length) {
      throw errors[0];
    }

    return this.coinReport(account, wallets);
  }

  private async checkBingxBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const [spot, overview] = await Promise.all([
      this.signedQuery(
        account,
        "/openApi/spot/v1/account/balance",
        {},
        "X-BX-APIKEY",
        "signature",
      ).catch((error) => ({ __error: error })),
      this.signedQuery(
        account,
        "/openApi/account/v1/allAccountBalance",
        {},
        "X-BX-APIKEY",
        "signature",
      ).catch((error) => ({ __error: error })),
    ]);
    const wallets: WalletBalance[] = [];
    const errors: unknown[] = [];
    let spotTotal = 0;

    if (!("__error" in spot)) {
      const spotWallet = this.walletFromCoins(
        "SPOT",
        this.extractCoins(spot.data?.balances || spot.data || spot.balances),
      );
      spotTotal = spotWallet.totalUsd;
      wallets.push(spotWallet);
    } else {
      errors.push(spot.__error);
      wallets.push(this.walletError("SPOT", spot.__error));
      this.logExchangeApiError(account, spot.__error, "BINGX_SPOT");
    }

    if (!("__error" in overview)) {
      const overviewRows = Array.isArray(overview) ? overview : overview.data;
      const spotAndFundTotal = this.bingxOverviewTotal(overviewRows, "sopt");
      const fundTotal = Math.max(spotAndFundTotal - spotTotal, 0);
      wallets.push({
        wallet: "FUND",
        totalUsd: fundTotal,
        rawTotal: String(fundTotal),
      });
    } else {
      errors.push(overview.__error);
      wallets.push(this.walletError("FUND", overview.__error));
      this.logExchangeApiError(account, overview.__error, "BINGX_FUND");
    }

    if (!wallets.length && errors.length) {
      throw errors[0];
    }

    return this.coinReport(account, wallets);
  }

  private async checkBinanceBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const [walletsResponse, spotResponse] = await Promise.all([
      this.signedQuery(
        account,
        "/sapi/v1/asset/wallet/balance",
        { quoteAsset: "USDT" },
        "X-MBX-APIKEY",
        "signature",
      ).catch((error) => ({ __error: error })),
      this.signedQuery(
        account,
        "/api/v3/account",
        {},
        "X-MBX-APIKEY",
        "signature",
      ).catch((error) => ({ __error: error })),
    ]);
    const wallets: WalletBalance[] = [];
    const errors: unknown[] = [];
    let fundingError: unknown;

    if (!("__error" in walletsResponse) && Array.isArray(walletsResponse)) {
      const byName = new Map(
        walletsResponse.map((wallet: any) => [
          String(wallet.walletName || "").toUpperCase(),
          wallet,
        ]),
      );
      for (const walletName of ["SPOT", "FUNDING"]) {
        const wallet = byName.get(walletName);
        wallets.push({
          wallet: walletName,
          totalUsd: this.toNumber(wallet?.balance),
          rawTotal: String(wallet?.balance || "0"),
        });
      }
    } else if ("__error" in walletsResponse) {
      errors.push(walletsResponse.__error);
      fundingError = walletsResponse.__error;
      this.logExchangeApiError(
        account,
        walletsResponse.__error,
        "BINANCE_WALLET",
      );
    }

    if (
      !("__error" in spotResponse) &&
      !wallets.some((item) => item.wallet === "SPOT")
    ) {
      wallets.push(
        this.walletFromCoins("SPOT", this.extractCoins(spotResponse.balances)),
      );
    } else if ("__error" in spotResponse) {
      errors.push(spotResponse.__error);
      if (!wallets.some((item) => item.wallet === "SPOT")) {
        wallets.push(this.walletError("SPOT", spotResponse.__error));
      }
      this.logExchangeApiError(account, spotResponse.__error, "BINANCE_SPOT");
    }

    if (fundingError && !wallets.some((item) => item.wallet === "FUNDING")) {
      wallets.push(this.walletError("FUNDING", fundingError));
    }

    if (!wallets.length && errors.length) {
      throw errors[0];
    }

    return this.coinReport(account, wallets);
  }

  private async checkMexcBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const spot = await this.signedQuery(
      account,
      "/api/v3/account",
      {},
      "X-MEXC-APIKEY",
      "signature",
    ).catch((error) => ({ __error: error }));
    const wallets: WalletBalance[] = [];
    const errors: unknown[] = [];

    if (!("__error" in spot)) {
      wallets.push(
        this.walletFromCoins("SPOT", this.extractCoins(spot.balances)),
      );
    } else {
      errors.push(spot.__error);
      wallets.push(this.walletError("SPOT", spot.__error));
      this.logExchangeApiError(account, spot.__error, "MEXC_SPOT");
    }

    if (!wallets.length && errors.length) {
      throw errors[0];
    }

    return this.coinReport(account, wallets);
  }

  private async checkOkxBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const [trading, funding] = await Promise.all([
      this.okxGet(account, "/api/v5/account/balance").catch((error) => ({
        __error: error,
      })),
      this.okxGet(account, "/api/v5/asset/balances").catch((error) => ({
        __error: error,
      })),
    ]);
    const wallets: WalletBalance[] = [];
    const errors: unknown[] = [];

    if (!("__error" in trading)) {
      const row = trading.data?.[0];
      const details = this.extractCoins(row?.details || []);
      const total = this.toNumber(row?.totalEq) || this.stableTotal(details);
      wallets.push({
        wallet: "TRADING",
        totalUsd: total,
        rawTotal: String(total),
      });
    } else {
      errors.push(trading.__error);
      wallets.push(this.walletError("TRADING", trading.__error));
      this.logExchangeApiError(account, trading.__error, "OKX_TRADING");
    }

    if (!("__error" in funding)) {
      wallets.push(
        this.walletFromCoins("FUNDING", this.extractCoins(funding.data || [])),
      );
    } else {
      errors.push(funding.__error);
      wallets.push(this.walletError("FUNDING", funding.__error));
      this.logExchangeApiError(account, funding.__error, "OKX_FUNDING");
    }

    if (!wallets.length && errors.length) {
      throw errors[0];
    }

    return this.coinReport(account, wallets);
  }

  private async okxGet(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string> = {},
    baseUrl = this.getBaseUrl(account),
  ) {
    const query = new URLSearchParams(params).toString();
    const requestPath = query ? `${path}?${query}` : path;
    const timestamp = new Date().toISOString();
    const sign = createHmac("sha256", this.getApiSecret(account))
      .update(timestamp + "GET" + requestPath)
      .digest("base64");
    const response = await axios.get<Record<string, any>>(
      baseUrl + requestPath,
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
    this.logRawExchangeApiResponse(
      account,
      path,
      response.data,
      "OKX",
      response.status,
      baseUrl + requestPath,
    );

    if (response.data.code !== "0") {
      throw new BadRequestException(response.data.msg || "OKX balance error");
    }
    return response.data;
  }

  private async checkHtxBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const wallets: WalletBalance[] = [];
    const [spot, fiat] = await Promise.all([
      this.htxSpotBalance(account).catch((error) => ({ __error: error })),
      this.htxFiatBalance(account).catch((error) => ({
        __error: error,
      })),
    ]);

    if (!("__error" in spot)) {
      wallets.push(spot);
    } else {
      wallets.push(this.walletError("SPOT", spot.__error));
      this.logExchangeApiError(account, spot.__error, "HTX_SPOT");
    }

    if (!("__error" in fiat)) {
      wallets.push(fiat);
    } else {
      wallets.push(this.walletError("FIAT", fiat.__error));
      this.logExchangeApiError(account, fiat.__error, "HTX_FIAT");
    }

    return this.coinReport(account, wallets);
  }

  private async checkBitgetBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const spot = await this.bitgetGet(account, "/api/v2/spot/account/assets", {
      assetType: "hold_only",
    }).catch((error) => ({ __error: error }));
    const wallets: WalletBalance[] = [];
    const errors: unknown[] = [];

    if (!("__error" in spot)) {
      wallets.push(
        this.walletFromCoins("SPOT", this.extractBitgetCoins(spot.data || [])),
      );
    } else {
      errors.push(spot.__error);
      wallets.push(this.walletError("SPOT", spot.__error));
      this.logExchangeApiError(account, spot.__error, "BITGET_SPOT");
    }

    if (!wallets.length && errors.length) {
      throw errors[0];
    }

    return this.coinReport(account, wallets);
  }

  private async checkPoloniexBalance(
    account: ExchangeApiAccount,
  ): Promise<AccountBalanceReport> {
    const spot = await this.poloniexGet(account, "/accounts/balances", {
      accountType: "SPOT",
    }).catch((error) => ({ __error: error }));
    const wallets: WalletBalance[] = [];
    const errors: unknown[] = [];

    if (!("__error" in spot)) {
      const rows = Array.isArray(spot) ? spot : [];
      const accountBalances = rows.flatMap((row: any) =>
        String(row?.accountType || "").toUpperCase() === "SPOT"
          ? this.extractPoloniexCoins(row?.balances || [])
          : [],
      );
      wallets.push(this.walletFromCoins("SPOT", accountBalances));
    } else {
      errors.push(spot.__error);
      wallets.push(this.walletError("SPOT", spot.__error));
      this.logExchangeApiError(account, spot.__error, "POLONIEX_SPOT");
    }

    if (!wallets.length && errors.length) {
      throw errors[0];
    }

    return this.coinReport(account, wallets);
  }

  private async htxSpotBalance(account: ExchangeApiAccount) {
    return this.htxAccountBalanceByType(account, "spot", "SPOT");
  }

  private async htxFiatBalance(account: ExchangeApiAccount) {
    const valuation = await this.htxSignedGet(
      account,
      "/v2/account/asset-valuation",
      { accountType: "otc", valuationCurrency: "USD" },
    );
    const total = this.toNumber(valuation.data?.balance);

    return {
      wallet: "FIAT",
      totalUsd: total,
      rawTotal: String(valuation.data?.balance || total),
    };
  }

  private async htxAccountBalanceByType(
    account: ExchangeApiAccount,
    accountType: string,
    walletLabel: string,
  ) {
    const accounts = await this.htxSignedGet(
      account,
      "/v1/account/accounts",
      {},
    );
    const rows = Array.isArray(accounts.data) ? accounts.data : [];
    const targetAccount = rows.find(
      (item: any) =>
        item.state === "working" &&
        String(item.type || "").toLowerCase() === accountType,
    );

    if (!targetAccount?.id) {
      return { wallet: walletLabel, totalUsd: 0, rawTotal: "0" };
    }

    const balance = await this.htxSignedGet(
      account,
      "/v1/account/accounts/" + targetAccount.id + "/balance",
      {},
    );

    return this.walletFromCoins(
      walletLabel,
      this.positiveCoins(this.extractCoins(balance.data?.list || [])),
    );
  }

  private async signedQuery(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string>,
    apiKeyHeader: string,
    signatureParam: string,
    baseUrl = this.getBaseUrl(account),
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
    const url = baseUrl + path + "?" + query.toString();
    const response = await axios.get<Record<string, any>>(
      url,
      {
        timeout: 15000,
        headers: {
          [apiKeyHeader]: this.getApiKey(account),
          "Content-Type": "application/json",
        },
      },
    );
    this.logRawExchangeApiResponse(
      account,
      path,
      response.data,
      account.exchangeId,
      response.status,
      url,
    );

    if (response.data.code && ![0, "0"].includes(response.data.code)) {
      throw new BadRequestException(
        response.data.msg || response.data.message || "Exchange balance error",
      );
    }
    return response.data;
  }

  private async mexcFuturesGet(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string>,
  ) {
    const sortedParams = Object.keys(params)
      .filter((key) => params[key] !== undefined && params[key] !== null)
      .sort()
      .map(
        (key) =>
          encodeURIComponent(key) + "=" + encodeURIComponent(params[key]),
      )
      .join("&");
    const timestamp = Date.now().toString();
    const apiKey = this.getApiKey(account);
    const signPayload = apiKey + timestamp + sortedParams;
    const signature = createHmac("sha256", this.getApiSecret(account))
      .update(signPayload)
      .digest("hex");
    const url =
      this.getBaseUrl(account) +
      path +
      (sortedParams ? "?" + sortedParams : "");
    const response = await axios.get<Record<string, any>>(url, {
      timeout: 15000,
      headers: {
        ApiKey: apiKey,
        "Request-Time": timestamp,
        Signature: signature,
        "Recv-Window": "5000",
        "Content-Type": "application/json",
      },
    });
    this.logRawExchangeApiResponse(
      account,
      path,
      response.data,
      "MEXC_FUTURES",
      response.status,
      url,
    );

    if (response.data.success === false || response.data.code !== 0) {
      throw new BadRequestException(
        response.data.message ||
          response.data.msg ||
          `MEXC futures error ${response.data.code}`,
      );
    }

    return response.data;
  }

  private async htxSignedGet(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string>,
    baseUrl = this.getBaseUrl(account),
  ) {
    const host = new URL(baseUrl).host;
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
      baseUrl + path + "?" + query,
      { timeout: 15000 },
    );
    this.logRawExchangeApiResponse(
      account,
      path,
      response.data,
      "HTX",
      response.status,
      baseUrl + path + "?" + query,
    );

    if (response.data.status && response.data.status !== "ok") {
      throw new BadRequestException(
        response.data["err-msg"] || "HTX balance error",
      );
    }
    if (
      response.data.code &&
      ![200, "200"].includes(response.data.code as number | string)
    ) {
      throw new BadRequestException(
        response.data.message ||
          response.data["err-msg"] ||
          "HTX balance error",
      );
    }
    return response.data;
  }

  private async htxSignedPost(
    account: ExchangeApiAccount,
    path: string,
    body: Record<string, unknown>,
    baseUrl = this.getBaseUrl(account),
  ) {
    const host = new URL(baseUrl).host;
    const authParams: Record<string, string> = {
      AccessKeyId: this.getApiKey(account),
      SignatureMethod: "HmacSHA256",
      SignatureVersion: "2",
      Timestamp: new Date().toISOString().replace(/\.\d{3}Z$/, ""),
    };
    const canonical = Object.keys(authParams)
      .sort()
      .map(
        (key) =>
          encodeURIComponent(key) + "=" + encodeURIComponent(authParams[key]),
      )
      .join("&");
    const payload = ["POST", host, path, canonical].join("\n");
    const signature = createHmac("sha256", this.getApiSecret(account))
      .update(payload)
      .digest("base64");
    const query = canonical + "&Signature=" + encodeURIComponent(signature);
    const response = await axios.post<Record<string, any>>(
      baseUrl + path + "?" + query,
      body,
      {
        timeout: 15000,
        headers: { "Content-Type": "application/json" },
      },
    );
    this.logRawExchangeApiResponse(
      account,
      path,
      response.data,
      "HTX",
      response.status,
      baseUrl + path + "?" + query,
    );

    if (response.data.status && response.data.status !== "ok") {
      throw new BadRequestException(
        response.data["err-msg"] ||
          response.data.err_msg ||
          "HTX balance error",
      );
    }

    return response.data;
  }

  private async bitgetGet(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string>,
    baseUrl = this.getBaseUrl(account),
  ) {
    const query = new URLSearchParams(params).toString();
    const requestPath = query ? `${path}?${query}` : path;
    const timestamp = Date.now().toString();
    const passphrase =
      this.secretCrypto.decrypt(account.apiPassphrase) ||
      account.apiPassphrase ||
      "";

    if (!passphrase) {
      throw new BadRequestException("Bitget API passphrase is required");
    }

    const sign = createHmac("sha256", this.getApiSecret(account))
      .update(timestamp + "GET" + requestPath)
      .digest("base64");
    const response = await axios.get<Record<string, any>>(
      baseUrl + requestPath,
      {
        timeout: 15000,
        headers: {
          "ACCESS-KEY": this.getApiKey(account),
          "ACCESS-SIGN": sign,
          "ACCESS-TIMESTAMP": timestamp,
          "ACCESS-PASSPHRASE": passphrase,
          locale: "en-US",
          "Content-Type": "application/json",
        },
      },
    );
    this.logRawExchangeApiResponse(
      account,
      path,
      response.data,
      "BITGET",
      response.status,
      baseUrl + requestPath,
    );

    if (response.data.code && response.data.code !== "00000") {
      throw new BadRequestException(
        response.data.msg ||
          response.data.message ||
          `Bitget error ${response.data.code}`,
      );
    }

    return response.data;
  }

  private async poloniexGet(
    account: ExchangeApiAccount,
    path: string,
    params: Record<string, string>,
    baseUrl = this.getBaseUrl(account),
  ) {
    const timestamp = Date.now().toString();
    const signedParams = { ...params, signTimestamp: timestamp };
    const query = Object.keys(signedParams)
      .sort()
      .map(
        (key) =>
          encodeURIComponent(key) +
          "=" +
          encodeURIComponent(signedParams[key]),
      )
      .join("&");
    const payload = ["GET", path, query].join("\n");
    const signature = createHmac("sha256", this.getApiSecret(account))
      .update(payload)
      .digest("base64");
    const requestPath = query ? `${path}?${query}` : path;
    const response = await axios.get<Record<string, any> | unknown[]>(
      baseUrl + requestPath,
      {
        timeout: 15000,
        headers: {
          key: this.getApiKey(account),
          signatureMethod: "HmacSHA256",
          signatureVersion: "2",
          signTimestamp: timestamp,
          signature,
          "Content-Type": "application/json",
        },
      },
    );
    this.logRawExchangeApiResponse(
      account,
      path,
      response.data,
      "POLONIEX",
      response.status,
      baseUrl + requestPath,
    );

    if (
      response.data &&
      typeof response.data === "object" &&
      !Array.isArray(response.data) &&
      "code" in response.data
    ) {
      const data = response.data as Record<string, any>;
      throw new BadRequestException(
        data.message || data.msg || `Poloniex error ${data.code}`,
      );
    }

    return response.data;
  }

  private coinReport(
    account: ExchangeApiAccount,
    wallets: WalletBalance[],
  ): AccountBalanceReport {
    const grossTotalUsd = wallets.reduce(
      (sum, wallet) => sum + wallet.totalUsd,
      0,
    );
    const balanceHoldUsd = this.normalizeHold(account.balanceHoldUsd);
    const totalUsd = Math.max(grossTotalUsd - balanceHoldUsd, 0);

    return {
      accountId: account.id,
      title: account.title,
      exchangeId: account.exchangeId,
      wallets,
      balanceHoldUsd,
      grossTotalUsd,
      totalUsd,
    };
  }

  private walletFromCoins(wallet: string, coins: CoinAmount[]): WalletBalance {
    const total = this.stableTotal(coins);
    return { wallet, totalUsd: total, rawTotal: String(total) };
  }

  private bybitWalletBalanceFromAccount(
    wallet: string,
    data: Record<string, any>,
  ): WalletBalance {
    const row = Array.isArray(data.result?.list) ? data.result.list[0] : {};
    const coins = this.extractCoins(row?.coin || []);
    const total =
      this.toNumber(row?.totalWalletBalance || row?.totalEquity) ||
      this.stableTotal(coins);

    return {
      wallet,
      totalUsd: total,
      rawTotal: String(row?.totalWalletBalance || row?.totalEquity || total),
    };
  }

  private bingxOverviewTotal(source: unknown, accountType: string) {
    const rows = Array.isArray(source) ? source : [];
    const target = rows.find(
      (item: any) =>
        String(item.accountType || item.type || "")
          .toLowerCase()
          .trim() === accountType.toLowerCase(),
    );

    return this.toNumber(
      target?.usdtBalance ||
        target?.balance ||
        target?.totalBalance ||
        target?.total,
    );
  }

  private async getBybitSpotFallback(
    account: ExchangeApiAccount,
  ): Promise<WalletBalance> {
    try {
      const spotWallet = await this.bybitGet(
        account,
        "/v5/account/wallet-balance",
        { accountType: "SPOT" },
      );
      return this.bybitWalletBalanceFromAccount("SPOT", spotWallet);
    } catch (spotWalletError) {
      this.logExchangeApiError(account, spotWalletError, "BYBIT_SPOT_WALLET");
    }

    const unifiedCoins = await this.bybitGet(
      account,
      "/v5/asset/transfer/query-account-coins-balance",
      { accountType: "UNIFIED", coin: "USDT,USDC" },
    );

    return this.walletFromCoins(
      "SPOT",
      this.extractCoins(unifiedCoins.result?.balance || []),
    );
  }

  private walletError(wallet: string, error: unknown): WalletBalance {
    return {
      wallet,
      totalUsd: 0,
      rawTotal: "0",
      error: this.getErrorMessage(error),
    };
  }

  private stableTotal(coins: CoinAmount[]) {
    return coins
      .filter((coin) =>
        ["USDT", "USDC", "USD"].includes(coin.coin.toUpperCase()),
      )
      .reduce((sum, coin) => sum + coin.amount, 0);
  }

  private positiveCoins(coins: CoinAmount[]) {
    return coins.filter((coin) => coin.amount > 0);
  }

  private extractBitgetCoins(source: unknown): CoinAmount[] {
    if (!Array.isArray(source)) {
      return [];
    }

    return source
      .map((item: any) => ({
        coin: String(item.coin || item.currency || "USDT").toUpperCase(),
        amount:
          this.toNumber(item.available) +
          this.toNumber(item.frozen) +
          this.toNumber(item.locked),
      }))
      .filter((item) => item.coin);
  }

  private extractPoloniexCoins(source: unknown): CoinAmount[] {
    if (!Array.isArray(source)) {
      return [];
    }

    return source
      .map((item: any) => ({
        coin: String(item.currency || item.coin || "USDT").toUpperCase(),
        amount: this.toNumber(item.available) + this.toNumber(item.hold),
      }))
      .filter((item) => item.coin);
  }

  private extractCoins(source: unknown): CoinAmount[] {
    if (!Array.isArray(source)) {
      if (source && typeof source === "object") {
        const nested =
          (source as { balances?: unknown }).balances ||
          (source as { balance?: unknown }).balance ||
          (source as { list?: unknown }).list;
        if (Array.isArray(nested)) return this.extractCoins(nested);
        return this.extractCoins([source]);
      }
      return [];
    }
    return source
      .map((item: any) => ({
        coin: String(
          item.coin || item.asset || item.ccy || item.currency || "USDT",
        ),
        amount:
          this.toNumber(item.walletBalance) ||
          this.toNumber(item.eqUsd) ||
          this.toNumber(item.eq) ||
          this.toNumber(item.equity) ||
          this.toNumber(item.total) ||
          this.toNumber(item.usdtBalance) ||
          this.toNumber(item.totalBalance) ||
          this.toNumber(item.availableBalance) ||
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
    this.logRawExchangeApiResponse(
      account,
      path,
      response.data,
      "BYBIT",
      response.status,
      `${this.getBaseUrl(account)}${path}?${query}`,
    );

    if (response.data.retCode !== 0) {
      throw new BadRequestException(
        response.data.retMsg || `Bybit retCode ${response.data.retCode}`,
      );
    }

    return response.data;
  }

  private async bybitPost(
    account: ExchangeApiAccount,
    path: string,
    body: Record<string, unknown>,
    baseUrl = this.getBaseUrl(account),
  ) {
    const requestBody = JSON.stringify(body);
    const timestamp = Date.now().toString();
    const recvWindow = "5000";
    const payload =
      timestamp + this.getApiKey(account) + recvWindow + requestBody;
    const sign = createHmac("sha256", this.getApiSecret(account))
      .update(payload)
      .digest("hex");
    const url = `${baseUrl}${path}`;
    const response = await axios.post<Record<string, any>>(url, body, {
      timeout: 15000,
      headers: {
        "X-BAPI-API-KEY": this.getApiKey(account),
        "X-BAPI-TIMESTAMP": timestamp,
        "X-BAPI-RECV-WINDOW": recvWindow,
        "X-BAPI-SIGN": sign,
        "Content-Type": "application/json",
      },
    });
    this.logRawExchangeApiResponse(
      account,
      path,
      response.data,
      "BYBIT",
      response.status,
      url,
    );

    if (response.data.retCode !== 0) {
      throw new BadRequestException(
        response.data.retMsg || `Bybit retCode ${response.data.retCode}`,
      );
    }

    return response.data;
  }

  private extractP2pRows(source: unknown): Record<string, any>[] {
    if (Array.isArray(source)) {
      return source.filter(this.isRecord);
    }

    if (!this.isRecord(source)) {
      return [];
    }

    for (const key of [
      "openApiC2COrderInfoVOList",
      "items",
      "list",
      "rows",
      "orders",
      "data",
    ]) {
      const value = source[key];

      if (Array.isArray(value)) {
        return value.filter(this.isRecord);
      }
    }

    return [];
  }

  private normalizeP2pOrder(row: Record<string, any>): P2pOpenOrder {
    return {
      orderId:
        this.firstNonEmptyString(row, [
          "orderId",
          "orderNumber",
          "id",
          "orderNo",
          "tradeNo",
          "orderNoStr",
          "targetId",
          "itemId",
        ]) || "unknown",
      status: this.firstNonEmptyString(row, [
        "status",
        "orderStatus",
        "statusCode",
        "state",
        "orderState",
        "orderStatusCode",
      ]),
      cryptoAmount: this.firstNonEmptyString(row, [
        "tokenQuantity",
        "quantity",
        "cryptoAmount",
        "coinAmount",
        "coinQuantity",
        "tradeAmount",
        "amount",
      ]),
      cryptoCurrency: this.firstNonEmptyString(row, [
        "tokenId",
        "token",
        "coin",
        "coinName",
        "coinCode",
        "cryptoCurrency",
        "asset",
      ]),
      fiatAmount: this.firstNonEmptyString(row, [
        "currencyAmount",
        "fiatAmount",
        "totalPrice",
        "totalAmount",
        "money",
        "tradeMoney",
        "orderMoney",
        "amount",
      ]),
      fiatCurrency: this.firstNonEmptyString(row, [
        "currencyId",
        "fiat",
        "fiatCurrency",
        "currency",
        "currencyName",
        "legalCurrency",
      ]),
      counterpartyName: this.firstNonEmptyString(row, [
        "counterpartNickName",
        "counterPartNickName",
        "counterpartNickname",
        "counterPartNickname",
        "targetNickName",
        "targetNickname",
        "nickName",
        "nickname",
        "counterpartyName",
        "buyerName",
        "sellerName",
        "userName",
        "merchantName",
      ]),
      counterpartyId: this.firstNonEmptyString(row, [
        "targetUserId",
        "targetUid",
        "targetId",
        "uid",
        "counterpartyId",
        "buyerId",
        "sellerId",
        "userId",
        "merchantId",
      ]),
      createdAt: this.firstNonEmptyString(row, [
        "createTime",
        "createDate",
        "createdAt",
        "createAt",
        "created_at",
        "time",
        "createdTime",
        "orderCreateTime",
        "orderCreatedAt",
      ]),
      raw: row,
    };
  }

  private isOpenP2pOrder(order: P2pOpenOrder) {
    if (!order.status) {
      return true;
    }

    const status = order.status.toLowerCase().replace(/[\s_-]+/g, "");
    const openStatuses = new Set([
      "0",
      "open",
      "opened",
      "created",
      "pending",
      "pendingpayment",
      "trading",
      "buyerpay",
      "buyerpaid",
      "buyerpayed",
      "distributing",
      "pendingrelease",
      "4",
      "appeal",
      "appealed",
      "appealing",
      "appealprocessing",
      "pendingappeal",
      "inappeal",
      "unpaid",
      "waitpay",
      "waitingpay",
      "waitingpayment",
      "notpaid",
    ]);

    return openStatuses.has(status);
  }

  private firstNonEmptyString(source: Record<string, any>, keys: string[]) {
    for (const key of keys) {
      const value = source[key];

      if (value !== undefined && value !== null && String(value).trim()) {
        return String(value).trim();
      }
    }

    return undefined;
  }

  private isRecord(value: unknown): value is Record<string, any> {
    return Boolean(value) && typeof value === "object" && !Array.isArray(value);
  }

  formatReports(reports: AccountBalanceReport[]) {
    const lines = ["<b>Балансы бирж</b>"];
    let total = 0;
    for (const [index, report] of reports.entries()) {
      if (index > 0) {
        lines.push("");
      }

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
      if (report.balanceHoldUsd > 0) {
        lines.push(`  Холд: − ${this.formatMoney(report.balanceHoldUsd)}`);
      }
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
      ...(dto.p2pOpenOrdersPath !== undefined
        ? { p2pOpenOrdersPath: this.cleanOptionalString(dto.p2pOpenOrdersPath) }
        : {}),
      ...(dto.balanceBotEnabled !== undefined
        ? { balanceBotEnabled: dto.balanceBotEnabled }
        : {}),
      ...(dto.p2pBotEnabled !== undefined
        ? { p2pBotEnabled: dto.p2pBotEnabled }
        : {}),
      ...(dto.apiKey ? { apiKey: dto.apiKey.trim() } : {}),
      ...(dto.balanceHoldUsd !== undefined
        ? { balanceHoldUsd: this.normalizeHold(dto.balanceHoldUsd) }
        : {}),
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

  private normalizeHold(value: unknown) {
    return Math.max(this.toNumber(value), 0);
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

  private resolveP2pOpenOrdersEndpoint(
    account: ExchangeApiAccount,
    defaultPath: string,
  ) {
    const configuredPath = this.cleanOptionalString(account.p2pOpenOrdersPath);

    if (!configuredPath) {
      return {
        baseUrl: this.getBaseUrl(account),
        method: "GET" as const,
        path: defaultPath,
        params: {} as Record<string, string>,
      };
    }

    const { method, endpoint } = this.extractHttpMethod(configuredPath);

    if (/^https?:\/\//i.test(endpoint)) {
      const url = new URL(endpoint);
      const params = Object.fromEntries(url.searchParams.entries());

      return {
        baseUrl: url.origin,
        method,
        path: url.pathname,
        params,
      };
    }

    const [path, query = ""] = endpoint.startsWith("/")
      ? endpoint.split("?", 2)
      : `/${endpoint}`.split("?", 2);
    const params = Object.fromEntries(new URLSearchParams(query).entries());

    return {
      baseUrl: this.getBaseUrl(account),
      method,
      path,
      params,
    };
  }

  private extractHttpMethod(value: string) {
    const match = value.match(/^(GET|POST)\s+(.+)$/i);

    if (!match) {
      return { method: "GET" as const, endpoint: value };
    }

    return {
      method: match[1].toUpperCase() as "GET" | "POST",
      endpoint: match[2].trim(),
    };
  }

  private cleanOptionalString(value: unknown) {
    const text = String(value || "").trim();
    return text || null;
  }

  private booleanFilter(query: Record<string, unknown> | undefined, key: string) {
    const value = query?.[key];

    if (value === undefined || value === null || value === "") {
      return {};
    }

    if (value === true || value === "true" || value === "1") {
      return { [key]: true };
    }

    if (value === false || value === "false" || value === "0") {
      return { [key]: false };
    }

    return {};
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
      if (error.response?.data) {
        const rawPayload = {
          title: account.title,
          exchangeId: account.exchangeId,
          provider: account.exchangeId,
          path: wallet || error.config?.url,
          status: error.response.status,
          url: this.sanitizeRequestUrl(error.config?.url),
          data: error.response.data,
        };
        console.info(
          `[exchange-api:raw-error] ${account.title} / ${account.exchangeId} / ${wallet || error.config?.url || ""}`,
        );
        console.dir(error.response.data, { depth: null });
        ExchangeApiRawLogger.write(rawPayload);
      }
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

  private logRawExchangeApiResponse(
    account: ExchangeApiAccount,
    path: string,
    data: unknown,
    provider: string = account.exchangeId,
    status?: number,
    url?: string,
  ) {
    const payload = {
      title: account.title,
      exchangeId: account.exchangeId,
      provider,
      path,
      status,
      url: this.sanitizeRequestUrl(url),
      data,
    };

    ExchangeApiRawLogger.write(payload);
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
