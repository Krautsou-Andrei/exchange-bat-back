import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  Param,
  Post,
  Query,
  Request,
  Res,
  UploadedFiles,
  UseInterceptors,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBearerAuth,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { FilesInterceptor } from "@nestjs/platform-express";

import { BadResponseDto } from "src/shared/dto/badResponseDto";

import { UserService } from "./user.service";
import { User } from "@prisma/client";
import { CreateClientRequestDto } from "./dto/create-client.dto";
import { DiditVerificationService } from "./didit-verification.service";

import { ClientResponseDto } from "./dto/response.dto";
import { CreateWithdrawRequestDto } from "src/shared/dto/withdraw";
import { UserResponseDto, GetUsersDto } from "src/shared/dto/user";
import { GetUserReferralPaymentsDto } from "./dto/get-user-referral-payments.dto";
import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { NotificationService } from "src/notification/notification.service";
import { getErrorMessage } from "src/shared/lib/get-error-message";
import { Response } from "express";

@Controller("users")
@ApiTags("users")
@ApiBearerAuth("access-token")
export class UserController {
  constructor(
    private readonly userService: UserService,
    private readonly notification: NotificationService,
    private readonly diditVerificationService: DiditVerificationService,
  ) {}

  private getFrontendUrl() {
    const frontendUrl = (
      process.env.APP_URL ||
      process.env.FRONTEND_URL ||
      process.env.APP_FRONTEND_URL ||
      ""
    ).replace(/\/$/, "");

    if (!frontendUrl) {
      throw new BadRequestException("APP_URL/FRONTEND_URL/APP_FRONTEND_URL is not configured");
    }

    return frontendUrl;
  }

  @Get()
  @ApiOperation({ summary: "Получение всех юзеров" })
  @ApiOkResponse({ type: [UserResponseDto] })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async getAllUsers(@Query() query: GetUsersDto) {
    try {
      return await this.userService.getAllUsers(
        Number(query.page),
        Number(query.limit),
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      this.notification.errorApp(
        `Ошибка при получении пользователей: ${errorMessage}`,
      );

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении пользователей",
        error: errorMessage,
      });
    }
  }

  @Get("/referral-payments")
  async findAllReferralPayments(
    @Request() request: Request,
    @Query() query: GetUserReferralPaymentsDto,
  ) {
    const user: User = request["currentUser"];

    try {
      return await this.userService.getUserReferralPayments(
        user,
        Number(query.page),
        Number(query.limit),
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      this.notification.errorApp(
        `Ошибка при получении платежей рефералов: ${errorMessage}`,
      );

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении платежей рефералов",
        error: errorMessage,
      });
    }
  }

  @Get("/referral-withdrawals")
  async findAllWithdrawals(
    @Request() request: Request,
    @Query() query: GetUserReferralPaymentsDto,
  ) {
    const user: User = request["currentUser"];

    try {
      return await this.userService.getUserReferralWithdrawals(
        user,
        Number(query.page),
        Number(query.limit),
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      this.notification.errorApp(
        `Ошибка при получении запросов на вывод: ${errorMessage}`,
      );

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении запросов на вывод",
        error: errorMessage,
      });
    }
  }

  @Get("/client/:phone")
  @ApiOperation({ summary: "Получение клиента из Алтын" })
  @ApiOkResponse({ type: [ClientResponseDto] })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async getClient(@Param("phone") phone: string) {
    try {
      return await this.userService.getClientAltun(phone);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      this.notification.errorApp(
        `Ошибка при получении пользователя: ${errorMessage}`,
      );

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении пользователя",
        error: errorMessage,
      });
    }
  }

  @Get("/by-id/:userId")
  @ApiOperation({ summary: "Получение юзера по id" })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async getUserById(@Param("userId") userId: string) {
    try {
      return await this.userService.getUserById(userId);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      this.notification.errorApp(`Пользователь не найден: ${errorMessage}`);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении пользователя",
        error: errorMessage,
      });
    }
  }

  @Get("/by-telegram/:tgId")
  @ApiOperation({ summary: "Получение юзера по tgId" })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async getUserByTelegramId(@Param("tgId") tgId: string) {
    try {
      return await this.userService.getUserByTelegramId(tgId);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      this.notification.errorApp(
        `Ошибка при получении пользователя: ${errorMessage}`,
      );

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении пользователя",
        error: errorMessage,
      });
    }
  }

  @Get("/by-account/:accountId")
  @ApiOperation({ summary: "Получение юзера по accountId" })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async getUserByAccountId(@Param("accountId") accountId: string) {
    try {
      return await this.userService.getUserByTelegramId(accountId);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      this.notification.errorApp(
        `Ошибка при получении пользователя: ${errorMessage}`,
      );

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении пользователя",
        error: errorMessage,
      });
    }
  }

  @Post("/create-client")
  @UseInterceptors(FilesInterceptor("image", 10))
  @ApiOperation({ summary: "Создание пользователя для обмена accountId" })
  @ApiOkResponse({ type: CreateClientRequestDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async createClient(
    @UploadedFiles() files: Array<Express.Multer.File>,
    @Body() dto: CreateClientRequestDto,
    @Request() request: Request,
  ) {
    const user: User = request["currentUser"];

    try {
      this.userService.createClient(user, dto, files);

      return {
        data: {
          success: true,
          message: "Ожидайте подтверждения",
        },
      };
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      this.notification.errorApp(
        `Ошибка при создании клиента: ${errorMessage}`,
      );

      throw new BadRequestException({
        success: false,
        message: "Ошибка при создании клиента",
        error: errorMessage,
      });
    }
  }

  @Post("/verification/didit/session")
  async createDiditVerificationSession(@Request() request: Request) {
    const user: User = request["currentUser"];

    return this.diditVerificationService.createSession(user);
  }

  @Post("/verification/didit/sync")
  async syncDiditVerification(@Request() request: Request) {
    const user: User = request["currentUser"];

    return this.diditVerificationService.syncUser(user);
  }

  @PublicRoute()
  @Get("/verification/didit/callback")
  async diditVerificationGetCallback(
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ) {
    await this.diditVerificationService.handleRedirect(query);

    return response.redirect(
      `${this.getFrontendUrl()}/verification?didit=done`,
    );
  }

  @PublicRoute()
  @Post("/verification/didit/callback")
  async diditVerificationPostCallback(
    @Body() body: Record<string, unknown>,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    return this.diditVerificationService.handleCallback(body, headers);
  }

  @PublicRoute()
  @Post("/verification/didit/webhook")
  async diditVerificationWebhook(
    @Body() body: Record<string, unknown>,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ) {
    return this.diditVerificationService.handleCallback(body, headers);
  }

  @Post("/create-withdraw-usdt")
  @ApiOperation({ summary: "Создание запроса на вывод реферальных средств" })
  @ApiOkResponse({ type: CreateWithdrawRequestDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async createWithdrawCrypto(
    @Body() dto: CreateWithdrawRequestDto,
    @Request() request: Request,
  ) {
    const user: User = request["currentUser"];

    try {
      await this.userService.createWithdrawCrypto(user.id, dto);

      return {
        data: {
          success: true,
          message: "Ожидайте подтверждения",
        },
      };
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      this.notification.errorApp(
        `Ошибка при создании запроса на вывод реферальных средств: ${errorMessage}`,
      );

      throw new BadRequestException({
        success: false,
        message: "Ошибка при создании запроса на вывод реферальных средств",
        error: errorMessage,
      });
    }
  }
}
