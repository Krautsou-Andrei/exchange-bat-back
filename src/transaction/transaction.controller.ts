import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Req,
} from "@nestjs/common";

import { RequestWithCurrentUser } from "src/shared/types/requestWithUser";
import {
  CreateTransactionDto,
  GetTransactionHistoryDto,
  UpdateTransactionDto,
} from "./dto/transaction.dto";
import { TransactionService } from "./transaction.service";

@Controller("transaction")
export class TransactionController {
  constructor(private readonly transactionService: TransactionService) {}

  @Get()
  findMyHistory(
    @Req() req: RequestWithCurrentUser,
    @Query() query: GetTransactionHistoryDto,
  ) {
    return this.transactionService.findMyHistory(req.currentUser.id, query);
  }

  @Get("/:id")
  findMyOne(@Req() req: RequestWithCurrentUser, @Param("id") id: string) {
    return this.transactionService.findMyOne(req.currentUser.id, id);
  }

  @Post("/create")
  create(
    @Req() req: RequestWithCurrentUser,
    @Body() dto: CreateTransactionDto,
  ) {
    return this.transactionService.create(req.currentUser.id, dto);
  }

  @Patch("/:id")
  update(
    @Req() req: RequestWithCurrentUser,
    @Param("id") id: string,
    @Body() dto: UpdateTransactionDto,
  ) {
    return this.transactionService.update(req.currentUser.id, id, dto);
  }

  @Delete("/:id")
  delete(@Req() req: RequestWithCurrentUser, @Param("id") id: string) {
    return this.transactionService.delete(req.currentUser.id, id);
  }
}
