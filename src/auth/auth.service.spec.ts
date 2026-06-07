import { BadRequestException } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { PhoneAuthCodeStatus, ROLE } from "@prisma/client";
import axios from "axios";
import * as argon2 from "argon2";

jest.mock("src/admin/admin.service", () => ({
  AdminService: class AdminService {},
}));

jest.mock("src/notification/notification.service", () => ({
  NotificationService: class NotificationService {},
}));

jest.mock("src/user/user.service", () => ({
  UserService: class UserService {},
}));

import { AuthService } from "./auth.service";

jest.mock("axios");

const mockedAxios = axios as jest.Mocked<typeof axios>;

describe("AuthService phone auth", () => {
  const originalEnv = process.env;

  let prisma: {
    user: { findFirst: jest.Mock };
    phoneAuthCode: {
      updateMany: jest.Mock;
      create: jest.Mock;
      update: jest.Mock;
      findFirst: jest.Mock;
    };
  };
  let userService: {
    getUserById: jest.Mock;
    findOrCreateByPhone: jest.Mock;
    linkPhoneToUser: jest.Mock;
  };
  let jwtService: {
    signAsync: jest.Mock;
    sign: jest.Mock;
    verify: jest.Mock;
  };
  let notification: { errorApp: jest.Mock };
  let service: AuthService;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      NODE_ENV: "test",
    };

    prisma = {
      user: {
        findFirst: jest.fn(),
      },
      phoneAuthCode: {
        updateMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        findFirst: jest.fn(),
      },
    };

    userService = {
      getUserById: jest.fn(),
      findOrCreateByPhone: jest.fn(),
      linkPhoneToUser: jest.fn(),
    };

    jwtService = {
      signAsync: jest.fn().mockResolvedValue("jwt-token"),
      sign: jest.fn(),
      verify: jest.fn(),
    };

    notification = {
      errorApp: jest.fn(),
    };

    service = new AuthService(
      prisma as never,
      userService as never,
      {} as never,
      jwtService as unknown as JwtService,
      notification as never,
    );

    mockedAxios.post.mockReset();
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.clearAllMocks();
  });

  it("returns devCode when SMS provider is not configured outside production", async () => {
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.phoneAuthCode.create.mockResolvedValue({
      id: "auth-code-id",
      phone: "+1234567890",
    });

    const result = await service.startPhoneAuth("1234567890", "ref-1");

    expect(prisma.phoneAuthCode.updateMany).toHaveBeenCalledWith({
      where: {
        phone: "+1234567890",
        status: PhoneAuthCodeStatus.PENDING,
      },
      data: {
        status: PhoneAuthCodeStatus.CANCELED,
      },
    });
    expect(prisma.phoneAuthCode.create).toHaveBeenCalled();
    expect(result.success).toBe(true);
    expect(result.phone).toBe("+1234567890");
    expect(result.refCode).toBe("ref-1");
    expect(result.devCode).toMatch(/^\d{6}$/);
    expect(mockedAxios.post).not.toHaveBeenCalled();
  });

  it("sends OTP through configured HTTP SMS provider", async () => {
    process.env.SMS_PROVIDER = "test-http";
    process.env.SMS_PROVIDER_URL = "https://sms.example/send";
    process.env.SMS_PROVIDER_TOKEN = "secret-token";
    process.env.SMS_PROVIDER_SENDER = "Kasha";
    process.env.SMS_PROVIDER_MESSAGE_TEMPLATE = "Code: {{CODE}}";

    prisma.user.findFirst.mockResolvedValue({ id: "user-1" });
    prisma.phoneAuthCode.create.mockResolvedValue({
      id: "auth-code-id",
      phone: "+1234567890",
    });
    mockedAxios.post.mockResolvedValue({
      data: { success: true },
      status: 200,
      statusText: "OK",
      headers: {},
      config: { headers: {} },
    });

    const result = await service.startPhoneAuth("+1234567890");

    expect(mockedAxios.post).toHaveBeenCalledTimes(1);
    expect(mockedAxios.post).toHaveBeenCalledWith(
      "https://sms.example/send",
      expect.objectContaining({
        phone: "+1234567890",
        to: "+1234567890",
        provider: "test-http",
        sender: "Kasha",
        from: "Kasha",
        message: expect.stringMatching(/^Code: \d{6}$/),
      }),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer secret-token",
        }),
      }),
    );
    expect(result.success).toBe(true);
  });

  it("cancels created auth code when SMS delivery fails", async () => {
    process.env.SMS_PROVIDER = "test-http";
    process.env.SMS_PROVIDER_URL = "https://sms.example/send";

    prisma.user.findFirst.mockResolvedValue(null);
    prisma.phoneAuthCode.create.mockResolvedValue({
      id: "auth-code-id",
      phone: "+1234567890",
    });
    mockedAxios.post.mockRejectedValue(new Error("upstream down"));

    await expect(service.startPhoneAuth("+1234567890")).rejects.toThrow(
      BadRequestException,
    );

    expect(prisma.phoneAuthCode.update).toHaveBeenCalledWith({
      where: { id: "auth-code-id" },
      data: {
        status: PhoneAuthCodeStatus.CANCELED,
      },
    });
  });

  it("increments attempts for invalid OTP", async () => {
    const hashedCode = await argon2.hash("123456");

    prisma.phoneAuthCode.findFirst.mockResolvedValue({
      id: "auth-code-id",
      phone: "+1234567890",
      codeHash: hashedCode,
      attempts: 0,
      status: PhoneAuthCodeStatus.PENDING,
      expiresAt: new Date(Date.now() + 60_000),
    });

    await expect(
      service.verifyPhoneAuth({
        phone: "+1234567890",
        code: "654321",
      }),
    ).rejects.toThrow(BadRequestException);

    expect(prisma.phoneAuthCode.update).toHaveBeenCalledWith({
      where: { id: "auth-code-id" },
      data: {
        attempts: {
          increment: 1,
        },
      },
    });
  });

  it("verifies OTP and returns JWT auth response", async () => {
    const hashedCode = await argon2.hash("123456");

    prisma.phoneAuthCode.findFirst.mockResolvedValue({
      id: "auth-code-id",
      userId: null,
      phone: "+1234567890",
      refCode: "ref-1",
      codeHash: hashedCode,
      attempts: 0,
      status: PhoneAuthCodeStatus.PENDING,
      expiresAt: new Date(Date.now() + 60_000),
    });
    userService.findOrCreateByPhone.mockResolvedValue({ id: "user-1" });
    userService.getUserById.mockResolvedValue({
      id: "user-1",
      role: ROLE.USER,
      phone: "+1234567890",
    });

    const result = await service.verifyPhoneAuth({
      phone: "+1234567890",
      code: "123456",
    });

    expect(userService.findOrCreateByPhone).toHaveBeenCalledWith(
      "+1234567890",
      "ref-1",
    );
    expect(userService.linkPhoneToUser).toHaveBeenCalledWith(
      "user-1",
      "+1234567890",
    );
    expect(prisma.phoneAuthCode.update).toHaveBeenCalledWith({
      where: { id: "auth-code-id" },
      data: {
        status: PhoneAuthCodeStatus.VERIFIED,
        userId: "user-1",
      },
    });
    expect(result).toEqual(
      expect.objectContaining({
        token: "jwt-token",
        accessToken: "jwt-token",
        tokenType: "Bearer",
        user: expect.objectContaining({
          id: "user-1",
        }),
      }),
    );
  });

});
