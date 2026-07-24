import { Injectable } from "@nestjs/common";
import { TelegramBot, TELEGRAM_BOT_FUNCTIONALITY } from "@prisma/client";
import { Context, Markup } from "telegraf";
import {
  AccountBalanceReport,
  ExchangeApiAccountsService,
} from "src/exchange-api-accounts/exchange-api-accounts.service";
import { TelegramButtonService } from "src/shared/services/telegram-button.service";
import { TelegramMessageService } from "src/shared/services/telegram-message.service";

@Injectable()
export class TelegramBalancesBotService {
  constructor(
    private readonly exchangeApiAccounts: ExchangeApiAccountsService,
    private readonly telegramButtonService: TelegramButtonService,
    private readonly telegramMessageService: TelegramMessageService,
  ) {}

  async keyboard(config: TelegramBot) {
    return config.functionality === TELEGRAM_BOT_FUNCTIONALITY.EXCHANGE_BALANCES
      ? Markup.inlineKeyboard(await this.telegramButtonService.exchangeBalancesCheck())
      : undefined;
  }

  async check(config: TelegramBot, ctx: Context) {
    const loading = await this.telegramMessageService.renderTemplate(
      "EXCHANGE_BALANCES_CHECKING",
    );
    await ctx.reply(loading);
    const reports = await this.exchangeApiAccounts.checkAllBalances();
    const report = await this.formatReports(reports);
    await ctx.reply(report, {
      parse_mode: "HTML",
      ...(await this.keyboard(config)),
    });
  }

  private async formatReports(reports: AccountBalanceReport[]) {
    const lines = [
      await this.telegramMessageService.renderTemplate(
        "EXCHANGE_BALANCES_REPORT_TITLE",
      ),
    ];
    let total = 0;

    for (const [index, report] of reports.entries()) {
      if (index > 0) {
        lines.push("");
      }

      if (report.error) {
        lines.push(
          await this.telegramMessageService.renderTemplate(
            "EXCHANGE_BALANCES_REPORT_ERROR_ROW",
            { title: report.title, error: report.error },
          ),
        );
        continue;
      }
      total += report.totalUsd;
      lines.push(
        await this.telegramMessageService.renderTemplate(
          "EXCHANGE_BALANCES_REPORT_EXCHANGE_HEADER",
          { title: report.title },
        ),
      );
      if (report.wallets.length) {
        for (const wallet of report.wallets) {
          lines.push(
            await this.telegramMessageService.renderTemplate(
              "EXCHANGE_BALANCES_REPORT_WALLET_ROW",
              {
                wallet: wallet.wallet,
                total: wallet.error
                  ? `ошибка — ${wallet.error}`
                  : this.exchangeApiAccounts.formatMoney(wallet.totalUsd),
              },
            ),
          );
        }
      } else {
        lines.push(
          await this.telegramMessageService.renderTemplate(
            "EXCHANGE_BALANCES_REPORT_WALLET_ROW",
            {
              wallet: "WALLETS",
              total: this.exchangeApiAccounts.formatMoney(0),
            },
          ),
        );
      }
      if (report.balanceHoldUsd > 0) {
        lines.push(
          await this.telegramMessageService.renderTemplate(
            "EXCHANGE_BALANCES_REPORT_WALLET_ROW",
            {
              wallet: "Холд",
              total: `− ${this.exchangeApiAccounts.formatMoney(
                report.balanceHoldUsd,
              )}`,
            },
          ),
        );
      }
      lines.push(
        await this.telegramMessageService.renderTemplate(
          "EXCHANGE_BALANCES_REPORT_EXCHANGE_TOTAL",
          {
            total: this.exchangeApiAccounts.formatMoney(report.totalUsd),
          },
        ),
      );
    }
    lines.push(
      await this.telegramMessageService.renderTemplate(
        "EXCHANGE_BALANCES_REPORT_TOTAL",
        { total: this.exchangeApiAccounts.formatMoney(total) },
      ),
    );
    return lines.join("\n");
  }
}
