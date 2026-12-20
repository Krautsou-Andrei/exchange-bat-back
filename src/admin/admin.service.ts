import {
  BadRequestException,
  Injectable,
  NotFoundException,
  Optional,
} from "@nestjs/common";
import { randomUUID } from "crypto";
import {
  Admin,
  ADMIN_ROLES,
  Prisma,
  STATUS_EXCHANGE,
  TYPE_EXCHANGE,
  User,
} from "@prisma/client";
import * as argon2 from "argon2";

import { PrismaService } from "src/prisma/prisma.service";
import { ReferralService } from "src/referral/referral.service";
import { RatesService } from "src/rates/rates.service";

import { ResponseUsers } from "src/user/dto/response.dto";
import { UpdateExchangeDto } from "./dto/update-exchange.dto";
import { UpdateUserDto } from "./dto/update-user-dto";
import { UpsertQrExchangeWalletDto } from "./dto/upsert-qr-exchange-wallet.dto";
import { exchangeFilters } from "./lib/exchange-filter";
import { getParamsEditExchange } from "./lib/get-params-edit-exchange";
import { getParamsEditPayment } from "./lib/get-params-edit-payment";
import { getParamsEditPayout } from "./lib/get-params-edit-payout";
import { getParamsEditUser } from "./lib/get-params-edit-user";
import { getUsersWithBalances } from "./lib/get-users-with-balances";

import { userFilters, withdrawalsFilters } from "./lib/filtres";
import { CreateAdminDto, UpdateAdminDto } from "./dto/upsert-admin.dto";
import { CreateExchangeDto } from "src/exchange/dto/exchange.dto";
import { ExchangeService } from "src/exchange/exchange.service";
import { SupportChatService } from "src/support-chat/support-chat.service";
import { generateReferralCode } from "src/shared/lib/generate-referral-code";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import {
  DEFAULT_ABOUT_LABEL,
  DEFAULT_ABOUT_URL,
  DEFAULT_SUPPORT_CONTACT_USERNAME,
  DEFAULT_TELEGRAM_CHANNEL_URL,
} from "src/shared/constants/project-config";
import { DEFAULT_TELEGRAM_MESSAGE_TEMPLATES } from "src/shared/constants/telegram-messages";
import { NotificationService } from "src/notification/notification.service";
import { SecretCryptoService } from "src/shared/services/secret-crypto.service";
import { CURRENCIES } from "src/shared/constants/currencies";
import { getStatusLabel } from "src/shared/constants/status-labels";
import * as XLSX from "xlsx";
import { normalizeRubUsdtRateSource } from "src/rates/lib/rub-source"; // ЦБ, Rapira, ABCEX

type ReferralDefaultTarget = "refLevel1" | "refLevel2" | "refTransaction";

const USER_SORT_FIELDS = new Set<keyof Prisma.UserOrderByWithRelationInput>([
  "id",
  "telegramId",
  "telegramLanguage",
  "username",
  "email",
  "firstName",
  "lastName",
  "phone",
  "role",
  "status",
  "verify",
  "startVerify",
  "diditStatus",
  "balance",
  "referralCode",
  "inviterCode",
  "refLevel1",
  "refLevel2",
  "refTransaction",
  "createdAt",
  "updatedAt",
]);

type UserSortField =
  | keyof Prisma.UserOrderByWithRelationInput
  | "balanceUSDT"
  | "balanceRUB";

type UserExportDownload = {
  expiresAt: number;
  filters?: Parameters<typeof userFilters>[0];
};

const USER_EXPORT_LINK_TTL_MS = 5 * 60 * 1000;

const REFERRAL_DEFAULT_TARGETS: Record<
  ReferralDefaultTarget,
  {
    configField:
      | "defaultReferralExchangeLevel1Percent"
      | "defaultReferralExchangeLevel2Percent"
      | "defaultReferralTransferPercent";
    fallback: number;
  }
> = {
  refLevel1: {
    configField: "defaultReferralExchangeLevel1Percent",
    fallback: 0.4,
  },
  refLevel2: {
    configField: "defaultReferralExchangeLevel2Percent",
    fallback: 0.1,
  },
  refTransaction: {
    configField: "defaultReferralTransferPercent",
    fallback: 20,
  },
};

type QuickReplyAction =
  | "HELLO"
  | "WAIT_RECEIPT"
  | "THANKS"
  | "QR"
  | "KYC"
  | "CANCEL"
  | "COMPLETE_SILENTLY"
  | "FAREWELL_1"
  | "FAREWELL_2"
  | "FAREWELL_3";

@Injectable()
export class AdminService {
  private readonly userExportDownloads = new Map<string, UserExportDownload>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly exchangeService: ExchangeService,
    private readonly referralService: ReferralService,
    private readonly ratesService: RatesService,
    @Optional()
    private readonly supportChatService?: SupportChatService,
    @Optional()
    private readonly telegramMessageService?: TelegramMessageService,
    @Optional()
    private readonly telegramButtonService?: TelegramButtonService,
    @Optional()
    private readonly notificationService?: NotificationService,
    @Optional()
    private readonly secretCrypto?: SecretCryptoService,
  ) {}

  async getAllAdmins() {
    const admins = await this.prisma.admin.findMany({
      where: {
        OR: [
          { role: ADMIN_ROLES.ADMIN },
          { role: ADMIN_ROLES.OPERATOR },
          { role: ADMIN_ROLES.SUPER_ADMIN },
        ],
      },
      orderBy: { createdAt: "desc" },
    });

    return {
      data: admins.map(this.withoutPassword),
      total: admins.length,
    };
  }

  async listQrExchangeWallets(query: Record<string, unknown>) {
    const page = Math.max(Number(query.page) || 1, 1);
    const limit = Math.min(Math.max(Number(query.limit) || 25, 1), 100);
    const search = typeof query.search === "string" ? query.search.trim() : "";
    const where = search
      ? {
          OR: [
            { exchange: { contains: search, mode: "insensitive" as const } },
            { wallet: { contains: search, mode: "insensitive" as const } },
          ],
        }
      : undefined;
    const [data, total] = await Promise.all([
      this.prisma.qrExchangeWallet.findMany({
        where,
        skip: (page - 1) * limit,
        take: limit,
        orderBy: [{ order: "asc" }, { createdAt: "desc" }],
      }),
      this.prisma.qrExchangeWallet.count({ where }),
    ]);

    return { data, total, page, limit };
  }

  getQrExchangeWallet(id: string) {
    return this.prisma.qrExchangeWallet.findUniqueOrThrow({ where: { id } });
  }

  createQrExchangeWallet(dto: UpsertQrExchangeWalletDto) {
    return this.prisma.qrExchangeWallet.create({
      data: {
        exchange: dto.exchange.trim(),
        wallet: dto.wallet.trim(),
        order: dto.order ?? 0,
        isActive: dto.isActive ?? true,
      },
    });
  }

  updateQrExchangeWallet(id: string, dto: UpsertQrExchangeWalletDto) {
    return this.prisma.qrExchangeWallet.update({
      where: { id },
      data: {
        exchange: dto.exchange.trim(),
        wallet: dto.wallet.trim(),
        ...(dto.order === undefined ? {} : { order: dto.order }),
        ...(dto.isActive === undefined ? {} : { isActive: dto.isActive }),
      },
    });
  }

  removeQrExchangeWallet(id: string) {
    return this.prisma.qrExchangeWallet.delete({ where: { id } });
  }

  async getAdminById(adminId: string) {
    const admin = await this.prisma.admin.findFirst({
      where: {
        OR: [
          { role: ADMIN_ROLES.ADMIN },
          { role: ADMIN_ROLES.OPERATOR },
          { role: ADMIN_ROLES.SUPER_ADMIN },
        ],
        id: adminId,
      },
    });

    if (!admin) {
      throw new NotFoundException("Admin not found");
    }

    return this.withoutPassword(admin);
  }

  async createAdmin(dto: CreateAdminDto) {
    if (dto.password !== dto.repeatedPassword) {
      throw new BadRequestException("Passwords do not match");
    }

    const password = await argon2.hash(dto.password);
    const role = dto.role || ADMIN_ROLES.ADMIN;
    this.assertSuperAdminAccessCanBeAssigned(role, dto.hasSuperAdminAccess);
    const admin = await this.prisma.admin.create({
      data: {
        username: dto.username,
        password,
        telegramId: dto.telegramId,
        phone: dto.phone || undefined,
        role,
        hasSuperAdminAccess: dto.hasSuperAdminAccess === true,
      },
    });

    return this.withoutPassword(admin);
  }

  async editAdmin(adminId: string, dto: UpdateAdminDto) {
    const admin = await this.prisma.admin.findUnique({
      where: { id: adminId },
    });

    if (!admin) {
      throw new NotFoundException("Admin not found");
    }

    const role = dto.role || admin.role;
    const hasSuperAdminAccess =
      dto.hasSuperAdminAccess ?? admin.hasSuperAdminAccess;
    this.assertSuperAdminAccessCanBeAssigned(role, hasSuperAdminAccess);

    const updatedAdmin = await this.prisma.admin.update({
      where: { id: adminId },
      data: {
        ...(dto.username ? { username: dto.username } : {}),
        ...(dto.password ? { password: await argon2.hash(dto.password) } : {}),
        ...(dto.telegramId !== undefined
          ? { telegramId: dto.telegramId || null }
          : {}),
        ...(dto.phone !== undefined ? { phone: dto.phone || null } : {}),
        ...(dto.role ? { role: dto.role } : {}),
        ...(dto.hasSuperAdminAccess !== undefined
          ? { hasSuperAdminAccess }
          : {}),
      },
    });

    return this.withoutPassword(updatedAdmin);
  }

  async deleteAdmin(adminId: string) {
    const admin = await this.prisma.admin.findUnique({
      where: { id: adminId },
    });

    if (!admin) {
      throw new NotFoundException("Admin not found");
    }

    if (admin.role === ADMIN_ROLES.SUPER_ADMIN) {
      throw new BadRequestException("Супер-админа нельзя удалить");
    }

    await this.prisma.admin.delete({ where: { id: adminId } });

    return { id: adminId };
  }

  async getAllUsers(
    page: number,
    limit: number,
    filters?: {
      id?: string;
      search?: string;
      telegramId?: string;
      username?: string;
      firstName?: string;
      lastName?: string;
      email?: string;
      phone?: string;
      accountId?: string;
      address?: string;
      wallet?: string;
      altunWallet?: string;
      referralCode?: string;
      inviterCode?: string;
      diditStatus?: string;
      role?: string;
      status?: string;
      verify?: string;
      startVerify?: string;
      verifyAddress?: string;
      verifyPassport?: string;
    },
    sort?: { field?: string; order?: string },
  ): Promise<ResponseUsers> {
    const safePage = Math.max(page || 1, 1);
    const safeLimit = Math.max(limit || 10, 1);
    const skip = (safePage - 1) * safeLimit;

    const where = userFilters(filters);
    const sortField = this.getUserSortField(sort?.field);
    const sortOrder = sort?.order?.toUpperCase() === "DESC" ? "desc" : "asc";
    const computedBalanceSort =
      sortField === "balanceUSDT" || sortField === "balanceRUB";

    const [users, total, paymentSums, payoutSums] = await Promise.all([
      this.prisma.user.findMany({
        where,
        ...(computedBalanceSort ? {} : { skip, take: safeLimit }),
        include: { payments: true, payouts: true },
        orderBy: computedBalanceSort
          ? { id: "asc" }
          : [
              { [sortField]: sortOrder } as Prisma.UserOrderByWithRelationInput,
              { id: "asc" },
            ],
      }),

      this.prisma.user.count({ where }),

      this.prisma.payment.groupBy({
        by: ["userId", "toCurrency"],
        where: {
          statusPayment: STATUS_EXCHANGE.OK,
        },
        _sum: {
          toAmount: true,
        },
      }),

      this.prisma.payout.groupBy({
        by: ["userId", "toCurrency"],
        where: {
          statusPayout: STATUS_EXCHANGE.OK,
          exchangeId: { not: "" },
        },
        _sum: {
          toAmount: true,
        },
      }),
    ]);

    const usersWithTotals = getUsersWithBalances(
      users,
      paymentSums,
      payoutSums,
    );
    const sortedUsers = computedBalanceSort
      ? this.sortUsersByComputedBalance(
          usersWithTotals,
          sortField,
          sortOrder,
        ).slice(skip, skip + safeLimit)
      : usersWithTotals;

    return {
      data: sortedUsers,
      total,
      page: safePage,
      limit: safeLimit,
    };
  }

  private getUserSortField(field?: string): UserSortField {
    if (field === "balanceUSDT" || field === "balanceRUB") return field;
    return USER_SORT_FIELDS.has(
      field as keyof Prisma.UserOrderByWithRelationInput,
    )
      ? (field as keyof Prisma.UserOrderByWithRelationInput)
      : "createdAt";
  }

  private sortUsersByComputedBalance<
    T extends { id: string; balanceUSDT: number; balanceRUB: number },
  >(users: T[], field: "balanceUSDT" | "balanceRUB", order: "asc" | "desc") {
    const direction = order === "asc" ? 1 : -1;
    return [...users].sort((first, second) => {
      const difference = (first[field] - second[field]) * direction;
      return difference || first.id.localeCompare(second.id);
    });
  }

  async exportUsers(filters?: Parameters<typeof userFilters>[0]) {
    const users = await this.prisma.user.findMany({
      where: userFilters(filters),
      orderBy: { createdAt: "desc" },
    });
    const rows = users.map((user) => ({
      id: user.id,
      telegramId: user.telegramId,
      telegramLanguage: user.telegramLanguage,
      username: user.username,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      role: user.role,
      phone: user.phone,
      photo: user.photo,
      address: user.address,
      passport: user.passport,
      addressPhoto: user.addressPhoto,
      selfiePhoto: user.selfiePhoto,
      passportPhoto: user.passportPhoto,
      verifyPhones: user.verifyPhones.join("\n"),
      diditSessionId: user.diditSessionId,
      diditSessionUrl: user.diditSessionUrl,
      diditStatus: user.diditStatus,
      diditPayload: user.diditPayload
        ? JSON.stringify(user.diditPayload)
        : null,
      diditVerifiedAt: user.diditVerifiedAt?.toISOString() ?? null,
      diditExportedAt: user.diditExportedAt?.toISOString() ?? null,
      diditExportError: user.diditExportError,
      diditExportChatId: user.diditExportChatId,
      altunWallet: user.altunWallet,
      wallet: user.wallet,
      error: user.error,
      isExamplePassport: user.isExamplePassport,
      isExampleRegister: user.isExampleRegister,
      isExampleSelfy: user.isExampleSelfy,
      referralCode: user.referralCode,
      inviterCode: user.inviterCode,
      balance: user.balance,
      refLevel1: user.refLevel1,
      refLevel2: user.refLevel2,
      refTransaction: user.refTransaction,
      startVerify: user.startVerify,
      status: user.status,
      verify: user.verify,
      verifyAddress: user.verifyAddress,
      verifyPassport: user.verifyPassport,
      createdAt: user.createdAt.toISOString(),
      updatedAt: user.updatedAt.toISOString(),
    }));
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet(rows);

    XLSX.utils.book_append_sheet(workbook, sheet, "Users");

    return XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;
  }

  createUserExportDownload(filters?: Parameters<typeof userFilters>[0]) {
    const now = Date.now();

    for (const [token, download] of this.userExportDownloads) {
      if (download.expiresAt <= now) {
        this.userExportDownloads.delete(token);
      }
    }

    const token = randomUUID();

    this.userExportDownloads.set(token, {
      expiresAt: now + USER_EXPORT_LINK_TTL_MS,
      filters,
    });

    return token;
  }

  async consumeUserExportDownload(token: string) {
    const download = this.userExportDownloads.get(token);

    if (!download || download.expiresAt <= Date.now()) {
      this.userExportDownloads.delete(token);
      throw new NotFoundException("Ссылка на выгрузку истекла");
    }

    this.userExportDownloads.delete(token);

    return this.exportUsers(download.filters);
  }

  async createUser(dto: UpdateUserDto): Promise<User> {
    const referralDefaults = await this.getReferralDefaultRates();

    return this.prisma.user.create({
      data: {
        telegramId: dto.telegramId || undefined,
        telegramLanguage: dto.telegramLanguage || "ru",
        username: dto.username || undefined,
        email: dto.email || undefined,
        firstName: dto.firstName || undefined,
        lastName: dto.lastName || undefined,
        role: dto.role,
        phone: dto.phone || undefined,
        accountId: dto.accountId || undefined,
        address: dto.address || undefined,
        wallet: dto.wallet || undefined,
        altunWallet: dto.altunWallet || undefined,
        referralCode: dto.referralCode || generateReferralCode(),
        inviterCode: dto.inviterCode || undefined,
        balance: dto.balance,
        refLevel1: dto.refLevel1 ?? referralDefaults.refLevel1,
        refLevel2: dto.refLevel2 ?? referralDefaults.refLevel2,
        refTransaction: dto.refTransaction ?? referralDefaults.refTransaction,
      },
    });
  }

  async getUserById(userId: string): Promise<User & Record<string, unknown>> {
    const [users, paymentSums, payoutSums, referralPayments, referralCount] =
      await Promise.all([
        this.prisma.user.findMany({
          where: { id: userId },
          include: { payments: true, payouts: true },
        }),
        this.prisma.payment.groupBy({
          by: ["userId", "toCurrency"],
          where: {
            statusPayment: STATUS_EXCHANGE.OK,
          },
          _sum: {
            toAmount: true,
          },
        }),
        this.prisma.payout.groupBy({
          by: ["userId", "toCurrency"],
          where: {
            exchangeId: { not: "" },
            statusPayout: STATUS_EXCHANGE.OK,
          },
          _sum: {
            toAmount: true,
          },
        }),
        this.prisma.referral_Payment.findMany({
          where: { userId },
          orderBy: { createdAt: "desc" },
          include: {
            exchange: {
              select: {
                id: true,
                userId: true,
                fromCurrency: true,
                fromAmount: true,
                toCurrency: true,
                toAmount: true,
                statusExchange: true,
              },
            },
            transaction: {
              select: {
                id: true,
                userId: true,
                amount: true,
                commission: true,
                currency_from: true,
                currency_to: true,
                status: true,
              },
            },
          },
        }),
        this.prisma.user.count({
          where: {
            inviterCode:
              (
                await this.prisma.user.findUnique({
                  where: { id: userId },
                  select: { referralCode: true },
                })
              )?.referralCode ?? "__missing_referral_code__",
          },
        }),
      ]);

    const usersWithTotals = getUsersWithBalances(
      users,
      paymentSums,
      payoutSums,
    );

    if (!usersWithTotals[0]) {
      throw new NotFoundException("User not found");
    }

    return {
      ...usersWithTotals[0],
      referralPayments,
      referralCount,
      referralTotalAmount: referralPayments.reduce(
        (sum, payment) => sum + payment.amount,
        0,
      ),
    };
  }

  async exportUserReferrals(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, referralCode: true },
    });
    if (!user) throw new NotFoundException("User not found");

    const referrals = user.referralCode
      ? await this.prisma.user.findMany({
          where: { inviterCode: user.referralCode },
          orderBy: { createdAt: "asc" },
          select: {
            id: true,
            telegramId: true,
            username: true,
            firstName: true,
            lastName: true,
            phone: true,
            referralCode: true,
            inviterCode: true,
            createdAt: true,
          },
        })
      : [];
    const referralIds = referrals.map((referral) => referral.id);
    const exchanges = referralIds.length
      ? await this.prisma.exchange.findMany({
          where: { userId: { in: referralIds } },
          include: {
            user: {
              select: { id: true, telegramId: true, username: true },
            },
            payment: {
              select: {
                statusPayment: true,
                paymentMethod: true,
                payerName: true,
                responseAmount: true,
                responseCurrency: true,
              },
            },
            payouts: { select: { statusPayout: true } },
          },
          orderBy: { createdAt: "asc" },
        })
      : [];

    const referralPayments = await this.prisma.referral_Payment.findMany({
      where: { userId },
      include: {
        exchange: { select: { id: true, userId: true } },
        transaction: { select: { id: true, userId: true } },
      },
    });
    const earnedByExchange = new Map(
      referralPayments
        .filter((payment) => payment.exchangeId)
        .map((payment) => [payment.exchangeId as string, payment]),
    );

    const referralRows = referrals.map((referral) => ({
      id: referral.id,
      telegramId: referral.telegramId,
      username: referral.username,
      firstName: referral.firstName,
      lastName: referral.lastName,
      phone: referral.phone,
      referralCode: referral.referralCode,
      inviterCode: referral.inviterCode,
      registeredAt: referral.createdAt.toISOString(),
      accruedAmount: referralPayments
        .filter(
          (payment) =>
            payment.exchange?.userId === referral.id ||
            payment.transaction?.userId === referral.id,
        )
        .reduce((sum, payment) => sum + payment.amount, 0),
    }));
    const exchangeRows = exchanges.map((exchange) => ({
      id: exchange.id,
      referralId: exchange.userId,
      telegramId: exchange.user.telegramId,
      username: exchange.user.username,
      type: exchange.type,
      fromCurrency: exchange.fromCurrency,
      fromAmount: exchange.fromAmount,
      toCurrency: exchange.toCurrency,
      toAmount: exchange.toAmount,
      rate: exchange.rate,
      statusExchange: getStatusLabel(exchange.statusExchange, "ru"),
      statusPayment: exchange.payment?.statusPayment
        ? getStatusLabel(exchange.payment.statusPayment, "ru")
        : null,
      statusPayout: exchange.payouts
        .map((payout) => getStatusLabel(payout.statusPayout, "ru"))
        .join(", "),
      payerName: exchange.payment?.payerName ?? null,
      responseAmount: exchange.payment?.responseAmount ?? null,
      responseCurrency: exchange.payment?.responseCurrency ?? null,
      referralAccrual: earnedByExchange.get(exchange.id)?.amount ?? 0,
      referralCurrency:
        earnedByExchange.get(exchange.id)?.currency ?? CURRENCIES.USDT,
      referralBaseAmount: earnedByExchange.get(exchange.id)?.baseAmount ?? null,
      referralBaseCurrency:
        earnedByExchange.get(exchange.id)?.baseCurrency ?? null,
      referralConversionRate:
        earnedByExchange.get(exchange.id)?.conversionRate ?? null,
      createdAt: exchange.createdAt.toISOString(),
    }));

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(referralRows),
      "Referrals",
    );
    XLSX.utils.book_append_sheet(
      workbook,
      XLSX.utils.json_to_sheet(exchangeRows),
      "Exchanges",
    );
    return XLSX.write(workbook, { type: "buffer", bookType: "xlsx" }) as Buffer;
  }

  async recalculateReferralPayments() {
    return this.referralService.recalculateExchangeReferralPayments();
  }

  async createExchange(userId: string, dto: CreateExchangeDto, role?: string) {
    if (role === ADMIN_ROLES.OPERATOR) {
      await this.assertOperatorRateLimit(dto);
    }

    return this.exchangeService.create(userId, dto, {
      skipUserVerificationCheck: true,
      qrPaymentProviderScope: "admin",
    });
  }

  private async assertOperatorRateLimit(dto: CreateExchangeDto) {
    const [ratePair] = await this.ratesService.getRates({
      fromCurrency: dto.fromCurrency,
      toCurrency: dto.toCurrency,
      amount: String(dto.fromAmount),
    });
    const range = ratePair?.selectedRange;

    if (!range) {
      throw new BadRequestException(
        "Для суммы обмена не найден установленный системный курс",
      );
    }

    const systemFrom = Number(range.rateFromAmount);
    const systemTo = Number(range.rateToAmount);
    const systemRate = systemTo / systemFrom;
    const clientRate = dto.toAmount / dto.fromAmount;

    if (
      !Number.isFinite(systemRate) ||
      systemRate <= 0 ||
      !Number.isFinite(clientRate) ||
      clientRate <= 0
    ) {
      throw new BadRequestException("Некорректный курс обмена");
    }

    const configuredRateIsInverse = systemFrom > systemTo;
    const displayedSystemRate = configuredRateIsInverse
      ? systemFrom / systemTo
      : systemTo / systemFrom;
    const displayedClientRate = configuredRateIsInverse
      ? dto.fromAmount / dto.toAmount
      : dto.toAmount / dto.fromAmount;
    const deviation =
      Math.abs(displayedClientRate - displayedSystemRate) / displayedSystemRate;
    const displayedMinRate = displayedSystemRate * 0.98;
    const displayedMaxRate = displayedSystemRate * 1.02;

    if (deviation > 0.02 + Number.EPSILON) {
      const rateCurrency = configuredRateIsInverse
        ? dto.fromCurrency
        : dto.toCurrency;
      const unitCurrency = configuredRateIsInverse
        ? dto.toCurrency
        : dto.fromCurrency;

      throw new BadRequestException(
        `Курс указан неверно. Для пары ${dto.fromCurrency} → ${dto.toCurrency} допустимо от ${this.formatRateLimit(displayedMinRate)} до ${this.formatRateLimit(displayedMaxRate)} ${rateCurrency} за 1 ${unitCurrency}. Указано ${this.formatRateLimit(displayedClientRate)} ${rateCurrency} за 1 ${unitCurrency}`,
      );
    }
  }

  private formatRateLimit(value: number) {
    return Number(value.toFixed(6)).toString();
  }

  async getAllExchanges(
    page: number,
    limit: number,
    filters?: {
      id?: string;
      userId?: string;
      telegramId?: string;
      username?: string;
      type?: TYPE_EXCHANGE;
      phone?: string;
      statusExchange?: STATUS_EXCHANGE;
    },
  ) {
    const skip = (page - 1) * limit;

    const where = exchangeFilters(filters);

    const [exchanges, total] = await Promise.all([
      this.prisma.exchange.findMany({
        where,
        skip,
        take: limit,
        include: { payment: true, payouts: true, user: true },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.exchange.count({ where }),
    ]);

    return {
      data: exchanges,
      total,
      page,
      limit,
    };
  }

  async exportExchanges(filters?: Parameters<typeof exchangeFilters>[0]) {
    const exchanges = await this.prisma.exchange.findMany({
      where: exchangeFilters(filters),
      include: { payment: true, payouts: true, user: true },
      orderBy: { createdAt: "desc" },
    });
    const rows = exchanges.map((exchange) => ({
      id: exchange.id,
      externalId: exchange.externalId,
      userId: exchange.userId,
      telegramId: exchange.user.telegramId,
      username: exchange.user.username,
      userFullName: [exchange.user.firstName, exchange.user.lastName]
        .filter(Boolean)
        .join(" ") || null,
      type: exchange.type,
      fromCurrency: exchange.fromCurrency,
      fromAmount: exchange.fromAmount,
      toCurrency: exchange.toCurrency,
      toAmount: exchange.toAmount,
      rate: exchange.rate,
      statusExchange: getStatusLabel(exchange.statusExchange, "ru"),
      statusPayment: exchange.payment?.statusPayment
        ? getStatusLabel(exchange.payment.statusPayment, "ru")
        : null,
      statusPayout: exchange.payouts
        .map((payout) => getStatusLabel(payout.statusPayout, "ru"))
        .join(", "),
      payerName: exchange.payment?.payerName ?? null,
      responseAmount: exchange.payment?.responseAmount ?? null,
      responseCurrency: exchange.payment?.responseCurrency ?? null,
      paymentMethod: exchange.payment?.paymentMethod ?? null,
      phone: exchange.phone,
      wallet: exchange.wallet,
      card: exchange.card,
      createdAt: exchange.createdAt.toISOString(),
      updatedAt: exchange.updatedAt.toISOString(),
    }));
    const workbook = XLSX.utils.book_new();
    const sheet = XLSX.utils.json_to_sheet(rows);

    XLSX.utils.book_append_sheet(workbook, sheet, "Exchanges");

    return XLSX.write(workbook, {
      type: "buffer",
      bookType: "xlsx",
    }) as Buffer;
  }

  async getExchange(exchangeId: string) {
    const exchange = await this.prisma.exchange.findFirst({
      where: { id: exchangeId },
      include: { payment: true, payouts: true, user: true },
    });

    if (!exchange) {
      throw new NotFoundException(`Exchange with id ${exchangeId} not found`);
    }

    return exchange;
  }

  async editExchange(exchangeId: string, dto: UpdateExchangeDto) {
    const exchangeExists = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
    });

    if (!exchangeExists) {
      throw new BadRequestException("Not exchange");
    }

    const requestedExchangeStatus = dto.statusExchange ?? dto.statusPayment;

    if (
      exchangeExists.statusExchange === STATUS_EXCHANGE.COMPLETED &&
      requestedExchangeStatus &&
      requestedExchangeStatus !== STATUS_EXCHANGE.COMPLETED
    ) {
      throw new BadRequestException(
        "Completed exchange status cannot be changed",
      );
    }

    if (requestedExchangeStatus === STATUS_EXCHANGE.COMPLETED) {
      throw new BadRequestException(
        "Completed exchange status can only be set by the completion action",
      );
    }

    const dataToUpdateExchange = getParamsEditExchange(dto);

    const existPayment = await this.prisma.payment.findFirst({
      where: { exchangeId },
    });
    const existPayout = await this.prisma.payout.findFirst({
      where: { exchangeId },
    });

    if (existPayment) {
      const dataToUpdatePayment = getParamsEditPayment(dto);

      await this.prisma.payment.update({
        where: { id: existPayment.id },
        data: dataToUpdatePayment,
      });
    }

    if (existPayout) {
      const dataToUpdatePayout = getParamsEditPayout(dto);

      await this.prisma.payout.update({
        where: { id: existPayout.id },
        data: dataToUpdatePayout,
      });
    }

    const updatedExchange = await this.prisma.exchange.update({
      where: { id: exchangeId },
      data: dataToUpdateExchange,
    });

    if (
      this.notificationService &&
      existPayment &&
      exchangeExists.statusExchange !== updatedExchange.statusExchange
    ) {
      const updatedPayment = await this.prisma.payment.findUnique({
        where: { id: existPayment.id },
      });
      if (updatedPayment) {
        await this.notificationService.updatePaymentByStatus(
          { ...updatedPayment, exchange: updatedExchange },
          updatedExchange.statusExchange,
          { userIds: [updatedExchange.userId] },
        );
      }
    }

    if (
      exchangeExists.statusExchange !== STATUS_EXCHANGE.OK &&
      updatedExchange.statusExchange === STATUS_EXCHANGE.OK
    ) {
      await this.referralService.processReferralPayment(updatedExchange);
    }

    return updatedExchange;
  }

  async sendExchangeQr(exchangeId: string) {
    const exchange = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
      select: { userId: true },
    });

    if (!exchange) {
      throw new NotFoundException(
        "Exchange with id " + exchangeId + " not found",
      );
    }

    try {
      const result = await this.exchangeService.sendRubQr(exchangeId);
      await this.sendQrDeliveryNotice(exchange.userId, true);

      return result;
    } catch (error) {
      await this.sendQrDeliveryNotice(exchange.userId, false, error);
      throw error;
    }
  }

  private async sendQrDeliveryNotice(
    userId: string,
    success: boolean,
    sourceError?: unknown,
  ) {
    if (!this.supportChatService || !this.telegramMessageService) {
      return;
    }

    const error =
      sourceError instanceof Error
        ? sourceError.message
        : String(sourceError || "");
    const text = await this.telegramMessageService.renderTemplate(
      success ? "QR_ADMIN_SENT_NOTICE" : "QR_ADMIN_FAILED_NOTICE",
      { error },
    );

    await this.supportChatService
      .sendAdminTopicNotice(userId, text)
      .catch((noticeError) => {
        console.error("Failed to send QR delivery notice to admin topic", {
          userId,
          message:
            noticeError instanceof Error
              ? noticeError.message
              : String(noticeError),
        });
      });
  }

  async copyExchange(exchangeId: string) {
    const exchange = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
      include: { payment: true },
    });

    if (!exchange) {
      throw new NotFoundException(`Exchange with id ${exchangeId} not found`);
    }

    if (exchange.statusExchange !== STATUS_EXCHANGE.COMPLETED) {
      throw new BadRequestException("Only completed exchange can be copied");
    }

    return this.exchangeService.create(
      exchange.userId,
      {
        type: exchange.type,
        fromCurrency: exchange.fromCurrency,
        toCurrency: exchange.toCurrency,
        fromAmount: exchange.fromAmount,
        toAmount: exchange.toAmount,
        rate: exchange.rate || "",
        rateId: exchange.rateId || undefined,
        bank: exchange.bank || undefined,
        bankId: exchange.bankId || undefined,
        phone: exchange.phone || undefined,
        wallet: exchange.wallet || undefined,
        card: exchange.card || undefined,
        commission: exchange.commission || undefined,
        commissionBlockChein: exchange.commissionBlockChein || undefined,
        paymentMethod: exchange.payment?.paymentMethod || undefined,
      },
      { skipUserVerificationCheck: true },
    );
  }

  async sendExchangeQuickReply(exchangeId: string, action: QuickReplyAction) {
    const exchange = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
      include: { user: true },
    });

    if (!exchange) {
      throw new NotFoundException(`Exchange with id ${exchangeId} not found`);
    }

    if (action === "COMPLETE_SILENTLY") {
      return this.completeExchangeSilently(exchangeId);
    }

    if (
      !this.supportChatService ||
      !this.telegramMessageService ||
      !this.telegramButtonService
    ) {
      throw new BadRequestException("Quick replies are not configured");
    }

    const text = await this.telegramMessageService.supportQuickReply(
      action,
      exchange.user.telegramLanguage,
    );

    if (action !== "QR" && action !== "CANCEL") {
      if (action === "KYC") {
        const kycUrl = this.getKycUrl();
        const userKeyboard =
          await this.telegramButtonService.verificationKeyboard(
            exchange.user.telegramLanguage,
            kycUrl,
          );
        const buttonText = userKeyboard[0][0].text;
        const buttonUrl = userKeyboard[0][0].web_app.url;

        await this.supportChatService.sendAdminQuickReply(
          exchange.userId,
          text,
          undefined,
          {
            supportMessageText: text + "\n\n" + buttonText + ": " + buttonUrl,
            userKeyboard,
          },
        );
      } else {
        await this.supportChatService.sendAdminQuickReply(
          exchange.userId,
          text,
        );
      }
    }

    if (action === "QR") {
      await this.sendExchangeQr(exchangeId);
    }

    if (action === "HELLO" || action === "KYC") {
      await this.editExchange(exchangeId, {
        statusExchange: STATUS_EXCHANGE.IN_PROGRESS,
        statusPayment: STATUS_EXCHANGE.IN_PROGRESS,
      });
    }

    if (action === "WAIT_RECEIPT") {
      await this.editExchange(exchangeId, {
        statusExchange: STATUS_EXCHANGE.HOLD,
        statusPayment: STATUS_EXCHANGE.HOLD,
      });
    }

    if (action === "CANCEL") {
      await this.exchangeService.cancelExchange(exchangeId);
    }

    return { success: true };
  }

  private async completeExchangeSilently(exchangeId: string) {
    const exchange = await this.prisma.exchange.findUnique({
      where: { id: exchangeId },
    });

    if (!exchange) {
      throw new NotFoundException(`Exchange with id ${exchangeId} not found`);
    }

    if (exchange.statusExchange === STATUS_EXCHANGE.CANCELED) {
      throw new BadRequestException("Canceled exchange cannot be completed");
    }

    if (exchange.statusExchange === STATUS_EXCHANGE.COMPLETED) {
      return { success: true };
    }

    await this.prisma.exchange.update({
      where: { id: exchangeId },
      data: { statusExchange: STATUS_EXCHANGE.COMPLETED },
    });

    return { success: true };
  }

  async sendTransactionQuickReply(
    transactionId: string,
    action: QuickReplyAction,
  ) {
    const transaction = await this.prisma.transaction.findUnique({
      where: { id: transactionId },
      include: { user: true },
    });

    if (!transaction) {
      throw new NotFoundException(
        `Transaction with id ${transactionId} not found`,
      );
    }

    if (
      !this.supportChatService ||
      !this.telegramMessageService ||
      !this.telegramButtonService
    ) {
      throw new BadRequestException("Quick replies are not configured");
    }

    const text = await this.telegramMessageService.supportQuickReply(
      action as Exclude<QuickReplyAction, "COMPLETE_SILENTLY">,
      transaction.user.telegramLanguage,
    );

    if (action === "KYC") {
      const kycUrl = this.getKycUrl();
      const userKeyboard =
        await this.telegramButtonService.verificationKeyboard(
          transaction.user.telegramLanguage,
          kycUrl,
        );
      const buttonText = userKeyboard[0][0].text;
      const buttonUrl = userKeyboard[0][0].web_app.url;

      await this.supportChatService.sendAdminQuickReply(
        transaction.userId,
        text,
        undefined,
        {
          supportMessageText: text + "\n\n" + buttonText + ": " + buttonUrl,
          userKeyboard,
        },
      );
    } else {
      await this.supportChatService.sendAdminQuickReply(
        transaction.userId,
        text,
      );
    }

    if (action === "WAIT_RECEIPT") {
      await this.prisma.transaction.update({
        where: { id: transactionId },
        data: { status: STATUS_EXCHANGE.HOLD },
      });
    }

    if (action === "THANKS") {
      const updatedTransaction = await this.prisma.transaction.update({
        where: { id: transactionId },
        data: { status: STATUS_EXCHANGE.OK },
      });

      if (transaction.status !== STATUS_EXCHANGE.OK) {
        await this.referralService.processTransactionReferralPayment(
          updatedTransaction,
        );
      }
    }

    return { success: true };
  }

  async editUser(userId: string, dto: UpdateUserDto) {
    const exchangeExists = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!exchangeExists) {
      throw new BadRequestException("Not user");
    }

    const dataToUpdateUser = getParamsEditUser(dto);

    return await this.prisma.user.update({
      where: { id: userId },
      data: dataToUpdateUser,
    });
  }

  async deleteExchange(exchangeId: string) {
    const exchange = await this.prisma.exchange.delete({
      where: { id: exchangeId },
    });

    if (exchange && exchange.paymentId) {
      await this.prisma.payment.delete({
        where: { id: exchange.paymentId },
      });
    }
  }

  async deleteUser(userId: string) {
    await this.prisma.user.delete({
      where: { id: userId },
    });
  }

  async getDiditConfig() {
    const config = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        apiKey: this.encryptSecret(
          process.env.DIDIT_API_KEY || process.env.DIDIT_API_KEY_SECRET,
        ),
        webhookSecret: this.encryptSecret(process.env.DIDIT_WEBHOOK_SECRET),
        workflowId:
          process.env.DIDIT_WORKFLOW_ID || process.env.DIDIT_KYC_WORKFLOW_ID,
        telegramChannelUrl: this.getDefaultTelegramChannelUrl(),
        telegramBotUrl: this.getDefaultTelegramBotUrl(),
        telegramMiniAppUrl: this.getDefaultTelegramMiniAppUrl(),
        whatsappUrl: this.getDefaultWhatsappUrl(),
        diditExportTelegramChatId:
          process.env.DIDIT_EXPORT_TELEGRAM_CHAT_ID || null,
        errorLogTelegramChatId: null,
        referralSecondLevelEnabled: true,
        defaultReferralExchangeLevel1Percent: 0.4,
        defaultReferralExchangeLevel2Percent: 0.1,
        defaultReferralTransferPercent: 20,
        supportContactUsername: this.getDefaultSupportContactUsername(),
        aboutUrl: this.getDefaultAboutUrl(),
        aboutLabel: this.getDefaultAboutLabel(),
        transactionMinCommission: this.getDefaultTransactionMinCommission(),
        amlCheckCost: this.getDefaultAmlCheckCost(),
        exchangeWorkStartTime: this.getDefaultExchangeWorkStartTime(),
        exchangeWorkEndTime: this.getDefaultExchangeWorkEndTime(),
        exchangeWorkTimeZone: this.getDefaultExchangeWorkTimeZone(),
        bitazzaRateUpdateTimes: ["08:00", "15:00", "19:00"],
        cbrRateUpdateTimes: ["06:00", "10:00"],
        rapiraRateUpdateTimes: ["06:00", "10:00"],
        abcexRateUpdateTimes: ["06:00", "10:00"],
        cbrRateUpdateSchedule: "CUSTOM",
        rapiraRateUpdateSchedule: "CUSTOM",
        abcexRateUpdateSchedule: "CUSTOM",
        binanceRateUpdateSchedule: "CUSTOM",
        rateAutoUpdateAllSourcesTogether: true,
        rateAutoUpdateEnabled: true,
        rubUsdtRateSource: "CBR",
        rubUsdtPairRateSource: "CBR",
        rubPaymentProvider: "CBR",
        cbrCostMarkupPercent: 5,
        rapiraCostMarkupPercent: 3,
        abcexCostMarkupPercent: 3,
        cbrMarginPercent: 2,
        rapiraMarginPercent: 2,
        abcexMarginPercent: 2,
        cbrPairCostMarkupPercent: 5,
        rapiraPairCostMarkupPercent: 3,
        abcexPairCostMarkupPercent: 3,
        cbrPairMarginPercent: 2,
        rapiraPairMarginPercent: 2,
        abcexPairMarginPercent: 2,
        binanceCostMarkupPercent: 0.25,
        binanceMarginPercent: 2,
        vexoMarginPercent: 4,
        reverseDiscountPercent: 15,
        rubThbMethodDelta: 0.03,
        usdThbMethodDelta: -0.3,
      },
      update: {},
    });

    const normalizedTimeZone = this.normalizeTimeZone(
      config.exchangeWorkTimeZone,
      this.getDefaultExchangeWorkTimeZone(),
    );

    if (normalizedTimeZone !== config.exchangeWorkTimeZone) {
      const updated = await this.prisma.diditConfig.update({
        where: { id: "default" },
        data: { exchangeWorkTimeZone: normalizedTimeZone },
      });
      return this.maskDiditConfig(updated);
    }

    return this.maskDiditConfig(config);
  }

  async updateDiditConfig(dto: {
    apiKey?: string;
    webhookSecret?: string;
    workflowId?: string;
    telegramChannelUrl?: string | null;
    telegramBotUrl?: string | null;
    telegramMiniAppUrl?: string | null;
    whatsappUrl?: string | null;
    diditExportTelegramChatId?: string | null;
    errorLogTelegramChatId?: string | null;
    referralSecondLevelEnabled?: boolean | string | null;
    defaultReferralExchangeLevel1Percent?: number | string | null;
    defaultReferralExchangeLevel2Percent?: number | string | null;
    defaultReferralTransferPercent?: number | string | null;
    supportContactUsername?: string | null;
    aboutUrl?: string | null;
    aboutLabel?: string | null;
    transactionMinCommission?: number | string | null;
    amlCheckCost?: number | string | null;
    exchangeWorkStartTime?: string | null;
    exchangeWorkEndTime?: string | null;
    exchangeWorkTimeZone?: string | null;
    bitazzaRateUpdateTimes?: string[] | null;
    cbrRateUpdateTimes?: string[] | null;
    rapiraRateUpdateTimes?: string[] | null;
    abcexRateUpdateTimes?: string[] | null;
    cbrRateUpdateSchedule?: string | null;
    rapiraRateUpdateSchedule?: string | null;
    abcexRateUpdateSchedule?: string | null;
    binanceRateUpdateSchedule?: string | null;
    rateAutoUpdateAllSourcesTogether?: boolean | string | null;
    rateAutoUpdateEnabled?: boolean | string | null;
    rubUsdtRateSource?: string | null;
    rubUsdtPairRateSource?: string | null;
    rubPaymentProvider?: string | null;
    adminQrPaymentProvider?: string | null;
    staffQrPaymentProvider?: string | null;
    multiflowTestMode?: boolean | string | null;
    cbrCostMarkupPercent?: number | string | null;
    rapiraCostMarkupPercent?: number | string | null;
    abcexCostMarkupPercent?: number | string | null;
    cbrMarginPercent?: number | string | null;
    rapiraMarginPercent?: number | string | null;
    abcexMarginPercent?: number | string | null;
    cbrPairCostMarkupPercent?: number | string | null;
    rapiraPairCostMarkupPercent?: number | string | null;
    abcexPairCostMarkupPercent?: number | string | null;
    cbrPairMarginPercent?: number | string | null;
    rapiraPairMarginPercent?: number | string | null;
    abcexPairMarginPercent?: number | string | null;
    binanceCostMarkupPercent?: number | string | null;
    binanceMarginPercent?: number | string | null;
    vexoMarginPercent?: number | string | null;
    reverseDiscountPercent?: number | string | null;
    rubThbMethodDelta?: number | string | null;
    usdThbMethodDelta?: number | string | null;
  }) {
    const hasTelegramChannelUrl = dto.telegramChannelUrl !== undefined;
    const hasTelegramBotUrl = dto.telegramBotUrl !== undefined;
    const hasTelegramMiniAppUrl = dto.telegramMiniAppUrl !== undefined;
    const hasWhatsappUrl = dto.whatsappUrl !== undefined;
    const hasDiditExportTelegramChatId =
      dto.diditExportTelegramChatId !== undefined;
    const hasErrorLogTelegramChatId = dto.errorLogTelegramChatId !== undefined;
    const hasReferralSecondLevelEnabled =
      dto.referralSecondLevelEnabled !== undefined;
    const referralSecondLevelEnabled = hasReferralSecondLevelEnabled
      ? this.normalizeBoolean(dto.referralSecondLevelEnabled, true)
      : true;
    const hasDefaultReferralExchangeLevel1Percent =
      dto.defaultReferralExchangeLevel1Percent !== undefined;
    const defaultReferralExchangeLevel1Percent =
      hasDefaultReferralExchangeLevel1Percent
        ? this.normalizePercent(dto.defaultReferralExchangeLevel1Percent, 0.4)
        : 0.4;
    const hasDefaultReferralExchangeLevel2Percent =
      dto.defaultReferralExchangeLevel2Percent !== undefined;
    const defaultReferralExchangeLevel2Percent =
      hasDefaultReferralExchangeLevel2Percent
        ? this.normalizePercent(dto.defaultReferralExchangeLevel2Percent, 0.1)
        : 0.1;
    const hasDefaultReferralTransferPercent =
      dto.defaultReferralTransferPercent !== undefined;
    const defaultReferralTransferPercent = hasDefaultReferralTransferPercent
      ? this.normalizePercent(dto.defaultReferralTransferPercent, 20)
      : 20;
    const hasSupportContactUsername = dto.supportContactUsername !== undefined;
    const hasAboutUrl = dto.aboutUrl !== undefined;
    const hasAboutLabel = dto.aboutLabel !== undefined;
    const hasTransactionMinCommission =
      dto.transactionMinCommission !== undefined;
    const transactionMinCommission = hasTransactionMinCommission
      ? this.normalizeTransactionMinCommission(dto.transactionMinCommission)
      : this.getDefaultTransactionMinCommission();
    const hasAmlCheckCost = dto.amlCheckCost !== undefined;
    const amlCheckCost = hasAmlCheckCost
      ? this.normalizeAmlCheckCost(dto.amlCheckCost)
      : this.getDefaultAmlCheckCost();
    const hasExchangeWorkStartTime = dto.exchangeWorkStartTime !== undefined;
    const hasExchangeWorkEndTime = dto.exchangeWorkEndTime !== undefined;
    const hasExchangeWorkTimeZone = dto.exchangeWorkTimeZone !== undefined;
    const exchangeWorkTimeZone = hasExchangeWorkTimeZone
      ? this.normalizeTimeZone(
          dto.exchangeWorkTimeZone,
          this.getDefaultExchangeWorkTimeZone(),
        )
      : this.getDefaultExchangeWorkTimeZone();
    const exchangeWorkStartTime = hasExchangeWorkStartTime
      ? this.normalizeTime(
          dto.exchangeWorkStartTime,
          this.getDefaultExchangeWorkStartTime(),
        )
      : this.getDefaultExchangeWorkStartTime();
    const exchangeWorkEndTime = hasExchangeWorkEndTime
      ? this.normalizeTime(
          dto.exchangeWorkEndTime,
          this.getDefaultExchangeWorkEndTime(),
        )
      : this.getDefaultExchangeWorkEndTime();
    const hasBitazzaRateUpdateTimes = dto.bitazzaRateUpdateTimes !== undefined;
    const bitazzaRateUpdateTimes = hasBitazzaRateUpdateTimes
      ? this.normalizeTimes(dto.bitazzaRateUpdateTimes, [
          "08:00",
          "15:00",
          "19:00",
        ])
      : ["08:00", "15:00", "19:00"];
    const hasCbrRateUpdateTimes = dto.cbrRateUpdateTimes !== undefined;
    const cbrRateUpdateTimes = hasCbrRateUpdateTimes
      ? this.normalizeTimes(dto.cbrRateUpdateTimes, ["06:00", "10:00"])
      : ["06:00", "10:00"];
    const hasRapiraRateUpdateTimes = dto.rapiraRateUpdateTimes !== undefined;
    const rapiraRateUpdateTimes = hasRapiraRateUpdateTimes
      ? this.normalizeTimes(dto.rapiraRateUpdateTimes, ["06:00", "10:00"])
      : ["06:00", "10:00"];
    const hasAbcexRateUpdateTimes = dto.abcexRateUpdateTimes !== undefined;
    const abcexRateUpdateTimes = hasAbcexRateUpdateTimes
      ? this.normalizeTimes(dto.abcexRateUpdateTimes, ["06:00", "10:00"])
      : ["06:00", "10:00"];
    const hasCbrRateUpdateSchedule = dto.cbrRateUpdateSchedule !== undefined;
    const cbrRateUpdateSchedule = hasCbrRateUpdateSchedule
      ? this.normalizeRateUpdateSchedule(dto.cbrRateUpdateSchedule)
      : "CUSTOM";
    const hasRapiraRateUpdateSchedule =
      dto.rapiraRateUpdateSchedule !== undefined;
    const rapiraRateUpdateSchedule = hasRapiraRateUpdateSchedule
      ? this.normalizeRateUpdateSchedule(dto.rapiraRateUpdateSchedule)
      : "CUSTOM";
    const hasAbcexRateUpdateSchedule =
      dto.abcexRateUpdateSchedule !== undefined;
    const abcexRateUpdateSchedule = hasAbcexRateUpdateSchedule
      ? this.normalizeRateUpdateSchedule(dto.abcexRateUpdateSchedule)
      : "CUSTOM";
    const hasBinanceRateUpdateSchedule =
      dto.binanceRateUpdateSchedule !== undefined;
    const binanceRateUpdateSchedule = hasBinanceRateUpdateSchedule
      ? this.normalizeRateUpdateSchedule(dto.binanceRateUpdateSchedule)
      : "CUSTOM";
    const hasRateAutoUpdateAllSourcesTogether =
      dto.rateAutoUpdateAllSourcesTogether !== undefined;
    const rateAutoUpdateAllSourcesTogether = hasRateAutoUpdateAllSourcesTogether
      ? this.normalizeBoolean(dto.rateAutoUpdateAllSourcesTogether, true)
      : true;
    const hasRateAutoUpdateEnabled = dto.rateAutoUpdateEnabled !== undefined;
    const rateAutoUpdateEnabled = hasRateAutoUpdateEnabled
      ? this.normalizeBoolean(dto.rateAutoUpdateEnabled, true)
      : true;
    const hasRubUsdtRateSource = dto.rubUsdtRateSource !== undefined;
    const rubUsdtRateSource = hasRubUsdtRateSource
      ? this.normalizeRubUsdtRateSource(dto.rubUsdtRateSource)
      : "CBR";
    const hasRubUsdtPairRateSource = dto.rubUsdtPairRateSource !== undefined;
    const rubUsdtPairRateSource = hasRubUsdtPairRateSource
      ? this.normalizeRubUsdtRateSource(dto.rubUsdtPairRateSource)
      : "CBR";
    const hasRubPaymentProvider = dto.rubPaymentProvider !== undefined;
    const rubPaymentProvider = hasRubPaymentProvider
      ? this.normalizeRubPaymentProvider(dto.rubPaymentProvider)
      : "CBR";
    const hasAdminQrPaymentProvider = dto.adminQrPaymentProvider !== undefined;
    const adminQrPaymentProvider = hasAdminQrPaymentProvider
      ? this.normalizeRubPaymentProvider(dto.adminQrPaymentProvider)
      : rubPaymentProvider;
    const hasStaffQrPaymentProvider = dto.staffQrPaymentProvider !== undefined;
    const staffQrPaymentProvider = hasStaffQrPaymentProvider
      ? this.normalizeRubPaymentProvider(dto.staffQrPaymentProvider)
      : rubPaymentProvider;
    const hasMultiflowTestMode = dto.multiflowTestMode !== undefined;
    const multiflowTestMode = hasMultiflowTestMode
      ? this.normalizeBoolean(dto.multiflowTestMode, false)
      : false;
    const hasCbrCostMarkupPercent = dto.cbrCostMarkupPercent !== undefined;
    const cbrCostMarkupPercent = hasCbrCostMarkupPercent
      ? this.normalizePercent(dto.cbrCostMarkupPercent, 5)
      : 5;
    const hasRapiraCostMarkupPercent =
      dto.rapiraCostMarkupPercent !== undefined;
    const rapiraCostMarkupPercent = hasRapiraCostMarkupPercent
      ? this.normalizePercent(dto.rapiraCostMarkupPercent, 3)
      : 3;
    const hasAbcexCostMarkupPercent =
      dto.abcexCostMarkupPercent !== undefined;
    const abcexCostMarkupPercent = hasAbcexCostMarkupPercent
      ? this.normalizePercent(dto.abcexCostMarkupPercent, 3)
      : 3;
    const hasCbrMarginPercent = dto.cbrMarginPercent !== undefined;
    const cbrMarginPercent = hasCbrMarginPercent
      ? this.normalizePercent(dto.cbrMarginPercent, 2)
      : 2;
    const hasRapiraMarginPercent = dto.rapiraMarginPercent !== undefined;
    const rapiraMarginPercent = hasRapiraMarginPercent
      ? this.normalizePercent(dto.rapiraMarginPercent, 2)
      : 2;
    const hasAbcexMarginPercent = dto.abcexMarginPercent !== undefined;
    const abcexMarginPercent = hasAbcexMarginPercent
      ? this.normalizePercent(dto.abcexMarginPercent, 2)
      : 2;
    const hasCbrPairCostMarkupPercent =
      dto.cbrPairCostMarkupPercent !== undefined;
    const cbrPairCostMarkupPercent = hasCbrPairCostMarkupPercent
      ? this.normalizePercent(dto.cbrPairCostMarkupPercent, 5)
      : 5;
    const hasRapiraPairCostMarkupPercent =
      dto.rapiraPairCostMarkupPercent !== undefined;
    const rapiraPairCostMarkupPercent = hasRapiraPairCostMarkupPercent
      ? this.normalizePercent(dto.rapiraPairCostMarkupPercent, 3)
      : 3;
    const hasAbcexPairCostMarkupPercent =
      dto.abcexPairCostMarkupPercent !== undefined;
    const abcexPairCostMarkupPercent = hasAbcexPairCostMarkupPercent
      ? this.normalizePercent(dto.abcexPairCostMarkupPercent, 3)
      : 3;
    const hasCbrPairMarginPercent = dto.cbrPairMarginPercent !== undefined;
    const cbrPairMarginPercent = hasCbrPairMarginPercent
      ? this.normalizePercent(dto.cbrPairMarginPercent, 2)
      : 2;
    const hasRapiraPairMarginPercent =
      dto.rapiraPairMarginPercent !== undefined;
    const rapiraPairMarginPercent = hasRapiraPairMarginPercent
      ? this.normalizePercent(dto.rapiraPairMarginPercent, 2)
      : 2;
    const hasAbcexPairMarginPercent =
      dto.abcexPairMarginPercent !== undefined;
    const abcexPairMarginPercent = hasAbcexPairMarginPercent
      ? this.normalizePercent(dto.abcexPairMarginPercent, 2)
      : 2;
    const hasBinanceCostMarkupPercent =
      dto.binanceCostMarkupPercent !== undefined;
    const binanceCostMarkupPercent = hasBinanceCostMarkupPercent
      ? this.normalizePercent(dto.binanceCostMarkupPercent, 0.25)
      : 0.25;
    const hasBinanceMarginPercent = dto.binanceMarginPercent !== undefined;
    const binanceMarginPercent = hasBinanceMarginPercent
      ? this.normalizePercent(dto.binanceMarginPercent, 2)
      : 2;
    const hasVexoMarginPercent = dto.vexoMarginPercent !== undefined;
    const vexoMarginPercent = hasVexoMarginPercent
      ? this.normalizePercent(dto.vexoMarginPercent, 4)
      : 4;
    const hasReverseDiscountPercent = dto.reverseDiscountPercent !== undefined;
    const reverseDiscountPercent = hasReverseDiscountPercent
      ? this.normalizePercent(dto.reverseDiscountPercent, 15)
      : 15;
    const hasRubThbMethodDelta = dto.rubThbMethodDelta !== undefined;
    const rubThbMethodDelta = hasRubThbMethodDelta
      ? this.normalizeFiniteNumber(dto.rubThbMethodDelta, 0.03)
      : 0.03;
    const hasUsdThbMethodDelta = dto.usdThbMethodDelta !== undefined;
    const usdThbMethodDelta = hasUsdThbMethodDelta
      ? this.normalizeFiniteNumber(dto.usdThbMethodDelta, -0.3)
      : -0.3;

    const encryptedApiKey = dto.apiKey?.trim()
      ? this.encryptSecret(dto.apiKey.trim())
      : undefined;
    const encryptedWebhookSecret = dto.webhookSecret?.trim()
      ? this.encryptSecret(dto.webhookSecret.trim())
      : undefined;

    const updatedConfig = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: {
        id: "default",
        apiKey: encryptedApiKey || null,
        webhookSecret: encryptedWebhookSecret || null,
        workflowId: dto.workflowId || null,
        telegramChannelUrl: dto.telegramChannelUrl || null,
        telegramBotUrl: this.normalizePublicUrl(dto.telegramBotUrl),
        telegramMiniAppUrl: this.normalizePublicUrl(dto.telegramMiniAppUrl),
        whatsappUrl: this.normalizePublicUrl(dto.whatsappUrl),
        diditExportTelegramChatId: dto.diditExportTelegramChatId || null,
        errorLogTelegramChatId: this.normalizeErrorLogTelegramChatId(
          dto.errorLogTelegramChatId,
        ),
        referralSecondLevelEnabled,
        defaultReferralExchangeLevel1Percent,
        defaultReferralExchangeLevel2Percent,
        defaultReferralTransferPercent,
        supportContactUsername: dto.supportContactUsername || null,
        aboutUrl: dto.aboutUrl || null,
        aboutLabel: this.normalizeLabel(
          dto.aboutLabel,
          this.getDefaultAboutLabel(),
        ),
        transactionMinCommission,
        amlCheckCost,
        exchangeWorkStartTime,
        exchangeWorkEndTime,
        exchangeWorkTimeZone,
        bitazzaRateUpdateTimes,
        cbrRateUpdateTimes,
        rapiraRateUpdateTimes,
        abcexRateUpdateTimes,
        cbrRateUpdateSchedule,
        rapiraRateUpdateSchedule,
        abcexRateUpdateSchedule,
        binanceRateUpdateSchedule,
        rateAutoUpdateAllSourcesTogether,
        rateAutoUpdateEnabled,
        rubUsdtRateSource,
        rubUsdtPairRateSource,
        rubPaymentProvider,
        adminQrPaymentProvider,
        staffQrPaymentProvider,
        multiflowTestMode,
        cbrCostMarkupPercent,
        rapiraCostMarkupPercent,
        abcexCostMarkupPercent,
        cbrMarginPercent,
        rapiraMarginPercent,
        abcexMarginPercent,
        cbrPairCostMarkupPercent,
        rapiraPairCostMarkupPercent,
        abcexPairCostMarkupPercent,
        cbrPairMarginPercent,
        rapiraPairMarginPercent,
        abcexPairMarginPercent,
        binanceCostMarkupPercent,
        binanceMarginPercent,
        vexoMarginPercent,
        reverseDiscountPercent,
        rubThbMethodDelta,
        usdThbMethodDelta,
      },
      update: {
        ...(encryptedApiKey ? { apiKey: encryptedApiKey } : {}),
        ...(encryptedWebhookSecret
          ? { webhookSecret: encryptedWebhookSecret }
          : {}),
        workflowId: dto.workflowId || null,
        ...(hasTelegramChannelUrl
          ? {
              telegramChannelUrl: dto.telegramChannelUrl || null,
            }
          : {}),
        ...(hasTelegramBotUrl
          ? { telegramBotUrl: this.normalizePublicUrl(dto.telegramBotUrl) }
          : {}),
        ...(hasTelegramMiniAppUrl
          ? {
              telegramMiniAppUrl: this.normalizePublicUrl(
                dto.telegramMiniAppUrl,
              ),
            }
          : {}),
        ...(hasWhatsappUrl
          ? { whatsappUrl: this.normalizePublicUrl(dto.whatsappUrl) }
          : {}),
        ...(hasDiditExportTelegramChatId
          ? {
              diditExportTelegramChatId: dto.diditExportTelegramChatId || null,
            }
          : {}),
        ...(hasErrorLogTelegramChatId
          ? {
              errorLogTelegramChatId: this.normalizeErrorLogTelegramChatId(
                dto.errorLogTelegramChatId,
              ),
            }
          : {}),
        ...(hasReferralSecondLevelEnabled
          ? { referralSecondLevelEnabled }
          : {}),
        ...(hasDefaultReferralExchangeLevel1Percent
          ? { defaultReferralExchangeLevel1Percent }
          : {}),
        ...(hasDefaultReferralExchangeLevel2Percent
          ? { defaultReferralExchangeLevel2Percent }
          : {}),
        ...(hasDefaultReferralTransferPercent
          ? { defaultReferralTransferPercent }
          : {}),
        ...(hasSupportContactUsername
          ? {
              supportContactUsername: dto.supportContactUsername || null,
            }
          : {}),
        ...(hasAboutUrl
          ? {
              aboutUrl: dto.aboutUrl || null,
            }
          : {}),
        ...(hasAboutLabel
          ? {
              aboutLabel: this.normalizeLabel(
                dto.aboutLabel,
                this.getDefaultAboutLabel(),
              ),
            }
          : {}),
        ...(hasTransactionMinCommission ? { transactionMinCommission } : {}),
        ...(hasAmlCheckCost ? { amlCheckCost } : {}),
        ...(hasExchangeWorkStartTime ? { exchangeWorkStartTime } : {}),
        ...(hasExchangeWorkEndTime ? { exchangeWorkEndTime } : {}),
        ...(hasExchangeWorkTimeZone ? { exchangeWorkTimeZone } : {}),
        ...(hasBitazzaRateUpdateTimes ? { bitazzaRateUpdateTimes } : {}),
        ...(hasCbrRateUpdateTimes ? { cbrRateUpdateTimes } : {}),
        ...(hasRapiraRateUpdateTimes ? { rapiraRateUpdateTimes } : {}),
        ...(hasAbcexRateUpdateTimes ? { abcexRateUpdateTimes } : {}),
        ...(hasCbrRateUpdateSchedule ? { cbrRateUpdateSchedule } : {}),
        ...(hasRapiraRateUpdateSchedule ? { rapiraRateUpdateSchedule } : {}),
        ...(hasAbcexRateUpdateSchedule ? { abcexRateUpdateSchedule } : {}),
        ...(hasBinanceRateUpdateSchedule ? { binanceRateUpdateSchedule } : {}),
        ...(hasRateAutoUpdateAllSourcesTogether
          ? { rateAutoUpdateAllSourcesTogether }
          : {}),
        ...(hasRateAutoUpdateEnabled ? { rateAutoUpdateEnabled } : {}),
        ...(hasRubUsdtRateSource ? { rubUsdtRateSource } : {}),
        ...(hasRubUsdtPairRateSource ? { rubUsdtPairRateSource } : {}),
        ...(hasRubPaymentProvider ? { rubPaymentProvider } : {}),
        ...(hasAdminQrPaymentProvider ? { adminQrPaymentProvider } : {}),
        ...(hasStaffQrPaymentProvider ? { staffQrPaymentProvider } : {}),
        ...(hasMultiflowTestMode ? { multiflowTestMode } : {}),
        ...(hasCbrCostMarkupPercent ? { cbrCostMarkupPercent } : {}),
        ...(hasRapiraCostMarkupPercent ? { rapiraCostMarkupPercent } : {}),
        ...(hasAbcexCostMarkupPercent ? { abcexCostMarkupPercent } : {}),
        ...(hasCbrMarginPercent ? { cbrMarginPercent } : {}),
        ...(hasRapiraMarginPercent ? { rapiraMarginPercent } : {}),
        ...(hasAbcexMarginPercent ? { abcexMarginPercent } : {}),
        ...(hasCbrPairCostMarkupPercent ? { cbrPairCostMarkupPercent } : {}),
        ...(hasRapiraPairCostMarkupPercent
          ? { rapiraPairCostMarkupPercent }
          : {}),
        ...(hasAbcexPairCostMarkupPercent
          ? { abcexPairCostMarkupPercent }
          : {}),
        ...(hasCbrPairMarginPercent ? { cbrPairMarginPercent } : {}),
        ...(hasRapiraPairMarginPercent ? { rapiraPairMarginPercent } : {}),
        ...(hasAbcexPairMarginPercent ? { abcexPairMarginPercent } : {}),
        ...(hasBinanceCostMarkupPercent ? { binanceCostMarkupPercent } : {}),
        ...(hasBinanceMarginPercent ? { binanceMarginPercent } : {}),
        ...(hasVexoMarginPercent ? { vexoMarginPercent } : {}),
        ...(hasReverseDiscountPercent ? { reverseDiscountPercent } : {}),
        ...(hasRubThbMethodDelta ? { rubThbMethodDelta } : {}),
        ...(hasUsdThbMethodDelta ? { usdThbMethodDelta } : {}),
      },
    });

    return this.maskDiditConfig(updatedConfig);
  }

  async applyReferralDefaultToAllUsers(
    target: ReferralDefaultTarget,
    value?: number | string | null,
  ) {
    const targetConfig = REFERRAL_DEFAULT_TARGETS[target];

    if (!targetConfig) {
      throw new BadRequestException("Unknown referral default target");
    }

    const currentConfig = await this.prisma.diditConfig.upsert({
      where: { id: "default" },
      create: { id: "default" },
      update: {},
      select: { [targetConfig.configField]: true },
    });
    const rawValue =
      value !== undefined
        ? value
        : (currentConfig[targetConfig.configField] ?? targetConfig.fallback);
    const nextValue = this.normalizePercent(rawValue, targetConfig.fallback);

    const [updatedConfig, users] = await this.prisma.$transaction([
      this.prisma.diditConfig.update({
        where: { id: "default" },
        data: { [targetConfig.configField]: nextValue },
      }),
      this.prisma.user.updateMany({
        data: { [target]: nextValue },
      }),
    ]);

    return {
      target,
      value: nextValue,
      updatedUsers: users.count,
      config: this.maskDiditConfig(updatedConfig),
    };
  }

  private async getReferralDefaultRates() {
    const config = await this.prisma.diditConfig.findUnique({
      where: { id: "default" },
      select: {
        defaultReferralExchangeLevel1Percent: true,
        defaultReferralExchangeLevel2Percent: true,
        defaultReferralTransferPercent: true,
      },
    });

    return {
      refLevel1: config?.defaultReferralExchangeLevel1Percent ?? 0.4,
      refLevel2: config?.defaultReferralExchangeLevel2Percent ?? 0.1,
      refTransaction: config?.defaultReferralTransferPercent ?? 20,
    };
  }

  private encryptSecret(value?: string | null) {
    return value ? this.secretCrypto?.encrypt(value) || value : value || null;
  }

  private normalizeErrorLogTelegramChatId(value?: string | null) {
    const chatId = String(value || "").trim();
    if (!chatId) return null;
    if (!/^-100\d+$/.test(chatId)) {
      throw new BadRequestException(
        "ID супергруппы логов должен иметь формат -100...",
      );
    }
    return chatId;
  }

  private maskDiditConfig<
    T extends { apiKey?: string | null; webhookSecret?: string | null },
  >(config: T) {
    const {
      lastCbrUsdRubRate: _lastCbrUsdRubRate,
      lastRapiraUsdtRubRate: _lastRapiraUsdtRubRate,
      lastAbcexUsdtRubRate: _lastAbcexUsdtRubRate,
      lastBinanceUsdtThbRate: _lastBinanceUsdtThbRate,
      lastVexoUsdtVndRate: _lastVexoUsdtVndRate,
      ...safeConfig
    } = config as T & {
      lastCbrUsdRubRate?: number | null;
      lastRapiraUsdtRubRate?: number | null;
      lastAbcexUsdtRubRate?: number | null;
      lastBinanceUsdtThbRate?: number | null;
      lastVexoUsdtVndRate?: number | null;
    };

    return {
      ...safeConfig,
      apiKey: config.apiKey ? "" : null,
      webhookSecret: config.webhookSecret ? "" : null,
      hasApiKey: Boolean(config.apiKey),
      hasWebhookSecret: Boolean(config.webhookSecret),
    };
  }

  async getPublicConfig() {
    const [config, twoCanPhoneNewText, twoCanPhoneSavedText] =
      await Promise.all([
        this.prisma.diditConfig.findUnique({ where: { id: "default" } }),
        this.telegramMessageService?.renderTemplate("TWO_CAN_PHONE_NEW") ??
          Promise.resolve(
            DEFAULT_TELEGRAM_MESSAGE_TEMPLATES.TWO_CAN_PHONE_NEW.text,
          ),
        this.telegramMessageService?.renderTemplate("TWO_CAN_PHONE_SAVED") ??
          Promise.resolve(
            DEFAULT_TELEGRAM_MESSAGE_TEMPLATES.TWO_CAN_PHONE_SAVED.text,
          ),
      ]);

    return {
      telegramChannelUrl:
        config?.telegramChannelUrl || this.getDefaultTelegramChannelUrl(),
      telegramBotUrl: config?.telegramBotUrl || this.getDefaultTelegramBotUrl(),
      telegramMiniAppUrl:
        config?.telegramMiniAppUrl || this.getDefaultTelegramMiniAppUrl(),
      whatsappUrl: config?.whatsappUrl || this.getDefaultWhatsappUrl(),
      supportContactUsername:
        config?.supportContactUsername ||
        this.getDefaultSupportContactUsername(),
      aboutUrl: config?.aboutUrl || this.getDefaultAboutUrl(),
      aboutLabel: config?.aboutLabel || this.getDefaultAboutLabel(),
      transactionMinCommission: config?.transactionMinCommission || 0,
      amlCheckCost: config?.amlCheckCost || 0,
      exchangeWorkStartTime:
        config?.exchangeWorkStartTime || this.getDefaultExchangeWorkStartTime(),
      exchangeWorkEndTime:
        config?.exchangeWorkEndTime || this.getDefaultExchangeWorkEndTime(),
      exchangeWorkTimeZone:
        config?.exchangeWorkTimeZone || this.getDefaultExchangeWorkTimeZone(),
      bitazzaRateUpdateTimes: config?.bitazzaRateUpdateTimes || [
        "08:00",
        "15:00",
        "19:00",
      ],
      cbrRateUpdateTimes: config?.cbrRateUpdateTimes || ["06:00", "10:00"],
      rapiraRateUpdateTimes: config?.rapiraRateUpdateTimes || [
        "06:00",
        "10:00",
      ],
      abcexRateUpdateTimes: config?.abcexRateUpdateTimes || [
        "06:00",
        "10:00",
      ],
      cbrRateUpdateSchedule: config?.cbrRateUpdateSchedule || "CUSTOM",
      rapiraRateUpdateSchedule: config?.rapiraRateUpdateSchedule || "CUSTOM",
      abcexRateUpdateSchedule: config?.abcexRateUpdateSchedule || "CUSTOM",
      binanceRateUpdateSchedule: config?.binanceRateUpdateSchedule || "CUSTOM",
      rateAutoUpdateAllSourcesTogether:
        config?.rateAutoUpdateAllSourcesTogether ?? true,
      rateAutoUpdateEnabled: config?.rateAutoUpdateEnabled ?? true,
      rubUsdtRateSource: config?.rubUsdtRateSource || "CBR",
      rubUsdtPairRateSource: config?.rubUsdtPairRateSource || "CBR",
      rubPaymentProvider: config?.rubPaymentProvider || "CBR",
      adminQrPaymentProvider:
        config?.adminQrPaymentProvider || config?.rubPaymentProvider || "CBR",
      staffQrPaymentProvider:
        config?.staffQrPaymentProvider || config?.rubPaymentProvider || "CBR",
      multiflowTestMode: config?.multiflowTestMode ?? false,
      twoCanPhoneNewText,
      twoCanPhoneSavedText,
      cbrCostMarkupPercent: config?.cbrCostMarkupPercent ?? 5,
      rapiraCostMarkupPercent: config?.rapiraCostMarkupPercent ?? 3,
      abcexCostMarkupPercent: config?.abcexCostMarkupPercent ?? 3,
      cbrMarginPercent: config?.cbrMarginPercent ?? 2,
      rapiraMarginPercent: config?.rapiraMarginPercent ?? 2,
      abcexMarginPercent: config?.abcexMarginPercent ?? 2,
      cbrPairCostMarkupPercent: config?.cbrPairCostMarkupPercent ?? 5,
      rapiraPairCostMarkupPercent: config?.rapiraPairCostMarkupPercent ?? 3,
      abcexPairCostMarkupPercent: config?.abcexPairCostMarkupPercent ?? 3,
      cbrPairMarginPercent: config?.cbrPairMarginPercent ?? 2,
      rapiraPairMarginPercent: config?.rapiraPairMarginPercent ?? 2,
      abcexPairMarginPercent: config?.abcexPairMarginPercent ?? 2,
      binanceCostMarkupPercent: config?.binanceCostMarkupPercent ?? 0.25,
      binanceMarginPercent: config?.binanceMarginPercent ?? 2,
      vexoMarginPercent: config?.vexoMarginPercent ?? 4,
      reverseDiscountPercent: config?.reverseDiscountPercent ?? 15,
      rubThbMethodDelta: config?.rubThbMethodDelta ?? 0.03,
      usdThbMethodDelta: config?.usdThbMethodDelta ?? -0.3,
    };
  }

  private getKycUrl() {
    return this.getMiniAppDeepLink("verification", "/verification");
  }

  private getMiniAppDeepLink(payload: string, fallbackRoute: string) {
    const botUsername =
      process.env.BOT_USERNAME || process.env.TELEGRAM_BOT_USERNAME;
    const appShortName = process.env.TELEGRAM_WEBAPP_SHORT_NAME;

    if (botUsername && appShortName) {
      return `https://t.me/${botUsername}/${appShortName}?startapp=${encodeURIComponent(payload)}`;
    }

    return `${this.getDefaultFrontendUrl()}${fallbackRoute}`;
  }

  private getDefaultFrontendUrl() {
    return (
      process.env.APP_URL ||
      process.env.FRONTEND_URL ||
      process.env.APP_FRONTEND_URL ||
      ""
    ).replace(/\/$/, "");
  }

  private normalizeTime(value: string | null | undefined, fallback: string) {
    const candidate = (value || "").trim();

    return /^([01]\d|2[0-3]):[0-5]\d$/.test(candidate) ? candidate : fallback;
  }

  private normalizeTimes(
    value: string[] | null | undefined,
    fallback: string[],
  ) {
    const items = Array.isArray(value) ? value : [];
    const times = items
      .map((item) => this.normalizeTime(item, ""))
      .filter(Boolean);

    return times.length ? [...new Set(times)].sort() : fallback;
  }

  private getDefaultExchangeWorkStartTime() {
    return process.env.EXCHANGE_WORK_START_TIME || "10:00";
  }

  private getDefaultExchangeWorkEndTime() {
    return process.env.EXCHANGE_WORK_END_TIME || "23:30";
  }

  private normalizeTimeZone(
    value: string | null | undefined,
    fallback: string,
  ) {
    const candidate = (value || "").trim();

    return /^UTC[+-](?:[0-9]|1[0-4])$/.test(candidate) ? candidate : fallback;
  }

  private getDefaultExchangeWorkTimeZone() {
    return process.env.EXCHANGE_WORK_TIME_ZONE || "UTC+7";
  }

  private getDefaultTelegramChannelUrl() {
    const configured =
      process.env.TELEGRAM_CHANNEL_URL || process.env.CHANNEL_LINK;

    if (configured) {
      return configured.startsWith("@")
        ? `https://t.me/${configured.slice(1)}`
        : configured;
    }

    return DEFAULT_TELEGRAM_CHANNEL_URL;
  }

  private getDefaultTelegramBotUrl() {
    const configured = process.env.TELEGRAM_BOT_URL;

    if (configured) {
      return this.normalizePublicUrl(configured);
    }

    const username =
      process.env.BOT_USERNAME || process.env.TELEGRAM_BOT_USERNAME || "";

    return username ? `https://t.me/${username.replace(/^@/, "")}` : null;
  }

  private getDefaultTelegramMiniAppUrl() {
    const configured = process.env.TELEGRAM_MINI_APP_URL;

    if (configured) {
      return this.normalizePublicUrl(configured);
    }

    const username =
      process.env.BOT_USERNAME || process.env.TELEGRAM_BOT_USERNAME || "";
    const appShortName = process.env.TELEGRAM_WEBAPP_SHORT_NAME || "";

    return username && appShortName
      ? `https://t.me/${username.replace(/^@/, "")}/${appShortName}?startapp`
      : null;
  }

  private getDefaultWhatsappUrl() {
    return this.normalizePublicUrl(process.env.WHATSAPP_URL);
  }

  private normalizePublicUrl(value: string | null | undefined) {
    const candidate = (value || "").trim();

    if (!candidate) {
      return null;
    }

    try {
      const url = new URL(candidate);

      return url.protocol === "https:" || url.protocol === "http:"
        ? url.toString()
        : null;
    } catch {
      return null;
    }
  }

  private getDefaultSupportContactUsername() {
    const configured =
      process.env.SUPPORT_CONTACT_USERNAME || process.env.SUPPORT_CONTACT;

    return this.normalizeTelegramUsername(
      configured || DEFAULT_SUPPORT_CONTACT_USERNAME,
    );
  }

  private normalizeTelegramUsername(value: string | null | undefined) {
    const candidate = (value || "").trim();

    if (!candidate) {
      return DEFAULT_SUPPORT_CONTACT_USERNAME;
    }

    const withoutUrl = candidate.replace(/^https?:\/\/t\.me\//i, "");
    const withoutAt = withoutUrl.replace(/^@/, "");

    if (!withoutAt) {
      return DEFAULT_SUPPORT_CONTACT_USERNAME;
    }

    return `@${withoutAt}`;
  }

  private getDefaultAboutUrl() {
    return (
      process.env.ABOUT_URL ||
      process.env.ABOUT_LINK_URL ||
      this.getDefaultTelegramChannelUrl() ||
      DEFAULT_ABOUT_URL
    );
  }

  private getDefaultAboutLabel() {
    return this.normalizeLabel(process.env.ABOUT_LABEL, DEFAULT_ABOUT_LABEL);
  }

  private normalizeLabel(value: string | null | undefined, fallback: string) {
    const candidate = (value || "").trim();

    return candidate || fallback;
  }

  private getDefaultTransactionMinCommission() {
    return this.normalizeTransactionMinCommission(
      process.env.TRANSACTION_MIN_COMMISSION,
    );
  }

  private normalizeTransactionMinCommission(value?: number | string | null) {
    const numericValue = Number(value || 0);

    if (!Number.isFinite(numericValue) || numericValue < 0) {
      return 0;
    }

    return numericValue;
  }

  private getDefaultAmlCheckCost() {
    return this.normalizeAmlCheckCost(process.env.AML_CHECK_COST);
  }

  private normalizeAmlCheckCost(value?: number | string | null) {
    const numericValue = Number(value || 0);

    if (!Number.isFinite(numericValue) || numericValue < 0) {
      return 0;
    }

    return numericValue;
  }

  private normalizeRubUsdtRateSource(value: string | null | undefined) {
    return normalizeRubUsdtRateSource(value); // ЦБ, Rapira, ABCEX
  }

  private normalizeRubPaymentProvider(value: string | null | undefined) {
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

  private normalizeRateUpdateSchedule(value: string | null | undefined) {
    const candidate = String(value || "")
      .trim()
      .toUpperCase();

    return candidate === "DAILY" || candidate === "HOURLY"
      ? candidate
      : "CUSTOM";
  }

  private normalizePercent(
    value: number | string | null | undefined,
    fallback: number,
  ) {
    const numericValue = Number(value);

    if (!Number.isFinite(numericValue) || numericValue < -100) {
      return fallback;
    }

    return numericValue;
  }

  private normalizeFiniteNumber(
    value: number | string | null | undefined,
    fallback: number,
  ) {
    const numericValue = Number(value);

    return Number.isFinite(numericValue) ? numericValue : fallback;
  }

  private normalizeBoolean(
    value: boolean | string | null | undefined,
    fallback: boolean,
  ) {
    if (typeof value === "boolean") return value;
    const normalized = String(value ?? "")
      .trim()
      .toLowerCase();

    if (["true", "1", "yes", "да", "on"].includes(normalized)) return true;
    if (["false", "0", "no", "нет", "off"].includes(normalized)) return false;

    return fallback;
  }

  async getAllWithdrawals(
    page: number,
    limit: number,
    filters?: {
      id?: string;
      userId?: string;
    },
  ) {
    const skip = (page - 1) * limit;

    const where = withdrawalsFilters(filters);

    const [withdrawals, total] = await Promise.all([
      this.prisma.withdraw.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
        include: { user: true },
      }),
      this.prisma.withdraw.count({ where }),
    ]);

    return {
      data: withdrawals,
      total,
      page,
      limit,
    };
  }

  async getWithdraw(withdrawId: string) {
    const withdraw = await this.prisma.withdraw.findFirst({
      where: { id: withdrawId },
      include: { user: true },
    });

    if (!withdraw) {
      throw new NotFoundException(`Withdraw with id ${withdrawId} not found`);
    }

    return withdraw;
  }

  async editWithdraw(
    withdrawId: string,
    dto: { status?: STATUS_EXCHANGE; txHash?: string },
  ) {
    const withdraw = await this.prisma.withdraw.findFirst({
      where: { id: withdrawId },
      include: { user: true },
    });

    if (!withdraw) {
      throw new NotFoundException(`Withdraw with id ${withdrawId} not found`);
    }

    const previousStatus = withdraw.status;
    let updatedWithdraw;
    if (
      dto.status === STATUS_EXCHANGE.OK &&
      withdraw.status !== STATUS_EXCHANGE.OK
    ) {
      if (withdraw.user.balance < withdraw.amount) {
        throw new BadRequestException("Недостаточно реферального баланса");
      }

      updatedWithdraw = await this.prisma.$transaction(async (tx) => {
        const updated = await tx.withdraw.update({
          where: { id: withdrawId },
          data: {
            status: dto.status,
            txHash: dto.txHash,
          },
          include: { user: true },
        });

        await tx.user.update({
          where: { id: withdraw.userId },
          data: {
            balance: { decrement: withdraw.amount },
          },
        });

        return updated;
      });
    } else {
      updatedWithdraw = await this.prisma.withdraw.update({
        where: { id: withdrawId },
        data: {
          status: dto.status,
          txHash: dto.txHash,
        },
        include: { user: true },
      });
    }

    if (dto.status && dto.status !== previousStatus) {
      let report: Buffer | undefined;
      const finalStatuses = new Set<STATUS_EXCHANGE>([
        STATUS_EXCHANGE.OK,
        STATUS_EXCHANGE.CANCELED,
        STATUS_EXCHANGE.ERROR_BANK,
        STATUS_EXCHANGE.REFUNDED,
        STATUS_EXCHANGE.ERROR_INIT,
      ]);
      if (finalStatuses.has(dto.status)) {
        report = await this.exportUserReferrals(withdraw.userId);
      }
      await this.notificationService?.withdrawalStatusChanged(
        updatedWithdraw,
        report,
      );
    }

    return updatedWithdraw;
  }

  private withoutPassword(admin: Admin) {
    const { password, ...adminWithoutPassword } = admin;

    return adminWithoutPassword;
  }

  private assertSuperAdminAccessCanBeAssigned(
    role: ADMIN_ROLES,
    hasSuperAdminAccess?: boolean,
  ) {
    if (hasSuperAdminAccess && role !== ADMIN_ROLES.ADMIN) {
      throw new BadRequestException(
        "Полные права супер-админа можно назначить только администратору",
      );
    }
  }
}
