import {
  BadRequestException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import {
  Admin,
  ADMIN_ROLES,
  PhoneAuthCodeStatus,
  TelegramAuthSessionStatus,
  User,
} from "@prisma/client";
import { parse, validate } from "@telegram-apps/init-data-node";
import { PrismaService } from "src/prisma/prisma.service";
import { randomInt, randomUUID } from "crypto";
import axios from "axios";

import * as argon2 from "argon2";

import { AdminService } from "src/admin/admin.service";
import { ROLE } from "src/shared/types/roles";
import { UserService } from "src/user/user.service";
import { LoginAdminDto } from "./dto/loginAdmin.dto";
import { NotificationService } from "src/notification/notification.service";

const ADMIN_TELEGRAM_AUTH_REF_CODE = "__admin_auth__";

@Injectable()
export class AuthService {
  private readonly telegramAuthExpiresInMs = 1000 * 60 * 10;
  private readonly phoneCodeExpiresInMs = 1000 * 60 * 5;
  private readonly phoneCodeMaxAttempts = 5;
  private readonly jwtExpiresInSeconds = 60 * 60 * 24;

  constructor(
    private readonly prisma: PrismaService,
    private readonly userService: UserService,
    private readonly adminService: AdminService,
    private readonly jwtService: JwtService,
    private readonly notification: NotificationService,
  ) {}

  private buildTelegramBotUrl(authToken: string) {
    const botUsername =
      process.env.BOT_USERNAME || process.env.TELEGRAM_BOT_USERNAME;

    if (!botUsername) {
      this.notification.errorApp("BOT_USERNAME не определен в env.");
      throw new BadRequestException("BOT_USERNAME is not defined.");
    }

    return `https://t.me/${botUsername.replace(/^@/, "")}?start=login_${authToken}`;
  }

  private buildTelegramAppCallbackUrl(authToken: string) {
    const appDeepLink = process.env.APP_DEEP_LINK || "kasha://auth/callback";
    const separator = appDeepLink.includes("?") ? "&" : "?";

    return `${appDeepLink}${separator}authToken=${authToken}`;
  }

  private getSuperAdminTelegramId() {
    return process.env.SUPER_ADMIN_TELEGRAM_ID || "1718587413";
  }

  isSuperAdminTelegramId(telegramId?: string) {
    return Boolean(telegramId && telegramId === this.getSuperAdminTelegramId());
  }

  private assertSuperAdminTelegramId(telegramId?: string) {
    if (!this.isSuperAdminTelegramId(telegramId)) {
      throw new UnauthorizedException("Only super admin can access admin app");
    }
  }

  private async findAdminByTelegramId(telegramId?: string) {
    if (!telegramId) {
      return null;
    }

    return this.prisma.admin.findUnique({
      where: { telegramId },
    });
  }

  async getAdminRoleByTelegramId(telegramId?: string) {
    if (this.isSuperAdminTelegramId(telegramId)) {
      return ADMIN_ROLES.SUPER_ADMIN;
    }

    const admin = await this.findAdminByTelegramId(telegramId);

    return admin ? this.getEffectiveAdminRole(admin) : null;
  }

  async canAccessAdminByTelegramId(telegramId?: string) {
    if (this.isSuperAdminTelegramId(telegramId)) {
      return true;
    }

    return Boolean(await this.findAdminByTelegramId(telegramId));
  }

  private async upsertTelegramSuperAdmin(params: {
    telegramId: string;
    username?: string;
    phone?: string;
  }) {
    const username = `telegram_${params.telegramId}`;
    const password = await argon2.hash(randomUUID());

    return this.prisma.admin.upsert({
      where: { telegramId: params.telegramId },
      create: {
        username,
        password,
        telegramId: params.telegramId,
        phone: params.phone,
        role: ADMIN_ROLES.SUPER_ADMIN,
      },
      update: {
        ...(params.phone ? { phone: params.phone } : {}),
        role: ADMIN_ROLES.SUPER_ADMIN,
      },
    });
  }

  private async buildAuthResponse(
    user: User | Omit<Admin, "password">,
    payload: {
      id: string;
      role: string;
    },
  ) {
    const accessToken = await this.jwtService.signAsync(payload);

    return {
      user,
      token: accessToken,
      accessToken,
      tokenType: "Bearer" as const,
      expiresIn: this.jwtExpiresInSeconds,
    };
  }

  private normalizePhone(phone: string) {
    const trimmedPhone = phone.trim();

    return trimmedPhone.startsWith("+") ? trimmedPhone : `+${trimmedPhone}`;
  }

  private buildPhoneMessage(code: string) {
    const template =
      process.env.SMS_PROVIDER_MESSAGE_TEMPLATE ||
      "Your verification code is {{CODE}}";

    return template.replaceAll("{{CODE}}", code);
  }

  private async sendPhoneCode(phone: string, code: string) {
    const provider = process.env.SMS_PROVIDER?.trim();
    const isProduction = process.env.NODE_ENV === "production";

    if (!provider) {
      if (isProduction) {
        await this.notification.errorApp(
          "SMS_PROVIDER is not configured in production.",
        );
        throw new Error("SMS_PROVIDER is not configured.");
      }

      console.log(
        `[phone-auth] SMS provider is not configured. OTP for ${phone}: ${code}`,
      );
      return;
    }

    const smsProviderUrl = process.env.SMS_PROVIDER_URL?.trim();

    if (!smsProviderUrl) {
      await this.notification.errorApp("SMS_PROVIDER_URL is not configured.");
      throw new Error("SMS_PROVIDER_URL is not configured.");
    }

    const token = process.env.SMS_PROVIDER_TOKEN?.trim();
    const tokenHeader = process.env.SMS_PROVIDER_TOKEN_HEADER?.trim();
    const sender = process.env.SMS_PROVIDER_SENDER?.trim();
    const timeoutMs = Number(process.env.SMS_PROVIDER_TIMEOUT_MS || 10000);
    const message = this.buildPhoneMessage(code);

    try {
      await axios.post(
        smsProviderUrl,
        {
          phone,
          to: phone,
          code,
          message,
          provider,
          ...(sender ? { sender, from: sender } : {}),
        },
        {
          timeout: Number.isFinite(timeoutMs) ? timeoutMs : 10000,
          headers: {
            "Content-Type": "application/json",
            ...(token
              ? tokenHeader
                ? { [tokenHeader]: token }
                : { Authorization: `Bearer ${token}` }
              : {}),
          },
        },
      );
    } catch (error) {
      console.error("[phone-auth] SMS send failed:", error);
      await this.notification.errorApp(
        `Failed to send phone auth code to ${phone}.`,
      );
      throw new BadRequestException("Failed to send phone auth code");
    }
  }

  private async getActiveTelegramAuthSession(token: string) {
    const session = await this.prisma.telegramAuthSession.findUnique({
      where: { token },
    });

    if (!session) {
      throw new NotFoundException("Telegram auth session not found");
    }

    if (session.expiresAt.getTime() <= Date.now()) {
      await this.prisma.telegramAuthSession.update({
        where: { id: session.id },
        data: {
          status: TelegramAuthSessionStatus.EXPIRED,
        },
      });

      throw new UnauthorizedException("Telegram auth session expired");
    }

    return session;
  }

  private async findPendingPhoneCode(phone: string) {
    const normalizedPhone = this.normalizePhone(phone);
    const authCode = await this.prisma.phoneAuthCode.findFirst({
      where: {
        phone: normalizedPhone,
        status: PhoneAuthCodeStatus.PENDING,
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    if (!authCode) {
      throw new NotFoundException("Phone auth code not found");
    }

    if (authCode.expiresAt.getTime() <= Date.now()) {
      await this.prisma.phoneAuthCode.update({
        where: { id: authCode.id },
        data: {
          status: PhoneAuthCodeStatus.EXPIRED,
        },
      });

      throw new UnauthorizedException("Phone auth code expired");
    }

    if (authCode.attempts >= this.phoneCodeMaxAttempts) {
      await this.prisma.phoneAuthCode.update({
        where: { id: authCode.id },
        data: {
          status: PhoneAuthCodeStatus.CANCELED,
        },
      });

      throw new UnauthorizedException("Phone auth code attempts exceeded");
    }

    return authCode;
  }

  async startPhoneAuth(phone: string, refCode?: string) {
    if (!phone) {
      throw new BadRequestException("Phone required");
    }

    const normalizedPhone = this.normalizePhone(phone);
    const user = await this.prisma.user.findFirst({
      where: { phone: normalizedPhone },
      select: { id: true },
    });

    const code = randomInt(100000, 1000000).toString();
    const codeHash = await argon2.hash(code);
    const expiresAt = new Date(Date.now() + this.phoneCodeExpiresInMs);

    await this.prisma.phoneAuthCode.updateMany({
      where: {
        phone: normalizedPhone,
        status: PhoneAuthCodeStatus.PENDING,
      },
      data: {
        status: PhoneAuthCodeStatus.CANCELED,
      },
    });

    const createdAuthCode = await this.prisma.phoneAuthCode.create({
      data: {
        userId: user?.id,
        phone: normalizedPhone,
        refCode,
        codeHash,
        expiresAt,
      },
    });

    try {
      await this.sendPhoneCode(normalizedPhone, code);
    } catch (error) {
      await this.prisma.phoneAuthCode.update({
        where: { id: createdAuthCode.id },
        data: {
          status: PhoneAuthCodeStatus.CANCELED,
        },
      });
      throw error;
    }

    return {
      success: true,
      message: "Phone auth code sent",
      phone: normalizedPhone,
      expiresAt,
      retryAfterSeconds: 60,
      ...(process.env.NODE_ENV !== "production" ? { devCode: code } : {}),
      ...(refCode ? { refCode } : {}),
    };
  }

  async verifyPhoneAuth(params: {
    phone: string;
    code?: string;
    refCode?: string;
  }) {
    if (!params.phone) {
      throw new BadRequestException("Phore required");
    }
    if (!params.code) {
      throw new BadRequestException("Code required");
    }
    const normalizedPhone = this.normalizePhone(params.phone);
    const authCode = await this.findPendingPhoneCode(normalizedPhone);
    const isCodeValid = await argon2.verify(authCode.codeHash, params.code);

    if (!isCodeValid) {
      await this.prisma.phoneAuthCode.update({
        where: { id: authCode.id },
        data: {
          attempts: {
            increment: 1,
          },
        },
      });

      throw new BadRequestException("Invalid phone auth code");
    }

    const user = authCode.userId
      ? await this.userService.getUserById(authCode.userId).catch(() => null)
      : null;

    const resolvedUser =
      user ||
      (await this.userService.findOrCreateByPhone(
        normalizedPhone,
        params.refCode || authCode.refCode || undefined,
      ));

    await this.userService.linkPhoneToUser(resolvedUser.id, normalizedPhone);

    await this.prisma.phoneAuthCode.update({
      where: { id: authCode.id },
      data: {
        status: PhoneAuthCodeStatus.VERIFIED,
        userId: resolvedUser.id,
      },
    });

    return this.buildAuthResponse(
      await this.userService.getUserById(resolvedUser.id),
      {
        id: resolvedUser.id,
        role: ROLE.USER,
      },
    );
  }

  async loginAdmin(dto: LoginAdminDto) {
    const admin = await this.prisma.admin.findUnique({
      where: {
        username: dto.username,
      },
    });
    if (!admin) {
      this.notification.errorApp("Админ не найден.");
      throw new NotFoundException("Админ не найден.");
    }

    const isPasswordValid = await argon2.verify(admin.password, dto.password);
    if (!isPasswordValid) {
      this.notification.errorApp("Неверный пароль.");
      throw new UnauthorizedException("Неверный пароль.");
    }

    const { password, ...adminWithoutPassword } = admin;
    return this.buildAuthResponse(adminWithoutPassword, {
      id: admin.id,
      role: this.getEffectiveAdminRole(admin),
    });
  }

  async loginAdminByTelegramInitData(initData: string) {
    const botToken = process.env.BOT_TOKEN;

    if (!botToken) {
      this.notification.errorApp("BOT_TOKEN не определен в env.");
      throw new Error("BOT_TOKEN is not defined.");
    }

    validate(initData, botToken, {
      expiresIn: 60 * 60 * 24,
    });

    const parsedData = parse(initData);
    const telegramId = parsedData.user?.id?.toString();

    const admin = this.isSuperAdminTelegramId(telegramId)
      ? await this.upsertTelegramSuperAdmin({
          telegramId: telegramId!,
          username: parsedData.user?.username,
        })
      : await this.findAdminByTelegramId(telegramId);

    if (!admin) {
      throw new UnauthorizedException("Only admins can access admin app");
    }

    const { password, ...adminWithoutPassword } = admin;

    return this.buildAuthResponse(adminWithoutPassword, {
      id: admin.id,
      role: this.getEffectiveAdminRole(admin),
    });
  }

  async login(initData: string, refCode?: string) {
    const botToken = process.env.BOT_TOKEN;

    if (!botToken) {
      this.notification.errorApp("BOT_TOKEN не определен в env.");
      throw new Error("BOT_TOKEN is not defined.");
    }

    try {
      validate(initData, botToken, {
        expiresIn: 60 * 60 * 24,
      });

      const parsedData = parse(initData);

      if (!parsedData.user || !parsedData.user.id) {
        this.notification.errorApp(
          "В функции initData отсутствуют данные пользователя.",
        );
        throw new Error("User data is missing in initData.");
      }

      const user = await this.userService.findOrCreateByTelegram(
        parsedData.user.id.toString(),
        this.optionalString(parsedData.user.username),
        refCode,
        {
          firstName: this.optionalString(parsedData.user.firstName),
          lastName: this.optionalString(parsedData.user.lastName),
          photo: this.optionalString(parsedData.user.photoUrl),
          telegramLanguage: this.normalizeTelegramLanguage(
            parsedData.user.languageCode,
          ),
        },
      );

      return this.buildAuthResponse(user, {
        id: user.id,
        role: ROLE.USER,
      });
    } catch (e) {
      console.error("Ошибка при логине:", e);
      this.notification.errorApp(
        e instanceof Error ? e.message : "Ошибка при логине.",
      );
      throw new BadRequestException(
        e instanceof Error ? e.message : "Login failed. Please try again.",
      );
    }
  }

  async startTelegramAuth(refCode?: string) {
    const authToken = randomUUID().replace(/-/g, "");
    const expiresAt = new Date(Date.now() + this.telegramAuthExpiresInMs);

    await this.prisma.telegramAuthSession.create({
      data: {
        token: authToken,
        refCode,
        expiresAt,
      },
    });

    return {
      success: true,
      message: "Telegram auth session created",
      authToken,
      botUrl: this.buildTelegramBotUrl(authToken),
      expiresAt,
    };
  }

  async startAdminTelegramAuth() {
    const authToken = randomUUID().replace(/-/g, "");
    const expiresAt = new Date(Date.now() + this.telegramAuthExpiresInMs);

    await this.prisma.telegramAuthSession.create({
      data: {
        token: authToken,
        refCode: ADMIN_TELEGRAM_AUTH_REF_CODE,
        expiresAt,
      },
    });

    return {
      success: true,
      message: "Admin Telegram auth session created",
      authToken,
      botUrl: this.buildTelegramBotUrl(authToken),
      expiresAt,
    };
  }

  async attachTelegramUserToAuthSession(
    authToken: string,
    telegramId: string,
    username?: string,
  ) {
    const session = await this.getActiveTelegramAuthSession(authToken);

    if (session.status !== TelegramAuthSessionStatus.PENDING) {
      throw new BadRequestException("Telegram auth session is not pending");
    }

    const refCode =
      session.refCode === ADMIN_TELEGRAM_AUTH_REF_CODE
        ? undefined
        : session.refCode || undefined;
    const user = await this.userService.findOrCreateByTelegram(
      telegramId,
      username,
      refCode,
    );

    return this.prisma.telegramAuthSession.update({
      where: { id: session.id },
      data: {
        userId: user.id,
        telegramId,
      },
    });
  }

  async isAdminTelegramAuthSession(authToken: string) {
    const session = await this.prisma.telegramAuthSession.findUnique({
      where: { token: authToken },
      select: { refCode: true },
    });

    return session?.refCode === ADMIN_TELEGRAM_AUTH_REF_CODE;
  }

  async completeTelegramAuth(
    telegramId: string,
    phone: string,
    username?: string,
  ) {
    const session = await this.prisma.telegramAuthSession.findFirst({
      where: {
        telegramId,
        status: TelegramAuthSessionStatus.PENDING,
        expiresAt: {
          gt: new Date(),
        },
      },
      orderBy: {
        createdAt: "desc",
      },
    });

    if (!session) {
      throw new NotFoundException("Pending Telegram auth session not found");
    }

    const normalizedPhone = this.normalizePhone(phone);
    const telegramUser = session.userId
      ? await this.userService.getUserById(session.userId).catch(() => null)
      : await this.prisma.user.findUnique({ where: { telegramId } });
    const phoneUser = await this.prisma.user.findFirst({
      where: { phone: normalizedPhone },
    });

    const targetUser = phoneUser || telegramUser;

    if (!targetUser) {
      throw new NotFoundException("User for Telegram auth was not found");
    }

    await this.userService.linkTelegramToUser(
      targetUser.id,
      telegramId,
      username,
    );
    await this.userService.linkPhoneToUser(targetUser.id, normalizedPhone);

    const updatedSession = await this.prisma.telegramAuthSession.update({
      where: { id: session.id },
      data: {
        userId: targetUser.id,
        phone: normalizedPhone,
        status: TelegramAuthSessionStatus.COMPLETED,
      },
    });

    return {
      ...updatedSession,
      callbackUrl: this.buildTelegramAppCallbackUrl(updatedSession.token),
    };
  }

  async exchangeTelegramAuth(authToken: string) {
    const session = await this.getActiveTelegramAuthSession(authToken);

    if (
      session.status !== TelegramAuthSessionStatus.COMPLETED &&
      session.status !== TelegramAuthSessionStatus.EXCHANGED
    ) {
      throw new UnauthorizedException("Telegram auth session is not completed");
    }

    if (!session.telegramId) {
      throw new UnauthorizedException(
        "Telegram auth session has no telegram user",
      );
    }

    const user =
      (session.userId
        ? await this.userService.getUserById(session.userId).catch(() => null)
        : null) ||
      (await this.prisma.user.findUnique({
        where: { telegramId: session.telegramId },
      })) ||
      (await this.userService.findOrCreateByTelegram(
        session.telegramId,
        undefined,
        session.refCode || undefined,
      ));

    if (session.phone) {
      await this.userService.linkPhoneToUser(user.id, session.phone);
    }

    if (session.status !== TelegramAuthSessionStatus.EXCHANGED) {
      await this.prisma.telegramAuthSession.update({
        where: { id: session.id },
        data: {
          userId: user.id,
          status: TelegramAuthSessionStatus.EXCHANGED,
        },
      });
    }

    const authResponse = await this.buildAuthResponse(
      await this.userService.getUserById(user.id),
      {
        id: user.id,
        role: ROLE.USER,
      },
    );

    return {
      success: true,
      message: "Telegram auth exchanged successfully",
      ...authResponse,
    };
  }

  async exchangeAdminTelegramAuth(authToken: string) {
    const session = await this.getActiveTelegramAuthSession(authToken);

    if (session.refCode !== ADMIN_TELEGRAM_AUTH_REF_CODE) {
      throw new UnauthorizedException("Invalid admin auth session");
    }

    if (
      session.status !== TelegramAuthSessionStatus.COMPLETED &&
      session.status !== TelegramAuthSessionStatus.EXCHANGED
    ) {
      throw new UnauthorizedException("Telegram auth session is not completed");
    }

    if (!session.telegramId) {
      throw new UnauthorizedException(
        "Telegram auth session has no telegram user",
      );
    }

    const admin = this.isSuperAdminTelegramId(session.telegramId)
      ? await this.upsertTelegramSuperAdmin({
          telegramId: session.telegramId,
          phone: session.phone || undefined,
        })
      : await this.findAdminByTelegramId(session.telegramId);

    if (!admin) {
      throw new UnauthorizedException("Only admins can access admin app");
    }

    if (session.status !== TelegramAuthSessionStatus.EXCHANGED) {
      await this.prisma.telegramAuthSession.update({
        where: { id: session.id },
        data: {
          status: TelegramAuthSessionStatus.EXCHANGED,
        },
      });
    }

    const { password, ...adminWithoutPassword } = admin;

    return this.buildAuthResponse(adminWithoutPassword, {
      id: admin.id,
      role: this.getEffectiveAdminRole(admin),
    });
  }

  async getUserById(
    id: string,
    role: ROLE,
  ): Promise<User | Omit<Admin, "password">> {
    let user;
    if (role === ROLE.USER) {
      user = await this.userService.getUserById(id);
    } else {
      user = await this.adminService.getAdminById(id);
    }

    if (!user) {
      this.notification.errorApp("Пользователь не найден");
      throw new NotFoundException("Пользователь не найден");
    }

    if (role !== ROLE.USER) {
      return {
        ...user,
        role: this.getEffectiveAdminRole(user),
      };
    }

    return user;
  }

  private getEffectiveAdminRole(
    admin: Pick<Admin, "role" | "hasSuperAdminAccess">,
  ) {
    return admin.role === ADMIN_ROLES.ADMIN && admin.hasSuperAdminAccess
      ? ADMIN_ROLES.SUPER_ADMIN
      : admin.role;
  }

  private optionalString(value: unknown) {
    return typeof value === "string" && value.trim() ? value : undefined;
  }

  private normalizeTelegramLanguage(value: unknown) {
    const language =
      typeof value === "string" ? value.split("-")[0]?.toLowerCase() : "";

    return ["en", "th", "zh"].includes(language) ? language : "ru";
  }
}
