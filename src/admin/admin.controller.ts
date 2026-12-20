import {
  Controller,
  Get,
  Body,
  Param,
  Delete,
  Query,
  Put,
  Req,
  Res,
  BadRequestException,
  ForbiddenException,
  HttpException,
  Post,
  MethodNotAllowedException,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import type { Response } from "express";
import { AdminService } from "./admin.service";

import { Roles } from "src/auth/decorators/roles.decorator";
import { ROLE } from "src/shared/types/roles";
import { normalizeRubUsdtRateSource } from "src/rates/lib/rub-source"; // ЦБ, Rapira, ABCEX

import { UpdateExchangeDto } from "./dto/update-exchange.dto";
import { CreateAdminExchangeDto } from "./dto/create-admin-exchange.dto";
import { CreateAdminTransactionDto } from "./dto/create-admin-transaction.dto";
import { UpdateWithdrawDto } from "./dto/update-withdraw.dto";
import {
  ApiBadRequestResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import { EXCHANGE_METHOD_TYPE, QR_BOT_STAFF_ROLE } from "@prisma/client";

import { BadResponseDto } from "src/shared/dto/badResponseDto";
import { UpdateUserDto } from "./dto/update-user-dto";
import { UpsertQrExchangeWalletDto } from "./dto/upsert-qr-exchange-wallet.dto";

import { GetWithdrawDto } from "src/shared/dto/withdraw";
import { GetUsersDto, UserResponseDto } from "src/shared/dto/user";
import { GetExchangesDto } from "src/shared/dto/exchange";

import { getErrorMessage } from "src/shared/lib/get-error-message";
import { GetRatesDto, UpsertRateDto } from "src/rates/dto/rate.dto";
import { UpsertExchangeMethodDto } from "src/rates/dto/exchange-method.dto";
import { RatesService } from "src/rates/rates.service";
import { RateAutoUpdateService } from "src/rates/rate-auto-update.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";
import { UpsertTelegramMessageDto } from "./dto/upsert-telegram-message.dto";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { UpsertTelegramButtonDto } from "./dto/upsert-telegram-button.dto";
import { CreateAdminDto, UpdateAdminDto } from "./dto/upsert-admin.dto";
import { TransactionService } from "src/transaction/transaction.service";
import {
  GetTransactionsDto,
  UpdateTransactionDto,
} from "src/transaction/dto/transaction.dto";
import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { TelegramBotRegistryService } from "src/telegram/telegram-bot-registry.service";
import { DiditVerificationService } from "src/user/didit-verification.service";
import {
  CreateTelegramBotDto,
  UpdateTelegramBotDto,
} from "src/telegram/dto/telegram-bot.dto";
import {
  TelegramPostInput,
  TelegramPostSchedulerService,
} from "src/telegram-post/telegram-post-scheduler.service";
import { ExchangeApiAccountsService } from "src/exchange-api-accounts/exchange-api-accounts.service";
import {
  CreateExchangeApiAccountDto,
  UpdateExchangeApiAccountDto,
} from "src/exchange-api-accounts/dto/exchange-api-account.dto";
import { ExternalPaymentsService } from "src/external-payments/external-payments.service";
import {
  CreateExternalPaymentPartnerDto,
  CreateExternalPaymentServiceDto,
  UpdateExternalPaymentPartnerDto,
  UpdateExternalPaymentServiceDto,
} from "src/external-payments/dto/external-payment-service.dto";
import { PublicProjectConfigResponseDto } from "./dto/public-project-config.dto";
import { RequestWithCurrentUser } from "src/shared/types/requestWithUser";

@Controller("admin")
export class AdminController {
  constructor(
    private readonly adminService: AdminService,
    private readonly ratesService: RatesService,
    private readonly rateAutoUpdateService: RateAutoUpdateService,
    private readonly telegramMessageService: TelegramMessageService,
    private readonly telegramButtonService: TelegramButtonService,
    private readonly transactionService: TransactionService,
    private readonly telegramBots: TelegramBotRegistryService,
    private readonly telegramPosts: TelegramPostSchedulerService,
    private readonly exchangeApiAccounts: ExchangeApiAccountsService,
    private readonly diditVerificationService: DiditVerificationService,
    private readonly externalPayments: ExternalPaymentsService,
  ) {}

  @Get("/external-payment-services")
  @Roles(ROLE.SUPER_ADMIN)
  getExternalPaymentServices(@Query() query: Record<string, unknown>) {
    return this.externalPayments.list(query);
  }

  @Get("/external-payment-services/:id")
  @Roles(ROLE.SUPER_ADMIN)
  getExternalPaymentService(@Param("id") id: string) {
    return this.externalPayments.get(id);
  }

  @Post("/external-payment-services")
  @Roles(ROLE.SUPER_ADMIN)
  createExternalPaymentService(@Body() dto: CreateExternalPaymentServiceDto) {
    return this.externalPayments.create(dto);
  }

  @Put("/external-payment-services/:id")
  @Roles(ROLE.SUPER_ADMIN)
  updateExternalPaymentService(
    @Param("id") id: string,
    @Body() dto: UpdateExternalPaymentServiceDto,
  ) {
    return this.externalPayments.update(id, dto);
  }

  @Delete("/external-payment-services/:id")
  @Roles(ROLE.SUPER_ADMIN)
  deleteExternalPaymentService(@Param("id") id: string) {
    return this.externalPayments.remove(id);
  }

  @Get("/external-payment-partners")
  @Roles(ROLE.SUPER_ADMIN)
  getExternalPaymentPartners(@Query() query: Record<string, unknown>) {
    return this.externalPayments.listPartners(query);
  }

  @Get("/external-payment-partners/:id")
  @Roles(ROLE.SUPER_ADMIN)
  getExternalPaymentPartner(@Param("id") id: string) {
    return this.externalPayments.getPartner(id);
  }

  @Post("/external-payment-partners")
  @Roles(ROLE.SUPER_ADMIN)
  createExternalPaymentPartner(@Body() dto: CreateExternalPaymentPartnerDto) {
    return this.externalPayments.createPartner(dto);
  }

  @Put("/external-payment-partners/:id")
  @Roles(ROLE.SUPER_ADMIN)
  updateExternalPaymentPartner(
    @Param("id") id: string,
    @Body() dto: UpdateExternalPaymentPartnerDto,
  ) {
    return this.externalPayments.updatePartner(id, dto);
  }

  @Delete("/external-payment-partners/:id")
  @Roles(ROLE.SUPER_ADMIN)
  deleteExternalPaymentPartner(@Param("id") id: string) {
    return this.externalPayments.removePartner(id);
  }

  @Get("/external-payment-invoices")
  @Roles(ROLE.SUPER_ADMIN)
  getExternalPaymentInvoices(@Query() query: Record<string, unknown>) {
    return this.externalPayments.listInvoices(query);
  }

  @Get("/external-payment-invoices/export")
  @Roles(ROLE.SUPER_ADMIN)
  exportExternalPaymentInvoices(
    @Query() query: Record<string, unknown>,
    @Res() response: Response,
  ) {
    return this.externalPayments.exportInvoices(query, response);
  }

  @Get("/exchange-api-accounts")
  @Roles(ROLE.SUPER_ADMIN)
  getExchangeApiAccounts(@Query() query: Record<string, unknown>) {
    return this.exchangeApiAccounts.list(query);
  }

  @Get("/qr-exchange-wallets")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  getQrExchangeWallets(@Query() query: Record<string, unknown>) {
    return this.adminService.listQrExchangeWallets(query);
  }

  @Get("/qr-exchange-wallets/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  getQrExchangeWallet(@Param("id") id: string) {
    return this.adminService.getQrExchangeWallet(id);
  }

  @Post("/qr-exchange-wallets")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  createQrExchangeWallet(@Body() dto: UpsertQrExchangeWalletDto) {
    return this.adminService.createQrExchangeWallet(dto);
  }

  @Put("/qr-exchange-wallets/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  updateQrExchangeWallet(
    @Param("id") id: string,
    @Body() dto: UpsertQrExchangeWalletDto,
  ) {
    return this.adminService.updateQrExchangeWallet(id, dto);
  }

  @Delete("/qr-exchange-wallets/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  deleteQrExchangeWallet(@Param("id") id: string) {
    return this.adminService.removeQrExchangeWallet(id);
  }

  @Get("/exchange-api-accounts/:id")
  @Roles(ROLE.SUPER_ADMIN)
  getExchangeApiAccount(@Param("id") id: string) {
    return this.exchangeApiAccounts.get(id);
  }

  @Post("/exchange-api-accounts")
  @Roles(ROLE.SUPER_ADMIN)
  createExchangeApiAccount(@Body() dto: CreateExchangeApiAccountDto) {
    return this.exchangeApiAccounts.create(dto);
  }

  @Put("/exchange-api-accounts/:id")
  @Roles(ROLE.SUPER_ADMIN)
  updateExchangeApiAccount(
    @Param("id") id: string,
    @Body() dto: UpdateExchangeApiAccountDto,
  ) {
    return this.exchangeApiAccounts.update(id, dto);
  }

  @Delete("/exchange-api-accounts/:id")
  @Roles(ROLE.SUPER_ADMIN)
  deleteExchangeApiAccount(@Param("id") id: string) {
    return this.exchangeApiAccounts.remove(id);
  }

  @Get("/telegram-bots")
  @Roles(ROLE.SUPER_ADMIN)
  getTelegramBots() {
    return this.telegramBots.list();
  }

  @Get("/telegram-bots/:id")
  @Roles(ROLE.SUPER_ADMIN)
  getTelegramBot(@Param("id") id: string) {
    return this.telegramBots.get(id);
  }

  @Post("/telegram-bots")
  @Roles(ROLE.SUPER_ADMIN)
  createTelegramBot(@Body() dto: CreateTelegramBotDto) {
    return this.telegramBots.create(dto);
  }

  @Put("/telegram-bots/:id")
  @Roles(ROLE.SUPER_ADMIN)
  updateTelegramBot(
    @Param("id") id: string,
    @Body() dto: UpdateTelegramBotDto,
  ) {
    return this.telegramBots.update(id, dto);
  }

  @Delete("/telegram-bots/:id")
  @Roles(ROLE.SUPER_ADMIN)
  deleteTelegramBot(@Param("id") id: string) {
    return this.telegramBots.remove(id);
  }

  @Get("/qr-bot-staff")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  getQrBotStaff(
    @Query("page") page = "1",
    @Query("limit") limit = "25",
    @Query("botId") botId?: string,
    @Query("role") role?: QR_BOT_STAFF_ROLE,
  ) {
    return this.telegramBots.listQrStaff({
      botId,
      role,
      page: Number(page),
      limit: Number(limit),
    });
  }

  @Get("/qr-bot-staff/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  getQrBotStaffOne(@Param("id") id: string) {
    return this.telegramBots.getQrStaff(id);
  }

  @Post("/qr-bot-staff")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  createQrBotStaff(
    @Body() dto: Parameters<TelegramBotRegistryService["createQrStaff"]>[0],
  ) {
    return this.telegramBots.createQrStaff(dto);
  }

  @Put("/qr-bot-staff/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  updateQrBotStaff(
    @Param("id") id: string,
    @Body() dto: Parameters<TelegramBotRegistryService["updateQrStaff"]>[1],
  ) {
    return this.telegramBots.updateQrStaff(id, dto);
  }

  @Delete("/qr-bot-staff/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  deleteQrBotStaff(
    @Param("id") id: string,
    @Query("reassignToStaffId") reassignToStaffId?: string,
  ) {
    return this.telegramBots.removeQrStaff(id, reassignToStaffId);
  }

  @Get("/telegram-bots/:id/qr-sales/export")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async exportQrBotSales(@Param("id") id: string, @Res() response: Response) {
    const buffer = await this.telegramBots.buildQrSalesExcel(id);
    response.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    response.setHeader(
      "Content-Disposition",
      'attachment; filename="qr-sales.xlsx"',
    );
    response.send(buffer);
  }

  @Get("/telegram-posts")
  @Roles(ROLE.SUPER_ADMIN)
  getTelegramPosts(
    @Query("page") page = "1",
    @Query("limit") limit = "25",
    @Query("botId") botId?: string,
    @Query("channelChatId") channelChatId?: string,
  ) {
    return this.telegramPosts.list({
      page: Number(page),
      limit: Number(limit),
      botId,
      channelChatId,
    });
  }

  @Get("/telegram-posts/:id/image")
  @Roles(ROLE.SUPER_ADMIN)
  async getTelegramPostImage(
    @Param("id") id: string,
    @Res() response: Response,
  ) {
    const image = await this.telegramPosts.getImage(id);
    response.setHeader("Content-Type", image.mimeType);
    response.setHeader("Cache-Control", "private, max-age=300");
    response.send(image.buffer);
  }

  @Get("/telegram-posts/:id")
  @Roles(ROLE.SUPER_ADMIN)
  getTelegramPost(@Param("id") id: string) {
    return this.telegramPosts.get(id);
  }

  @Post("/telegram-posts")
  @Roles(ROLE.SUPER_ADMIN)
  @UseInterceptors(FileInterceptor("image"))
  createTelegramPost(
    @Body() dto: TelegramPostInput,
    @UploadedFile() image?: Express.Multer.File,
  ) {
    return this.telegramPosts.create(dto, image);
  }

  @Put("/telegram-posts/:id")
  @Roles(ROLE.SUPER_ADMIN)
  @UseInterceptors(FileInterceptor("image"))
  updateTelegramPost(
    @Param("id") id: string,
    @Body() dto: TelegramPostInput,
    @UploadedFile() image?: Express.Multer.File,
  ) {
    return this.telegramPosts.update(id, dto, image);
  }

  @Delete("/telegram-posts/:id")
  @Roles(ROLE.SUPER_ADMIN)
  deleteTelegramPost(@Param("id") id: string) {
    return this.telegramPosts.remove(id);
  }

  @Post("/telegram-posts/:id/send")
  @Roles(ROLE.SUPER_ADMIN)
  sendTelegramPostNow(@Param("id") id: string) {
    return this.telegramPosts.sendNow(id);
  }

  @Get()
  @Roles(ROLE.SUPER_ADMIN)
  async getAllAdmins() {
    try {
      return await this.adminService.getAllAdmins();
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при получении админов",
        error: errorMessage,
      };
    }
  }

  @Post()
  @Roles(ROLE.SUPER_ADMIN)
  async createAdmin(
    @Body() dto: CreateAdminDto,
    @Req() request: RequestWithCurrentUser,
  ) {
    try {
      this.assertCanAssignSuperAdminAccess(request, dto);
      return await this.adminService.createAdmin(dto);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при создании админа",
        error: errorMessage,
      });
    }
  }

  @Get("/users")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async getAllUsesrs(@Query() query: GetUsersDto) {
    const filter = this.getUserFilter(query);

    try {
      return await this.adminService.getAllUsers(
        Number(query.page),
        Number(query.limit),
        filter,
        { field: query.sortField, order: query.sortOrder },
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при получении пользователей",
        error: errorMessage,
      };
    }
  }

  @Get("/users/export")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  @ApiOperation({
    summary: "Выгрузка пользователей в Excel с учётом фильтров",
  })
  async exportUsers(@Query() query: GetUsersDto, @Res() response: Response) {
    const buffer = await this.adminService.exportUsers(
      this.getUserFilter(query),
    );
    const filename = `users-${new Date().toISOString().slice(0, 10)}.xlsx`;

    response.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename}"`,
    );
    response.send(buffer);
  }

  @Get("/users/:userId/referrals/export")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  @ApiOperation({ summary: "Выгрузка рефералов и их обменов пользователя" })
  async exportUserReferrals(
    @Param("userId") userId: string,
    @Res() response: Response,
  ) {
    const buffer = await this.adminService.exportUserReferrals(userId);
    response.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="user-referrals-${userId}-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    );
    response.send(buffer);
  }

  @Post("/referrals/recalculate")
  @Roles(ROLE.SUPER_ADMIN)
  @ApiOperation({
    summary: "Пересчитать реферальные начисления по успешным обменам в USDT",
  })
  recalculateReferralPayments() {
    return this.adminService.recalculateReferralPayments();
  }

  @Get("/users/export-link")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  @ApiOperation({
    summary: "Создание одноразовой ссылки для выгрузки пользователей в Excel",
  })
  createUsersExportLink(@Query() query: GetUsersDto) {
    return {
      token: this.adminService.createUserExportDownload(
        this.getUserFilter(query),
      ),
    };
  }

  @Get("/users/export/download/:token")
  @PublicRoute()
  @ApiOperation({ summary: "Скачивание подготовленной выгрузки пользователей" })
  async downloadUsersExport(
    @Param("token") token: string,
    @Res() response: Response,
  ) {
    const buffer = await this.adminService.consumeUserExportDownload(token);
    const filename = `users-${new Date().toISOString().slice(0, 10)}.xlsx`;

    response.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename}"`,
    );
    response.setHeader("Cache-Control", "no-store");
    response.send(buffer);
  }

  private getUserFilter(query: GetUsersDto) {
    return {
      id: query.id?.toString(),
      search: query.search?.toString(),
      telegramId: query.telegramId?.toString(),
      username: query.username?.toString(),
      firstName: query.firstName?.toString(),
      lastName: query.lastName?.toString(),
      email: query.email?.toString(),
      phone: query.phone?.toString(),
      accountId: query.accountId?.toString(),
      address: query.address?.toString(),
      wallet: query.wallet?.toString(),
      altunWallet: query.altunWallet?.toString(),
      referralCode: query.referralCode?.toString(),
      inviterCode: query.inviterCode?.toString(),
      diditStatus: query.diditStatus?.toString(),
      role: query.role?.toString(),
      status: query.status?.toString(),
      verify: query.verify?.toString(),
      startVerify: query.startVerify?.toString(),
      verifyAddress: query.verifyAddress?.toString(),
      verifyPassport: query.verifyPassport?.toString(),
    };
  }

  @Get("/users/by-id/:userId")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  @ApiOperation({ summary: "Получение юзера по id" })
  @ApiOkResponse({ type: UserResponseDto })
  @ApiBadRequestResponse({ type: BadResponseDto })
  async getUserById(@Param("userId") userId: string) {
    try {
      return await this.adminService.getUserById(userId);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении пользователя",
        error: errorMessage,
      });
    }
  }

  @Post("/users")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async createUser(@Body() dto: UpdateUserDto) {
    try {
      return await this.adminService.createUser(dto);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при создании пользователя",
        error: errorMessage,
      });
    }
  }

  @Get("/exchange")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async getAllExchanges(@Query() query: GetExchangesDto) {
    const filter = {
      id: query.id?.toString(),
      userId: query.userId?.toString(),
      telegramId: query.telegramId?.toString(),
      username: query.username?.toString(),
      type: query.type,
      phone: query.phone?.toString(),
      statusExchange: query.statusExchange,
    };

    try {
      return await this.adminService.getAllExchanges(
        Number(query.page),
        Number(query.limit),
        filter,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при получении платежей",
        error: errorMessage,
      };
    }
  }

  @Get("/exchange/export")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  @ApiOperation({ summary: "Выгрузка обменов в Excel с учётом фильтров" })
  async exportExchanges(
    @Query() query: GetExchangesDto,
    @Res() response: Response,
  ) {
    const buffer = await this.adminService.exportExchanges({
      id: query.id?.toString(),
      userId: query.userId?.toString(),
      telegramId: query.telegramId?.toString(),
      username: query.username?.toString(),
      type: query.type,
      phone: query.phone?.toString(),
      statusExchange: query.statusExchange,
    });
    const filename = `exchanges-${new Date().toISOString().slice(0, 10)}.xlsx`;

    response.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    response.setHeader(
      "Content-Disposition",
      `attachment; filename="${filename}"`,
    );
    response.send(buffer);
  }

  @Get("/withdraw")
  @Roles(ROLE.SUPER_ADMIN)
  async getAllWithdrawals(@Query() query: GetWithdrawDto) {
    const filter = {
      id: query.id?.toString(),
      userId: query.userId?.toString(),
    };

    try {
      return await this.adminService.getAllWithdrawals(
        Number(query.page),
        Number(query.limit),
        filter,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при получении платежей",
        error: errorMessage,
      };
    }
  }

  @Get("/rates")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  getAdminRates(
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query() query?: GetRatesDto,
  ) {
    return this.ratesService.getRatesList(
      page ? Number(page) : undefined,
      limit ? Number(limit) : undefined,
      query,
    );
  }

  @Get("/rates/export")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async exportAdminRates(@Res() response: Response) {
    const buffer = await this.ratesService.exportRatesExcel();
    response.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    response.setHeader(
      "Content-Disposition",
      'attachment; filename="rates.xlsx"',
    );
    response.send(buffer);
  }

  @Post("/rates/import")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  @UseInterceptors(FileInterceptor("file"))
  importAdminRates(@UploadedFile() file?: Express.Multer.File) {
    if (!file) {
      throw new BadRequestException("Excel file is required");
    }
    return this.ratesService.importRatesExcel(file.buffer);
  }

  @Post("/rates/sync")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  syncAdminRates() {
    return this.rateAutoUpdateService.syncNow();
  }

  @Get("/rates/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  getAdminRate(@Param("id") id: string) {
    return this.ratesService.getRateById(id);
  }

  @Post("/rates")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  createAdminRate(@Body() dto: UpsertRateDto) {
    return this.ratesService.createRate(dto);
  }

  @Put("/rates/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  updateAdminRate(@Param("id") id: string, @Body() dto: UpsertRateDto) {
    return this.ratesService.updateRate(id, dto);
  }

  @Delete("/rates/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  deleteAdminRate(@Param("id") id: string) {
    return this.ratesService.deleteRate(id);
  }

  @Get("/exchange-methods")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  getAdminExchangeMethods(@Query("type") type?: string) {
    return this.ratesService.getExchangeMethods({
      type: this.parseMethodType(type),
    });
  }

  @Get("/exchange-methods/:id")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  getAdminExchangeMethod(@Param("id") id: string) {
    return this.ratesService.getExchangeMethodById(id);
  }

  @Post("/exchange-methods")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  createAdminExchangeMethod(@Body() dto: UpsertExchangeMethodDto) {
    return this.ratesService.createExchangeMethod(dto);
  }

  @Put("/exchange-methods/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  updateAdminExchangeMethod(
    @Param("id") id: string,
    @Body() dto: UpsertExchangeMethodDto,
  ) {
    return this.ratesService.updateExchangeMethod(id, dto);
  }

  @Delete("/exchange-methods/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  deleteAdminExchangeMethod(@Param("id") id: string) {
    return this.ratesService.deleteExchangeMethod(id);
  }

  private parseMethodType(type?: string) {
    if (
      type === EXCHANGE_METHOD_TYPE.PAYMENT ||
      type === EXCHANGE_METHOD_TYPE.RECEIVE
    ) {
      return type;
    }

    return undefined;
  }

  @Get("/telegram-messages")
  @Roles(ROLE.SUPER_ADMIN)
  getTelegramMessages(
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("key") key?: string,
    @Query("search") search?: string,
  ) {
    return this.telegramMessageService.getMessagesList(
      Number(page) || 1,
      Number(limit) || 10,
      { key, search },
    );
  }

  @Get("/telegram-messages/:key")
  @Roles(ROLE.SUPER_ADMIN)
  getTelegramMessage(@Param("key") key: string) {
    return this.telegramMessageService.getMessageByKey(key);
  }

  @Post("/telegram-messages")
  @Roles(ROLE.SUPER_ADMIN)
  createTelegramMessage(@Body() dto: UpsertTelegramMessageDto) {
    throw new MethodNotAllowedException("Telegram messages can only be edited");
  }

  @Put("/telegram-messages/:key")
  @Roles(ROLE.SUPER_ADMIN)
  updateTelegramMessage(
    @Param("key") key: string,
    @Body() dto: UpsertTelegramMessageDto,
  ) {
    return this.telegramMessageService.updateMessage(key, dto);
  }

  @Delete("/telegram-messages/:key")
  @Roles(ROLE.SUPER_ADMIN)
  deleteTelegramMessage(@Param("key") key: string) {
    throw new MethodNotAllowedException("Telegram messages cannot be deleted");
  }

  @Get("/telegram-buttons")
  @Roles(ROLE.SUPER_ADMIN)
  getTelegramButtons(
    @Query("page") page?: string,
    @Query("limit") limit?: string,
    @Query("key") key?: string,
    @Query("search") search?: string,
  ) {
    return this.telegramButtonService.getButtonsList(
      Number(page) || 1,
      Number(limit) || 10,
      { key, search },
    );
  }

  @Get("/telegram-buttons/:key")
  @Roles(ROLE.SUPER_ADMIN)
  getTelegramButton(@Param("key") key: string) {
    return this.telegramButtonService.getButtonByKey(key);
  }

  @Post("/telegram-buttons")
  @Roles(ROLE.SUPER_ADMIN)
  createTelegramButton(@Body() dto: UpsertTelegramButtonDto) {
    throw new MethodNotAllowedException("Telegram buttons can only be edited");
  }

  @Put("/telegram-buttons/:key")
  @Roles(ROLE.SUPER_ADMIN)
  updateTelegramButton(
    @Param("key") key: string,
    @Body() dto: UpsertTelegramButtonDto,
  ) {
    return this.telegramButtonService.updateButton(key, dto);
  }

  @Delete("/telegram-buttons/:key")
  @Roles(ROLE.SUPER_ADMIN)
  deleteTelegramButton(@Param("key") key: string) {
    throw new MethodNotAllowedException("Telegram buttons cannot be deleted");
  }

  @Post("/exchange")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async createExchange(
    @Body() dto: CreateAdminExchangeDto,
    @Req() request: { role?: string },
  ) {
    try {
      if (!dto.userId) {
        throw new BadRequestException("User is required");
      }

      return await this.adminService.createExchange(
        dto.userId,
        dto,
        request.role,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: errorMessage,
        error: errorMessage,
      });
    }
  }

  @Get("/exchange/:exchangeId")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async getExchange(@Param("exchangeId") exchangeId: string) {
    try {
      return await this.adminService.getExchange(exchangeId);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при получении платежа",
        error: errorMessage,
      };
    }
  }

  @Get("/withdraw/:withdrawId")
  @Roles(ROLE.SUPER_ADMIN)
  async getWithdraw(@Param("withdrawId") withdrawId: string) {
    try {
      return await this.adminService.getWithdraw(withdrawId);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при получении запроса на вывод",
        error: errorMessage,
      };
    }
  }

  @Put("/withdraw/:withdrawId")
  @Roles(ROLE.SUPER_ADMIN)
  async editWithdraw(
    @Body() dto: UpdateWithdrawDto,
    @Param("withdrawId") withdrawId: string,
  ) {
    try {
      return await this.adminService.editWithdraw(withdrawId, dto);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при редактировании запроса на вывод",
        error: errorMessage,
      });
    }
  }

  @Put("/exchange/:exchangeId")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async editExchange(
    @Body() dto: UpdateExchangeDto,
    @Param("exchangeId") exchangeId: string,
    @Req() request: { role?: string },
  ) {
    try {
      const payload =
        request.role === ROLE.OPERATOR
          ? {
              statusExchange: dto.statusExchange,
              statusPayment: dto.statusPayment,
              statusPayout: dto.statusPayout,
            }
          : dto;

      return await this.adminService.editExchange(exchangeId, payload);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при редактировании платежа",
        error: errorMessage,
      };
    }
  }

  @Post("/exchange/:exchangeId/copy")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async copyExchange(@Param("exchangeId") exchangeId: string) {
    try {
      return await this.adminService.copyExchange(exchangeId);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка копирования обмена",
        error: errorMessage,
      });
    }
  }

  @Post("/exchange/:exchangeId/send-qr")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async sendExchangeQr(@Param("exchangeId") exchangeId: string) {
    try {
      return await this.adminService.sendExchangeQr(exchangeId);
    } catch (error) {
      if (error instanceof HttpException) {
        throw error;
      }

      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка QR",
        error: errorMessage,
      });
    }
  }

  @Post("/exchange/:exchangeId/quick-reply")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async sendExchangeQuickReply(
    @Param("exchangeId") exchangeId: string,
    @Body()
    dto: {
      action?:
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
    },
  ) {
    try {
      if (
        dto.action !== "QR" &&
        dto.action !== "KYC" &&
        dto.action !== "HELLO" &&
        dto.action !== "WAIT_RECEIPT" &&
        dto.action !== "THANKS" &&
        dto.action !== "CANCEL" &&
        dto.action !== "COMPLETE_SILENTLY" &&
        dto.action !== "FAREWELL_1" &&
        dto.action !== "FAREWELL_2" &&
        dto.action !== "FAREWELL_3"
      ) {
        throw new BadRequestException("Invalid quick reply action");
      }

      return await this.adminService.sendExchangeQuickReply(
        exchangeId,
        dto.action,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка быстрой отправки сообщения",
        error: errorMessage,
      });
    }
  }

  @Put("/users/:userId")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async editUser(@Body() dto: UpdateUserDto, @Param("userId") userId: string) {
    try {
      return await this.adminService.editUser(userId, dto);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при редактировании платежа",
        error: errorMessage,
      };
    }
  }

  @Get("/didit-config")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async getDiditConfig() {
    try {
      return await this.adminService.getDiditConfig();
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка получения Didit настроек",
        error: errorMessage,
      });
    }
  }

  @Put("/didit-config")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async updateDiditConfig(
    @Body()
    dto: {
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
    },
  ) {
    try {
      const shouldRecalculateRates =
        await this.hasChangedRateCalculationSettings(dto);

      if (shouldRecalculateRates) {
        const source =
          dto.rubUsdtRateSource === undefined
            ? undefined
            : normalizeRubUsdtRateSource(dto.rubUsdtRateSource);
        const pairSource =
          dto.rubUsdtPairRateSource === undefined
            ? undefined
            : normalizeRubUsdtRateSource(dto.rubUsdtPairRateSource);
        await this.rateAutoUpdateService.assertStoredSourceRates(
          source,
          pairSource,
        );
      }

      const config = await this.adminService.updateDiditConfig(dto);

      if (shouldRecalculateRates) {
        await this.rateAutoUpdateService.recalculateFromStoredRates();
      }

      return config;
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка обновления Didit настроек",
        error: errorMessage,
      });
    }
  }

  @Post("/didit-config/referral-defaults/apply")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async applyReferralDefaultToAllUsers(
    @Body()
    dto: {
      target?: "refLevel1" | "refLevel2" | "refTransaction";
      value?: number | string | null;
    },
  ) {
    try {
      if (!dto.target) {
        throw new BadRequestException("Не выбран тип реферального процента");
      }

      return await this.adminService.applyReferralDefaultToAllUsers(
        dto.target,
        dto.value,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка массового обновления реферального процента",
        error: errorMessage,
      });
    }
  }

  @Post("/didit/export-unexported")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async exportUnexportedDiditUsers() {
    try {
      return await this.diditVerificationService.exportNotExportedUsersToTelegram();
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка выгрузки Didit данных",
        error: errorMessage,
      });
    }
  }

  @Post("/didit/users/:userId/export")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async forceExportDiditUser(@Param("userId") userId: string) {
    try {
      return await this.diditVerificationService.forceExportUserKycToTelegram(
        userId,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка принудительной выгрузки Didit данных",
        error: errorMessage,
      });
    }
  }

  private async hasChangedRateCalculationSettings(
    dto: Record<string, unknown>,
  ) {
    const current = await this.adminService.getDiditConfig();
    const keys = [
      "rubUsdtRateSource",
      "rubUsdtPairRateSource",
      "cbrCostMarkupPercent",
      "rapiraCostMarkupPercent",
      "abcexCostMarkupPercent",
      "cbrMarginPercent",
      "rapiraMarginPercent",
      "abcexMarginPercent",
      "cbrPairCostMarkupPercent",
      "rapiraPairCostMarkupPercent",
      "abcexPairCostMarkupPercent",
      "cbrPairMarginPercent",
      "rapiraPairMarginPercent",
      "abcexPairMarginPercent",
      "binanceCostMarkupPercent",
      "binanceMarginPercent",
      "vexoMarginPercent",
      "reverseDiscountPercent",
      "rubThbMethodDelta",
      "usdThbMethodDelta",
    ];

    return keys.some((key) => {
      if (dto[key] === undefined) return false;

      if (key === "rubUsdtRateSource" || key === "rubUsdtPairRateSource") {
        return (
          String(dto[key] || "CBR")
            .trim()
            .toUpperCase() !==
          String((current as Record<string, unknown>)[key] || "CBR")
            .trim()
            .toUpperCase()
        );
      }

      const nextValue = Number(dto[key]);
      const currentValue = Number((current as Record<string, unknown>)[key]);

      return (
        Number.isFinite(nextValue) &&
        Number.isFinite(currentValue) &&
        nextValue !== currentValue
      );
    });
  }

  @Get("/public-config")
  @PublicRoute()
  @ApiTags("public")
  @ApiOperation({
    summary: "Публичная конфигурация сайта",
    description:
      "Возвращает открытые ссылки, контакт поддержки, график и параметры отображения курсов. Авторизация не требуется. API-ключи, webhook-секреты и другие закрытые данные не возвращаются.",
  })
  @ApiOkResponse({ type: PublicProjectConfigResponseDto })
  async getPublicConfig() {
    return this.adminService.getPublicConfig();
  }

  @Delete("/exchange/:exchangeId")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async eleteExchange(@Param("exchangeId") exchangeId: string) {
    try {
      await this.adminService.deleteExchange(exchangeId);

      return {
        success: true,
      };
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при удалении платежа",
        error: errorMessage,
      };
    }
  }

  @Delete("/users/:userId")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async eleteUser(@Param("userId") userId: string) {
    try {
      await this.adminService.deleteUser(userId);

      return {
        success: true,
      };
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при удалении пользователя",
        error: errorMessage,
      };
    }
  }
  @Get("transactions")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async getAllTransactions(@Query() query: GetTransactionsDto) {
    const filter: any = {};
    if (query.id) filter.id = query.id;
    if (query.userId) filter.userId = query.userId;
    if (query.telegramId) filter.telegramId = query.telegramId;
    if (query.username) filter.username = query.username;
    if (query.type) filter.type = query.type;

    try {
      return await this.transactionService.findAllAdmin(
        Number(query.page) || 1,
        Number(query.limit) || 10,
        filter,
      );
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      return {
        success: false,
        message: "Ошибка при получении транзакций",
        error: errorMessage,
      };
    }
  }

  @Post("transactions")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async createTransaction(@Body() dto: CreateAdminTransactionDto) {
    try {
      if (!dto.userId) {
        throw new BadRequestException("User is required");
      }

      return await this.transactionService.create(dto.userId, dto);
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      throw new BadRequestException({
        success: false,
        message: "Ошибка при создании транзакции",
        error: errorMessage,
      });
    }
  }

  @Get("transactions/:id")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async getTransaction(@Param("id") id: string) {
    try {
      return await this.transactionService.findOneAdmin(id);
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      throw new BadRequestException({
        success: false,
        message: "Ошибка при получении транзакции",
        error: errorMessage,
      });
    }
  }

  @Post("transactions/:id/quick-reply")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async sendTransactionQuickReply(
    @Param("id") id: string,
    @Body() dto: { action?: "HELLO" | "WAIT_RECEIPT" | "THANKS" },
  ) {
    try {
      if (
        dto.action !== "HELLO" &&
        dto.action !== "WAIT_RECEIPT" &&
        dto.action !== "THANKS"
      ) {
        throw new BadRequestException("Invalid quick reply action");
      }

      return await this.adminService.sendTransactionQuickReply(id, dto.action);
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      throw new BadRequestException({
        success: false,
        message: "Ошибка быстрой отправки сообщения по переводу",
        error: errorMessage,
      });
    }
  }

  @Put("transactions/:id")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async updateTransaction(
    @Param("id") id: string,
    @Body() dto: UpdateTransactionDto,
    @Req() request: { role?: string },
  ) {
    try {
      const payload =
        request.role === ROLE.OPERATOR ? { status: dto.status } : dto;
      const updated = await this.transactionService.updateAdmin(id, payload);
      return { success: true, data: updated };
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      throw new BadRequestException({
        success: false,
        message: "Ошибка при обновлении транзакции",
        error: errorMessage,
      });
    }
  }

  @Post("transactions/:id/copy")
  @Roles(ROLE.ADMIN, ROLE.OPERATOR, ROLE.SUPER_ADMIN)
  async copyTransaction(@Param("id") id: string) {
    try {
      const data = await this.transactionService.copyAdmin(id);
      return { success: true, data };
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      throw new BadRequestException({
        success: false,
        message: "Ошибка копирования транзакции",
        error: errorMessage,
      });
    }
  }

  @Delete("transactions/:id")
  @Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
  async deleteTransaction(@Param("id") id: string) {
    try {
      const result = await this.transactionService.deleteAdmin(id);
      return { success: true, ...result };
    } catch (error) {
      const errorMessage = getErrorMessage(error);
      throw new BadRequestException({
        success: false,
        message: "Ошибка при удалении транзакции",
        error: errorMessage,
      });
    }
  }

  @Get("/:adminId")
  @Roles(ROLE.SUPER_ADMIN)
  async getAdminById(@Param("adminId") adminId: string) {
    try {
      return await this.adminService.getAdminById(adminId);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      return {
        success: false,
        message: "Ошибка при получении админа",
        error: errorMessage,
      };
    }
  }

  @Put("/:adminId")
  @Roles(ROLE.SUPER_ADMIN)
  async editAdmin(
    @Param("adminId") adminId: string,
    @Body() dto: UpdateAdminDto,
    @Req() request: RequestWithCurrentUser,
  ) {
    try {
      this.assertCanAssignSuperAdminAccess(request, dto);
      return await this.adminService.editAdmin(adminId, dto);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при редактировании админа",
        error: errorMessage,
      });
    }
  }

  @Delete("/:adminId")
  @Roles(ROLE.SUPER_ADMIN)
  async deleteAdmin(@Param("adminId") adminId: string) {
    try {
      return await this.adminService.deleteAdmin(adminId);
    } catch (error) {
      const errorMessage = getErrorMessage(error);

      throw new BadRequestException({
        success: false,
        message: "Ошибка при удалении админа",
        error: errorMessage,
      });
    }
  }

  private assertCanAssignSuperAdminAccess(
    request: RequestWithCurrentUser,
    dto: CreateAdminDto | UpdateAdminDto,
  ) {
    const changesElevatedAccess =
      dto.hasSuperAdminAccess !== undefined || dto.role === ROLE.SUPER_ADMIN;
    if (
      changesElevatedAccess &&
      request.currentUser.role !== ROLE.SUPER_ADMIN
    ) {
      throw new ForbiddenException(
        "Только супер-админ может управлять правами администраторов",
      );
    }
  }
}
