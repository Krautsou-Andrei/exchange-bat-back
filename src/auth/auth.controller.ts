import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Post,
  Req,
} from "@nestjs/common";
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiOkResponse,
  ApiOperation,
} from "@nestjs/swagger";
import { BadResponseDto } from "src/shared/dto/badResponseDto";
import { RequestWithCurrentUser } from "src/shared/types/requestWithUser";
import { AuthService } from "./auth.service";
import { PublicRoute } from "./decorators/public-route.decorator";
import { ExchangeTelegramAuthDto } from "./dto/exchange-telegram-auth.dto";
import { LoginDto } from "./dto/login.dto";
import { LoginAdminDto } from "./dto/loginAdmin.dto";
import { LoginAdminOkResponseDto } from "./dto/loginAdminOkResponse.dto";
import { StartTelegramAuthDto } from "./dto/start-telegram-auth.dto";
import { StartPhoneAuthDto } from "./dto/start-phone-auth.dto";
import { VerifyPhoneAuthDto } from "./dto/verify-phone-auth.dto";
import { CommonResponseDto } from "src/shared/dto/commonResponseDto";
import { ROLE } from "@prisma/client";
import { UserResponseDto } from "src/shared/dto/user";
import { getErrorMessage } from "src/shared/lib/get-error-message";

@Controller("auth")
export class AuthController {
  constructor(private authService: AuthService) {}

  @PublicRoute()
  @Post("/login-admin")
  @ApiOperation({ summary: "Логин для админа" })
  @ApiBody({ type: LoginAdminDto })
  @ApiOkResponse({ type: LoginAdminOkResponseDto })
  @ApiBadRequestResponse({ type: CommonResponseDto })
  async loginAdmin(@Body() dto: LoginAdminDto) {
    try {
      return await this.authService.loginAdmin(dto);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении админа ткту",
        error: errorMessage,
      });
    }
  }

  @PublicRoute()
  @Post("/login-admin-telegram")
  async loginAdminTelegram(@Body() dto: { initData?: string }) {
    try {
      return await this.authService.loginAdminByTelegramInitData(
        dto.initData || "",
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при авторизации администратора через Telegram",
        error: errorMessage,
      });
    }
  }

  @PublicRoute()
  @Post("/admin/telegram/start")
  async startAdminTelegramAuth() {
    try {
      return await this.authService.startAdminTelegramAuth();
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при старте Telegram авторизации администратора",
        error: errorMessage,
      });
    }
  }

  @PublicRoute()
  @Post("/admin/telegram/exchange")
  async exchangeAdminTelegramAuth(@Body() dto: ExchangeTelegramAuthDto) {
    try {
      return await this.authService.exchangeAdminTelegramAuth(dto.authToken);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при проверке Telegram авторизации администратора",
        error: errorMessage,
      });
    }
  }

  @PublicRoute()
  @Post("/login")
  @ApiOperation({ summary: "Логин по initData" })
  @ApiBody({ type: LoginDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async login(@Body() dto: LoginDto) {
    try {
      return await this.authService.login(dto.initData, dto.refCode);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении initData",
        error: errorMessage,
      });
    }
  }

  @PublicRoute()
  @Post("/phone/start")
  @ApiOperation({ summary: "Старт авторизации по номеру телефона" })
  @ApiBody({ type: StartPhoneAuthDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async startPhoneAuth(@Body() dto: StartPhoneAuthDto) {
    try {
      return await this.authService.startPhoneAuth(
        dto.phone || "",
        dto.refCode,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при отправке кода авторизации",
        error: errorMessage,
      });
    }
  }

  @PublicRoute()
  @Post("/phone/verify")
  @ApiOperation({
    summary: "Подтверждение кода авторизации по номеру телефона",
  })
  @ApiBody({ type: VerifyPhoneAuthDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async verifyPhoneAuth(@Body() dto: VerifyPhoneAuthDto) {
    try {
      return await this.authService.verifyPhoneAuth(dto);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при подтверждении кода авторизации",
        error: errorMessage,
      });
    }
  }

  @PublicRoute()
  @Post("/telegram/start")
  @ApiOperation({ summary: "Старт Telegram авторизации для native app" })
  @ApiBody({ type: StartTelegramAuthDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async startTelegramAuth(@Body() dto: StartTelegramAuthDto) {
    try {
      return await this.authService.startTelegramAuth(dto.refCode);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при старте Telegram авторизации",
        error: errorMessage,
      });
    }
  }

  @PublicRoute()
  @Post("/telegram/exchange")
  @ApiOperation({ summary: "Обмен Telegram auth token на JWT" })
  @ApiBody({ type: ExchangeTelegramAuthDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async exchangeTelegramAuth(@Body() dto: ExchangeTelegramAuthDto) {
    try {
      return await this.authService.exchangeTelegramAuth(dto.authToken);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при завершении Telegram авторизации",
        error: errorMessage,
      });
    }
  }

  @Get("/me")
  @ApiOperation({ summary: "Получение авторизованного пользователя" })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async getCurrentUser(@Req() req: RequestWithCurrentUser) {
    try {
      return await this.authService.getUserById(
        req.currentUser.id,
        req.role as ROLE,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении пользователя",
        error: errorMessage,
      });
    }
  }

}
