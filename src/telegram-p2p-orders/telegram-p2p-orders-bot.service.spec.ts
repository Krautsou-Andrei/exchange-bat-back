import { EXCHANGE_API_PROVIDER } from "@prisma/client";

import { P2pOpenOrdersReport } from "src/exchange-api-accounts/exchange-api-accounts.service";
import { TelegramP2pOrdersBotService } from "./telegram-p2p-orders-bot.service";

describe("TelegramP2pOrdersBotService", () => {
  it("separates multiple open orders from the same account with a blank line", () => {
    const service = new TelegramP2pOrdersBotService({} as never, {} as never);
    const reports: P2pOpenOrdersReport[] = [
      {
        accountId: "account-id",
        title: "htx-p2p",
        exchangeId: EXCHANGE_API_PROVIDER.HTX,
        orders: [
          {
            orderId: "first",
            status: "OPEN",
            cryptoAmount: "18.970189",
            cryptoCurrency: "USDT",
            fiatAmount: "630.00",
            fiatCurrency: "THB",
            counterpartyName: "Andrei",
            raw: {},
          },
          {
            orderId: "second",
            status: "OPEN",
            cryptoAmount: "15.055706",
            cryptoCurrency: "USDT",
            fiatAmount: "500.00",
            fiatCurrency: "THB",
            counterpartyName: "Partner",
            raw: {},
          },
        ],
      },
    ];

    const message = service["formatReports"](reports);

    expect(message).toContain(
      "Контрагент: Andrei\n\nОрдер: <code>second</code>",
    );
  });
});
