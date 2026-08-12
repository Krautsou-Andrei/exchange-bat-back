import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from "@nestjs/common";
import {
  ROLE,
  START_VERIFY,
  STATUS_EXCHANGE,
  STATUS_USER,
  STATUS_VERIFY,
  STATUS_VERIFY_ADDRESS,
  STATUS_VERIFY_PASSPORT,
  User,
} from "@prisma/client";
import axios from "axios";

import { PrismaService } from "src/prisma/prisma.service";
import { generateApiHeadersCommon } from "src/shared/api/generate-headers";

import { CreateClientRequestDto } from "./dto/create-client.dto";
import { UploadService } from "src/upload/upload.service";
import {
  ClientResponseDto,
  ResponseUsers,
  verificationLevelDto,
  VerificationStateDto,
} from "./dto/response.dto";

import { sleep } from "src/shared/lib/sleep";
import { DEFAULT } from "src/shared/constants/default";
import { DownloadResponseDto } from "src/upload/dto/response.dto";
import { requestAltun } from "src/shared/api/request-altun";
import { startStatus } from "./lib/start-status";
import { generateReferralCode } from "src/shared/lib/generate-referral-code";
import { CreateUserDto } from "./dto/create-user.dto";
import { CreateWithdrawRequestDto } from "src/shared/dto/withdraw";
import { NotificationService } from "src/notification/notification.service";

@Injectable()
export class UserService {
  private apiUrlAltun = process.env.APP_URL_ALTUN || "";

  constructor(
    private readonly prisma: PrismaService,
    private readonly notification: NotificationService,
    private uploadService: UploadService,
  ) {
    if (process.env.ALTUN_VERIFICATION_POLLING_ENABLED === "true") {
      this.startCheckClient();
    }
  }

  async startCheckClient() {
    while (true) {
      try {
        await this.checkClient();
      } catch (error) {
        this.notification.errorApp(
          `Ошибка проверке статуса верификации: общая`,
        );
      }
      await sleep(1000 * 60 * 15);
    }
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

  private normalizePhone(phone: string) {
    const trimmedPhone = phone.trim();

    return trimmedPhone.startsWith("+") ? trimmedPhone : `+${trimmedPhone}`;
  }

  private async resolveInviterCode(inviterCode?: string) {
    if (!inviterCode) {
      return undefined;
    }

    const inviter = await this.prisma.user.findUnique({
      where: { referralCode: inviterCode },
    });

    if (inviter) {
      await this.notification.inviteReferral({ userIds: [inviter.id] });
      return inviterCode;
    }

    return undefined;
  }

  async createUser(dto: CreateUserDto): Promise<User> {
    const referralDefaults = await this.getReferralDefaultRates();
    const data: CreateUserDto = {
      ...dto,
      referralCode: dto.referralCode || generateReferralCode(),
      refLevel1: dto.refLevel1 ?? referralDefaults.refLevel1,
      refLevel2: dto.refLevel2 ?? referralDefaults.refLevel2,
      refTransaction: dto.refTransaction ?? referralDefaults.refTransaction,
    };

    return this.prisma.user.create({
      data,
    });
  }

  async findOrCreateByTelegram(
    telegramId: string,
    username?: string,
    inviterCode?: string,
    profile?: Partial<
      Pick<User, "firstName" | "lastName" | "photo" | "telegramLanguage">
    >,
  ): Promise<User> {
    let user = await this.prisma.user.findUnique({
      where: { telegramId },
    });

    if (!user) {
      const referralDefaults = await this.getReferralDefaultRates();
      const userData: CreateUserDto = {
        username,
        telegramId,
        ...(profile?.firstName ? { firstName: profile.firstName } : {}),
        ...(profile?.lastName ? { lastName: profile.lastName } : {}),
        ...(profile?.photo ? { photo: profile.photo } : {}),
        ...(profile?.telegramLanguage
          ? { telegramLanguage: profile.telegramLanguage }
          : {}),
        referralCode: generateReferralCode(),
        refLevel1: referralDefaults.refLevel1,
        refLevel2: referralDefaults.refLevel2,
        refTransaction: referralDefaults.refTransaction,
      };

      userData.inviterCode = await this.resolveInviterCode(inviterCode);
      user = await this.prisma.user.upsert({
        where: { telegramId },
        update: {},
        create: userData,
      });

      return user;
    }

    if (user && !user.referralCode) {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: { referralCode: generateReferralCode() },
      });
    }

    const profileUpdateData = {
      ...(username && username !== user.username ? { username } : {}),
      ...(profile?.firstName && profile.firstName !== user.firstName
        ? { firstName: profile.firstName }
        : {}),
      ...(profile?.lastName && profile.lastName !== user.lastName
        ? { lastName: profile.lastName }
        : {}),
      ...(profile?.photo && profile.photo !== user.photo
        ? { photo: profile.photo }
        : {}),
      ...(profile?.telegramLanguage &&
      profile.telegramLanguage !== user.telegramLanguage
        ? { telegramLanguage: profile.telegramLanguage }
        : {}),
    };

    if (Object.keys(profileUpdateData).length) {
      user = await this.prisma.user.update({
        where: { id: user.id },
        data: profileUpdateData,
      });
    }

    return user;
  }

  async findOrCreateByPhone(
    phone: string,
    inviterCode?: string,
    userData?: Partial<Pick<User, "username" | "firstName" | "lastName">>,
  ): Promise<User> {
    const normalizedPhone = this.normalizePhone(phone);

    const user = await this.prisma.user.findFirst({
      where: { phone: normalizedPhone },
    });

    if (user) {
      return user;
    }

    return this.createUser({
      phone: normalizedPhone,
      ...(userData?.username ? { username: userData.username } : {}),
      inviterCode: await this.resolveInviterCode(inviterCode),
      referralCode: generateReferralCode(),
    });
  }

  async findOrCreateUser(
    telegramId: string,
    username?: string,
    inviterCode?: string,
  ): Promise<User> {
    return this.findOrCreateByTelegram(telegramId, username, inviterCode);
  }

  async linkTelegramToUser(
    userId: string,
    telegramId: string,
    username?: string,
  ) {
    const existingTelegramUser = await this.prisma.user.findUnique({
      where: { telegramId },
    });

    if (existingTelegramUser && existingTelegramUser.id !== userId) {
      await this.prisma.user.update({
        where: { id: existingTelegramUser.id },
        data: {
          telegramId: null,
        },
      });
    }

    return this.prisma.user.update({
      where: { id: userId },
      data: {
        telegramId,
        ...(username ? { username } : {}),
      },
    });
  }

  async linkPhoneToUser(userId: string, phone: string) {
    const normalizedPhone = this.normalizePhone(phone);
    const existingPhoneUser = await this.prisma.user.findFirst({
      where: { phone: normalizedPhone },
    });

    if (existingPhoneUser && existingPhoneUser.id !== userId) {
      throw new BadRequestException("Phone is already linked to another user");
    }

    return this.prisma.user.update({
      where: { id: userId },
      data: {
        phone: normalizedPhone,
      },
    });
  }

  async getUserByPhone(phone: string): Promise<User> {
    const normalizedPhone = this.normalizePhone(phone);

    const user = await this.prisma.user.findFirst({
      where: { phone: normalizedPhone },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    return user;
  }

  async getAllUsers(page: number, limit: number): Promise<ResponseUsers> {
    const skip = (page - 1) * limit;

    const [users, total] = await Promise.all([
      this.prisma.user.findMany({
        skip,
        take: limit,
      }),
      this.prisma.user.count({}),
    ]);

    return {
      data: users,
      total,
      page,
      limit,
    };
  }

  async getUserById(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        referralPayments: { orderBy: { createdAt: "desc" }, take: 2 },
        WithdrawalRequest: {
          where: { status: STATUS_EXCHANGE.OK },
          orderBy: { createdAt: "desc" },
          take: 2,
        },
      },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    const [countReferrals, referralSumm] = await Promise.all([
      this.prisma.user.count({
        where: { inviterCode: user.referralCode },
      }),
      this.prisma.referral_Payment.aggregate({
        _sum: {
          amount: true,
        },
        where: {
          userId,
        },
      }),
    ]);

    const totalAmount = referralSumm._sum.amount || 0;

    return {
      ...user,
      ...{ withdrawals: user.WithdrawalRequest },
      ...{ countReferrals },
      ...{ referralTotalAmount: totalAmount },
    };
  }

  async getAuthUserById(userId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    return user;
  }

  async getUserReferralPayments(user: User, page: number, limit: number) {
    const skip = (page - 1) * limit;

    const where = { userId: user.id };

    const [referralPayments, total] = await Promise.all([
      this.prisma.referral_Payment.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.referral_Payment.count({ where }),
    ]);

    return {
      data: referralPayments,
      meta: {
        total,
        page,
        limit,
      },
    };
  }

  async getUserReferralWithdrawals(user: User, page: number, limit: number) {
    const skip = (page - 1) * limit;

    const where = { userId: user.id, status: STATUS_EXCHANGE.OK };

    const [withdrawals, total] = await Promise.all([
      this.prisma.withdraw.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: "desc" },
      }),
      this.prisma.withdraw.count({ where }),
    ]);

    return {
      data: withdrawals,
      meta: {
        total,
        page,
        limit,
      },
    };
  }

  async getUserByTelegramId(telegramId: string): Promise<User> {
    const user = await this.prisma.user.findUnique({
      where: { telegramId },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    return user;
  }

  async getUserByAccountId(accountId: string): Promise<User> {
    const user = await this.prisma.user.findFirst({
      where: { accountId },
    });

    if (!user) {
      throw new NotFoundException("User not found");
    }

    return user;
  }

  async getClientAltun(phone: string) {
    const url = `${this.apiUrlAltun}/client/${phone}/`;
    const response = await requestAltun<ClientResponseDto>(url);

    return { data: response.data };
  }

  async createClient(
    user: User,
    dto: CreateClientRequestDto,
    files: Array<Express.Multer.File>,
  ) {
    try {
      if (!files || files.length === 0) {
        throw new BadRequestException("No files uploaded");
      }

      this.notification.verifyStatus(START_VERIFY.START, user);

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          startVerify: START_VERIFY.START,
          error: null,
          isExamplePassport: dto.isExamplePassport,
          isExampleRegister: dto.isExampleRegister,
          isExampleSelfy: dto.isExampleSelfy,
        },
      });

      const uploadResults = await Promise.all(
        files.map(
          async (file) =>
            await this.uploadService.getPresignedUrl({
              content_type: file.mimetype,
            }),
        ),
      );

      const uploadFiles = await Promise.all(
        files.map(
          async (file, index) =>
            await this.uploadService.uploadFile(
              uploadResults[index].upload_url,
              file.buffer,
              file.mimetype,
            ),
        ),
      );

      const downloadFiles = uploadResults.map(
        async (file) => await this.uploadService.getUpload(file.file_key),
      );

      const maxRetries = DEFAULT.MAX_RETRIES;
      const interval = 3 * 60 * 1000;

      let resultDownloadFiles: DownloadResponseDto[] = [];

      for (let attempt = 0; attempt <= maxRetries; attempt++) {
        resultDownloadFiles = await Promise.all(downloadFiles);

        const allExists = resultDownloadFiles.every((file) => file.exists);

        if (allExists) {
          break;
        }

        if (attempt < maxRetries) {
          await sleep(interval);
        } else {
          throw new BadRequestException(
            "Cannot create client: files do not exist after 3 attempts",
          );
        }
      }

      const uploadUrlPassport = resultDownloadFiles[0]?.download_url || "";
      const uploadUrlAddress = resultDownloadFiles[1]?.download_url || "";
      const uploadUrlSelfie = resultDownloadFiles[2]?.download_url || "";

      const requesCreateClient = JSON.stringify({
        phone: dto.phone,
        identity: {
          passport_type: dto.passport_type || "ru",
          selfie_url: uploadUrlSelfie,
          document_url: uploadUrlPassport,
          address_url: uploadUrlAddress,
          address: dto.address,
        },
      });

      const url = `${this.apiUrlAltun}/client/`;

      const headers = {
        ...generateApiHeadersCommon(url, requesCreateClient),
        "Content-Type": "application/json",
      };

      const response = await axios.post<ClientResponseDto>(
        url,
        requesCreateClient,
        { headers },
      );

      if (response.data && response.status === 200) {
        this.updateClient(user, response.data, true);
      }

      return { data: response.data };
    } catch (error) {
      this.notification.verifyStatus(START_VERIFY.FAILED, user, {
        userIds: [user.id],
      });

      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          startVerify: START_VERIFY.FAILED,

          verify: STATUS_VERIFY.NOT,
          verifyPassport: STATUS_VERIFY_PASSPORT.FAILED,
          verifyAddress: STATUS_VERIFY_PASSPORT.FAILED,
          error: `Bad Request`,
        },
      });
    }
  }

  async checkClient() {
    const users = await this.prisma.user.findMany({
      where: {
        OR: [
          { startVerify: START_VERIFY.PROCESSING },
          { startVerify: START_VERIFY.START },
        ],
      },
    });

    const userPromises = users.map(async (user) => {
      if (!user.phone) return Promise.resolve(null);

      const url = `${this.apiUrlAltun}/client/${user.phone}/`;
      const headers = {
        ...generateApiHeadersCommon(url, ""),
        "Content-Type": "application/json",
      };

      try {
        const response = await axios.get<ClientResponseDto>(url, { headers });
        if (response.data && response.status === 200) {
          await this.updateClient(user, response.data);
        }

        return response.data;
      } catch (error) {
        const currentTime = new Date().toLocaleString();
        console.error(`Error fetching data for user ${user.phone}:`, error);
        this.notification.errorApp(
          `Ошибка при получении данных для пользователя ${user.phone} при проверке статуса верификации в ${currentTime} `,
        );
        return null;
      }
    });

    await Promise.all(userPromises);
  }

  async updateClient(user: User, response: ClientResponseDto, start?: boolean) {
    const combinedArrayVerifyPhones = Array.from(
      new Set([...user.verifyPhones, ...(response.verified_phones || [])]),
    );

    const verifyStatus = startStatus(
      response.passport_state
        ? VerificationStateDto[response.passport_state]
        : STATUS_VERIFY_PASSPORT.NOT_UPLOADED,
      response.address_state
        ? VerificationStateDto[response.address_state]
        : STATUS_VERIFY_ADDRESS.NOT_UPLOADED,
      response.identification_level || 0,
    );

    if (
      user.startVerify !== verifyStatus &&
      (verifyStatus === START_VERIFY.SUCCESS ||
        verifyStatus === START_VERIFY.FAILED)
    ) {
      this.notification.verifyStatus(verifyStatus, user, {
        userIds: [user.id],
      });
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        phone: response.phone,
        accountId: response.account_number,
        status: response.is_blocked ? STATUS_USER.BLOCKED : STATUS_USER.ACTIVE,
        startVerify: start ? START_VERIFY.PROCESSING : verifyStatus,
        verify: response.identification_level
          ? verificationLevelDto[response.identification_level]
          : STATUS_VERIFY.NOT,
        verifyPassport: response.passport_state
          ? VerificationStateDto[response.passport_state]
          : STATUS_VERIFY_PASSPORT.NOT_UPLOADED,
        verifyAddress: response.address_state
          ? VerificationStateDto[response.address_state]
          : STATUS_VERIFY_ADDRESS.NOT_UPLOADED,
        verifyPhones: combinedArrayVerifyPhones,
        error: response.identification_error || null,
      },
    });
  }

  async createWithdrawCrypto(userId: string, dto: CreateWithdrawRequestDto) {
    const user = await this.getUserById(userId);

    if (user.balance < DEFAULT.MIN_WITHDRAW_USDT || user.balance < dto.amount) {
      throw new BadRequestException({
        success: false,
        message: `Минимальный вывод ${DEFAULT.MIN_WITHDRAW_USDT} USDT или запрашиваемая сумма больше баланса`,
      });
    }

    const withdraw = await this.prisma.withdraw.create({
      data: {
        userId: user.id,
        wallet_to: dto.wallet,
        type: ROLE.USER,
        amount: dto.amount,
      },
    });

    return { data: withdraw };
  }
}
