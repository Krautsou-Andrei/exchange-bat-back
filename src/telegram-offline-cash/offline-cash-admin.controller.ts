import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  Req,
} from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { OFFLINE_MOVEMENT_STATUS } from "@prisma/client";
import { Roles } from "src/auth/decorators/roles.decorator";
import { ROLE } from "src/shared/types/roles";
import { RequestWithCurrentUser } from "src/shared/types/requestWithUser";
import { PublicRoute } from "src/auth/decorators/public-route.decorator";
import { Request } from "express";
import {
  CreateOfflineCashDeskDto,
  CreateOfflineCashierDto,
  CreateOfflineMovementDto,
  UpdateOfflineCashDeskDto,
  UpdateOfflineBotSettingsDto,
} from "./dto/offline-cash.dto";
import { OfflineCashService } from "./offline-cash.service";
import { TelegramOfflineCashBotService } from "./telegram-offline-cash-bot.service";

@ApiTags("Офлайн-кассы")
@ApiBearerAuth("access-token")
@Controller("admin/offline-cash")
@Roles(ROLE.ADMIN, ROLE.SUPER_ADMIN)
export class OfflineCashAdminController {
  constructor(private readonly offlineCash: OfflineCashService) {}

  @Get("cashiers")
  @ApiOperation({ summary: "Список кассиров офлайн-бота" })
  listCashiers(@Query("botId") botId?: string) {
    return this.offlineCash.listCashiers(botId);
  }

  @Get("settings")
  @Roles(ROLE.SUPER_ADMIN)
  @ApiOperation({ summary: "Список настроек офлайн-ботов" })
  listSettings() {
    return this.offlineCash.listSettings();
  }

  @Get("settings/:botId")
  @Roles(ROLE.SUPER_ADMIN)
  @ApiOperation({ summary: "Настройки Didit и Google Drive офлайн-бота" })
  getSettings(@Param("botId") botId: string) {
    return this.offlineCash.getSettings(botId);
  }

  @Put("settings/:botId")
  @Roles(ROLE.SUPER_ADMIN)
  @ApiOperation({
    summary: "Сохранить настройки Didit и Google Drive офлайн-бота",
  })
  updateSettings(
    @Param("botId") botId: string,
    @Body() dto: UpdateOfflineBotSettingsDto,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.updateSettings(botId, dto, request.currentUser.id);
  }

  @Post("cashiers")
  @ApiOperation({ summary: "Добавить кассира офлайн-бота" })
  createCashier(
    @Body() dto: CreateOfflineCashierDto,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.createCashier(dto, request.currentUser.id);
  }

  @Delete("cashiers/:id")
  @ApiOperation({ summary: "Деактивировать кассира офлайн-бота" })
  deactivateCashier(
    @Param("id") id: string,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.deactivateCashier(id, request.currentUser.id);
  }

  @Get("desks")
  @ApiOperation({ summary: "Список касс с расчётными остатками" })
  listDesks(@Query("botId") botId?: string) {
    return this.offlineCash.listDesks(botId);
  }

  @Get("desks/:id")
  @ApiOperation({ summary: "Касса, валюты и история смен" })
  getDesk(@Param("id") id: string) {
    return this.offlineCash.getDesk(id);
  }

  @Post("desks")
  @ApiOperation({ summary: "Создать кассу" })
  createDesk(
    @Body() dto: CreateOfflineCashDeskDto,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.createDesk(dto, request.currentUser.id);
  }

  @Put("desks/:id")
  @ApiOperation({ summary: "Изменить кассу или назначенного кассира" })
  updateDesk(
    @Param("id") id: string,
    @Body() dto: UpdateOfflineCashDeskDto,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.updateDesk(id, dto, request.currentUser.id);
  }

  @Post("desks/:id/currencies")
  @ApiOperation({ summary: "Добавить валюту в кассу" })
  addCurrency(
    @Param("id") id: string,
    @Body("currency") currency: string,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.addDeskCurrency(
      id,
      currency,
      request.currentUser.id,
    );
  }

  @Get("desks/:id/balances")
  @ApiOperation({ summary: "Получить расчётные остатки кассы" })
  getBalances(@Param("id") id: string) {
    return this.offlineCash.getDeskBalances(id);
  }

  @Post("desks/:id/shifts/open")
  @ApiOperation({ summary: "Открыть смену кассира" })
  openShift(
    @Param("id") id: string,
    @Body("cashierId") cashierId: string,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.openShift(id, cashierId, request.currentUser.id);
  }

  @Get("movements")
  @ApiOperation({ summary: "Список движений кассы" })
  listMovements(
    @Query("deskId") deskId?: string,
    @Query("status") status?: OFFLINE_MOVEMENT_STATUS,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    return this.offlineCash.listMovements({
      deskId,
      status,
      page: Number(page) || 1,
      limit: Number(limit) || 25,
    });
  }

  @Post("movements")
  @ApiOperation({ summary: "Создать черновик пополнения или вывода" })
  createMovement(
    @Body() dto: CreateOfflineMovementDto,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.createMovement(dto, request.currentUser.id);
  }

  @Get("exchanges")
  @ApiOperation({ summary: "Список офлайн-обменов" })
  listExchanges(
    @Query("deskId") deskId?: string,
    @Query("cashierId") cashierId?: string,
    @Query("page") page?: string,
    @Query("limit") limit?: string,
  ) {
    return this.offlineCash.listExchanges({
      deskId,
      cashierId,
      page: Number(page) || 1,
      limit: Number(limit) || 25,
    });
  }

  @Post("exchanges/:id/approve")
  @ApiOperation({ summary: "Одобрить офлайн-сделку без KYC" })
  approveExchange(
    @Param("id") id: string,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.approveExchange(id, request.currentUser.id);
  }

  @Post("exchanges/:id/reject")
  @ApiOperation({ summary: "Отклонить офлайн-сделку" })
  rejectExchange(
    @Param("id") id: string,
    @Body("reason") reason: string,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.rejectExchange(
      id,
      reason || "",
      request.currentUser.id,
    );
  }

  @Post("exchanges/:id/cancel")
  @ApiOperation({ summary: "Отменить офлайн-сделку" })
  cancelExchange(
    @Param("id") id: string,
    @Body("reason") reason: string,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.cancelExchange(
      id,
      reason || "",
      request.currentUser.id,
    );
  }

  @Post("exchanges/:id/complete")
  @ApiOperation({ summary: "Провести одобренную офлайн-сделку" })
  completeExchange(
    @Param("id") id: string,
    @Req() request: RequestWithCurrentUser,
  ) {
    return this.offlineCash.completeExchange(id, request.currentUser.id);
  }

  @Post("exchanges/:id/kyc")
  @ApiOperation({ summary: "Создать Didit KYC для офлайн-сделки" })
  createExchangeKyc(@Param("id") id: string) {
    return this.offlineCash.createExchangeKycSession(id);
  }

  @Get("exchanges/export")
  @ApiOperation({ summary: "Выгрузить отчёт офлайн-сделок в Excel" })
  async exportExchanges(
    @Query("deskId") deskId: string | undefined,
    @Query("cashierId") cashierId: string | undefined,
    @Query("status") status: string | undefined,
    @Query("from") from: string | undefined,
    @Query("to") to: string | undefined,
    @Req() request: any,
  ) {
    const file = await this.offlineCash.exportExchanges({
      deskId,
      cashierId,
      status,
      from: from ? new Date(from) : undefined,
      to: to ? new Date(to) : undefined,
    });
    request.res.setHeader(
      "Content-Type",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    request.res.setHeader(
      "Content-Disposition",
      `attachment; filename="offline-exchanges-${new Date().toISOString().slice(0, 10)}.xlsx"`,
    );
    request.res.send(file);
  }
}

@ApiTags("Офлайн-кассы")
@Controller("offline-cash/didit")
export class OfflineCashDiditController {
  constructor(
    private readonly offlineCash: OfflineCashService,
    private readonly offlineCashBot: TelegramOfflineCashBotService,
  ) {}

  @Post("webhook")
  @PublicRoute()
  @ApiOperation({ summary: "Webhook Didit для офлайн-сделок" })
  async webhook(
    @Body() payload: Record<string, unknown>,
    @Req() request: Request,
  ) {
    const result = await this.offlineCash.handleDiditWebhook(
      payload,
      request.headers,
    );
    if (result.exchangeId && (result.approved === true || result.approved === false)) {
      await this.offlineCashBot.notifyExchangeKycDecision(result.exchangeId);
    }
    return result;
  }
}
