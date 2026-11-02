import { TelegramButtonService } from "./telegram-button.service";

describe("TelegramButtonService support quick replies", () => {
  const previousAdminAppUrl = process.env.ADMIN_APP_URL;

  beforeEach(() => {
    process.env.ADMIN_APP_URL = "https://admin.example";
  });

  afterEach(() => {
    if (previousAdminAppUrl === undefined) {
      delete process.env.ADMIN_APP_URL;
      return;
    }

    process.env.ADMIN_APP_URL = previousAdminAppUrl;
  });

  it("places cancel immediately before opening the admin panel", async () => {
    const service = new TelegramButtonService(
      {
        telegramButton: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
      } as never,
      {
        getTemplateLabel: jest.fn(
          async (_key: string, fallback: string) => fallback,
        ),
      } as never,
    );

    const keyboard = await service.adminExchangeActions("ru", "user-id");
    const callbacks = keyboard
      .map((row) => row[0])
      .filter(
        (button): button is { text: string; callback_data: string } =>
          "callback_data" in button,
      )
      .map((button) => button.callback_data);

    expect(callbacks.slice(-3)).toEqual([
      "support_quick_reply:FAREWELL_3:user-id",
      "support_quick_reply:COMPLETE_SILENTLY:user-id",
      "support_quick_reply:CANCEL:user-id",
    ]);
    expect(keyboard.at(-1)?.[0]).toMatchObject({
      url: expect.stringContaining("/exchange"),
    });
  });
});
