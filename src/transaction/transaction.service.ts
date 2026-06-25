import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import { STATUS_EXCHANGE, TRANSACTIONS_TYPE } from "@prisma/client";
import { randomUUID } from "crypto";
import { NotificationService } from "src/notification/notification.service";
import { PrismaService } from "src/prisma/prisma.service";
import { ReferralService } from "src/referral/referral.service";

import {
  CreateTransactionDto,
  GetTransactionHistoryDto,
  UpdateTransactionDto,
} from "./dto/transaction.dto";

@Injectable()
export class TransactionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly notification: NotificationService,
    private readonly referralService: ReferralService,
  ) {}

  async findMyHistory(userId: string, query: GetTransactionHistoryDto) {
    const page = this.normalizePaginationValue(query.page, 1);
    const limit = this.normalizePaginationValue(query.limit, 10);
    const skip = (page - 1) * limit;
    const where = { userId };

    const [data, total] = await Promise.all([
      this.prisma.transaction.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.transaction.count({ where }),
    ]);

    return {
      data,
      meta: {
        total,
        page,
        limit,
      },
    };
  }

  async findMyOne(userId: string, id: string) {
    const transaction = await this.prisma.transaction.findFirst({
      where: { id, userId },
    });

    if (!transaction) {
      throw new NotFoundException("Transaction was not found");
    }

    return { data: transaction };
  }

  async create(userId: string, dto: CreateTransactionDto) {
    const transactionId = randomUUID();
    const [user, minCommission] = await Promise.all([
      this.prisma.user.findUnique({
        where: { id: userId },
      }),
      this.getTransactionMinCommission(),
    ]);

    if (!user) {
      throw new BadRequestException("User not found");
    }

    const commission = Math.max(this.normalizeCommission(dto.commission), minCommission);

    const createdTransaction = await this.prisma.transaction.create({
      data: {
        id: transactionId,
        userId,
        type: dto.type || TRANSACTIONS_TYPE.WALLET_TO_WALLET,
        currency_from: dto.fromCurrency,
        currency_to: dto.toCurrency,
        amount: dto.amount,
        commission,
        wallet_from: dto.walletFrom,
        wallet_to: dto.walletTo,
        address_to: dto.addressTo,
        status: STATUS_EXCHANGE.IN_PROGRESS,
      },
    });

    const workingHoursStatus = await this.notification.getWorkingHoursStatus(
      user.telegramLanguage,
    );

    await this.notification
      .transactionCreated(createdTransaction, user)
      .catch((error) => {
        console.error("Failed to send transaction notification", error);
      });

    return {
      data: createdTransaction,
      offHoursMessage: workingHoursStatus.isOffHours
        ? workingHoursStatus.message
        : null,
    };
  }

  async update(
    userId: string,
    transactionId: string,
    dto: UpdateTransactionDto,
  ) {
    const transaction = await this.prisma.transaction.findFirst({
      where: { id: transactionId, userId },
    });

    if (!transaction) {
      throw new NotFoundException("Transaction not found");
    }

    const updated = await this.prisma.transaction.update({
      where: { id: transactionId },
      data: {
        type: dto.type,
        currency_from: dto.currency_from,
        currency_to: dto.currency_to,
        amount: dto.amount,
        commission: dto.commission,
        wallet_from: dto.wallet_from,
        wallet_to: dto.wallet_to,
        address_to: dto.address_to,
        status: dto.status,
      },
    });

    if (
      transaction.status !== STATUS_EXCHANGE.OK &&
      updated.status === STATUS_EXCHANGE.OK
    ) {
      await this.referralService.processTransactionReferralPayment(updated);
    }

    return { data: updated };
  }

  async delete(userId: string, transactionId: string) {
    const transaction = await this.prisma.transaction.findFirst({
      where: { id: transactionId, userId },
    });

    if (!transaction) {
      throw new NotFoundException("Transaction not found");
    }

    await this.prisma.transaction.delete({
      where: { id: transactionId },
    });

    return { message: "Transaction deleted successfully" };
  }

  private normalizePaginationValue(
    value: number | undefined,
    fallback: number,
  ) {
    const numberValue = Number(value);

    if (!Number.isFinite(numberValue) || numberValue <= 0) {
      return fallback;
    }

    return Math.floor(numberValue);
  }

  private async getTransactionMinCommission() {
    const config = await this.prisma.diditConfig
      .findUnique({
        where: { id: "default" },
        select: { transactionMinCommission: true },
      })
      .catch(() => null);
    const minCommission = Number(
      config?.transactionMinCommission ||
        process.env.TRANSACTION_MIN_COMMISSION ||
        0,
    );

    return Number.isFinite(minCommission) && minCommission > 0
      ? minCommission
      : 0;
  }

  private normalizeCommission(value: number | undefined) {
    const commission = Number(value || 0);

    return Number.isFinite(commission) && commission > 0 ? commission : 0;
  }

  async findAllAdmin(page: number, limit: number, filter?: any) {
    const skip = (page - 1) * limit;
    const where = {
      ...(filter?.id ? { id: { contains: filter.id } } : {}),
      ...(filter?.userId ? { userId: { contains: filter.userId } } : {}),
      ...(filter?.type ? { type: filter.type } : {}),
      ...((filter?.telegramId || filter?.username)
        ? {
            user: {
              ...(filter.telegramId
                ? { telegramId: { contains: filter.telegramId } }
                : {}),
              ...(filter.username
                ? {
                    username: {
                      contains: filter.username,
                      mode: "insensitive" as const,
                    },
                  }
                : {}),
            },
          }
        : {}),
    };

    const [data, total] = await Promise.all([
      this.prisma.transaction.findMany({
        where,
        skip,
        take: limit,
        include: {
          user: true,
        },
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.transaction.count({ where }),
    ]);

    const transformedData = data.map((transaction) => ({
      ...transaction,
      username: transaction.user?.username,
      telegramId: transaction.user?.telegramId,
    }));

    return {
      data: transformedData,
      meta: { total, page, limit },
    };
  }
  async findOneAdmin(transactionId: string) {
    const transaction = await this.prisma.transaction.findUnique({
      where: {
        id: transactionId,
      },
      include: {
        user: true,
      },
    });
    if (!transaction) {
      throw new NotFoundException("Transaction not found");
    }
    return {
      ...transaction,
      username: transaction.user?.username,
      telegramId: transaction.user?.telegramId,
    };
  }

  async updateAdmin(transactionId: string, dto: UpdateTransactionDto) {
    const exists = await this.prisma.transaction.findUnique({
      where: { id: transactionId },
    });
    if (!exists) {
      throw new NotFoundException("Transaction not found");
    }

    if (
      exists.status === STATUS_EXCHANGE.OK &&
      dto.status &&
      dto.status !== STATUS_EXCHANGE.OK
    ) {
      throw new BadRequestException("Completed transaction status cannot be changed");
    }

    const updated = await this.prisma.transaction.update({
      where: { id: transactionId },
      data: {
        type: dto.type,
        currency_from: dto.currency_from,
        currency_to: dto.currency_to,
        amount: dto.amount,
        commission: dto.commission,
        wallet_from: dto.wallet_from,
        wallet_to: dto.wallet_to,
        address_to: dto.address_to,
        status: dto.status,
      },
    });

    if (
      exists.status !== STATUS_EXCHANGE.OK &&
      updated.status === STATUS_EXCHANGE.OK
    ) {
      await this.referralService.processTransactionReferralPayment(updated);
    }

    return updated;
  }

  async copyAdmin(transactionId: string) {
    const transaction = await this.prisma.transaction.findUnique({
      where: { id: transactionId },
      include: { user: true },
    });

    if (!transaction) {
      throw new NotFoundException("Transaction not found");
    }

    if (transaction.status !== STATUS_EXCHANGE.OK) {
      throw new BadRequestException("Only completed transaction can be copied");
    }

    const createdTransaction = await this.prisma.transaction.create({
      data: {
        id: randomUUID(),
        userId: transaction.userId,
        type: transaction.type,
        currency_from: transaction.currency_from,
        currency_to: transaction.currency_to,
        amount: transaction.amount,
        commission: transaction.commission,
        wallet_from: transaction.wallet_from,
        wallet_to: transaction.wallet_to,
        address_to: transaction.address_to,
        status: STATUS_EXCHANGE.IN_PROGRESS,
      },
    });

    await this.notification
      .transactionCreated(createdTransaction, transaction.user)
      .catch((error) => {
        console.error("Failed to send copied transaction notification", error);
      });

    return createdTransaction;
  }

  async deleteAdmin(transactionId: string) {
    const exists = await this.prisma.transaction.findUnique({
      where: { id: transactionId },
    });
    if (!exists) {
      throw new NotFoundException("Transaction not found");
    }

    await this.prisma.transaction.delete({
      where: { id: transactionId },
    });
    return { message: "Transaction deleted successfully" };
  }
}
