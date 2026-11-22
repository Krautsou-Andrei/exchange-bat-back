import axios from "axios";
import { createHmac, generateKeyPairSync } from "crypto";

import { RubPaymentProviderService } from "./rub-payment-provider.service";

describe("RubPaymentProviderService ARBIPAY", () => {
  const { privateKey, publicKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
  });
  const privatePem = privateKey
    .export({ type: "pkcs8", format: "pem" })
    .toString();
  const publicPem = publicKey
    .export({ type: "spki", format: "pem" })
    .toString();
  const originalEnv = { ...process.env };
  const prisma = {
    diditConfig: {
      upsert: jest.fn().mockResolvedValue({
        rubPaymentProvider: "ARBIPAY",
        rubUsdtRateSource: "CBR",
      }),
    },
  };
  let service: RubPaymentProviderService;

  beforeEach(() => {
    process.env.ARBIPAY_API_URL = "https://arbipay.test";
    process.env.ARBIPAY_CLIENT_ID = "555";
    process.env.ARBIPAY_PRIVATE_KEY_BASE64 =
      Buffer.from(privatePem).toString("base64");
    process.env.ARBIPAY_WEBHOOK_SECRET = "webhook-secret";
    service = new RubPaymentProviderService(prisma as never);
    jest.restoreAllMocks();
  });

  afterAll(() => {
    process.env = originalEnv;
  });

  it("creates a RUB QR without calling the ARBIPAY rates endpoint", async () => {
    const post = jest.spyOn(axios, "post").mockResolvedValue({
      data: {
        id: 2826,
        payment_method: 1,
        input_currency: "RUB",
        input_amount: 1000,
        payment_status: "INITIALIZED",
        qr_link: "https://qr.example/2826",
        payment_link: "https://arbipay.example/2826",
      },
    } as never);
    const get = jest.spyOn(axios, "get");

    const result = await service.createPayment({
      externalId: "order-1",
      amount: 1000,
      callbackUrl: "https://api.example/callback",
      provider: "ARBIPAY",
      rateSource: "RAPIRA",
    });

    expect(result.providerPaymentId).toBe("2826");
    expect(result.qrUrl).toBe("https://qr.example/2826");
    expect(post).toHaveBeenCalledWith(
      "https://arbipay.test/api/payments/",
      undefined,
      expect.objectContaining({
        headers: { Authorization: expect.stringMatching(/^Bearer /) },
      }),
    );
    expect(get).not.toHaveBeenCalled();

    const token = String(post.mock.calls[0][2]?.headers?.Authorization).slice(
      7,
    );
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1], "base64url").toString(),
    );
    expect(payload.client_id).toBe("555");
    expect(payload.data).toMatchObject({
      input_amount: 1000,
      input_currency_code: "RUB",
      payment_method: 1,
    });
  });

  it("accepts a base64-encoded PEM key from deployment environment", async () => {
    process.env.ARBIPAY_PRIVATE_KEY_BASE64 =
      Buffer.from(privatePem).toString("base64");
    jest.spyOn(axios, "post").mockResolvedValue({
      data: {
        id: 2827,
        payment_method: 1,
        payment_status: "INITIALIZED",
        qr_link: "https://qr.example/2827",
        payment_link: "https://arbipay.example/2827",
      },
    } as never);

    await expect(
      service.createPayment({
        externalId: "order-base64-key",
        amount: 1000,
        callbackUrl: "https://api.example/callback",
        provider: "ARBIPAY",
      }),
    ).resolves.toMatchObject({ providerPaymentId: "2827" });
  });

  it.each([
    {
      provider: "CBR" as const,
      prepare: () => {
        process.env.RUB_PAYMENT_API_URL = "https://sbp.test/pay";
        process.env.RUB_PAYMENT_API_KEY_AUTH = "api-key";
        process.env.RUB_PAYMENT_TERMINAL_NAME = "terminal";
        process.env.RUB_PAYMENT_TERMINAL_KEY = "terminal-key";
      },
      response: {
        data: { url_pay: "https://sbp.test/qr" },
        headers: {},
      },
      expectedUrl: "https://sbp.test/pay",
    },
    {
      provider: "RAPIRA" as const,
      prepare: () => {
        process.env.NSPK_PAYMENT_API_URL = "https://rapira.test";
        process.env.NSPK_PAYMENT_NAME = "merchant";
        process.env.NSPK_PAYMENT_MERCHANT = "merchant-id";
        process.env.NSPK_PAYMENT_SECRET = "secret";
      },
      response: {
        data: {
          id: "rapira-payment",
          paymentUrl: "https://rapira.test/pay",
          qrPayload: "https://rapira.test/qr-payload",
        },
      },
      expectedUrl: "https://rapira.test/api/v1/payments",
    },
  ])(
    "creates a $provider QR without requiring ARBIPAY settings",
    async ({ provider, prepare, response, expectedUrl }) => {
      delete process.env.ARBIPAY_CLIENT_ID;
      delete process.env.ARBIPAY_PRIVATE_KEY_BASE64;
      prepare();
      const post = jest
        .spyOn(axios, "post")
        .mockResolvedValue(response as never);

      const result = await service.createPayment({
        externalId: "order-legacy",
        amount: 1000,
        callbackUrl: "https://api.example/callback",
        provider,
      });

      expect(result.qrUrl || result.paymentUrl).toBeTruthy();
      expect(post.mock.calls[0][0]).toBe(expectedUrl);
    },
  );

  it("reads status by payment id", async () => {
    jest.spyOn(axios, "get").mockResolvedValue({
      data: {
        id: 2826,
        payment_status: "SUCCESS",
        qr_link: "https://qr.example/2826",
      },
    } as never);

    const result = await service.getArbipayPaymentStatus("2826");

    expect(result).toMatchObject({
      id: "2826",
      providerPaymentId: "2826",
      status: "SUCCESS",
      qrUrl: "https://qr.example/2826",
    });
    expect(axios.get).toHaveBeenCalledWith(
      "https://arbipay.test/api/payments/2826",
      expect.objectContaining({
        headers: { Authorization: expect.stringMatching(/^Bearer /) },
      }),
    );
  });

  it("creates a test 2can SBP payment and keeps the hosted URL in both fields", async () => {
    process.env.TWO_CAN_API_URL = "https://2can.test";
    process.env.TWO_CAN_SHOP_ID = "shop-id";
    process.env.TWO_CAN_SECRET_KEY = "secret-key";
    process.env.TWO_CAN_RETURN_URL = "https://app.example/payment-return";
    process.env.RUB_PAYMENT_CALLBACK_URL =
      "https://api.example/payment/callback";
    delete process.env.TWO_CAN_CALLBACK_URL;
    process.env.TWO_CAN_TEST_MODE = "true";
    const post = jest.spyOn(axios, "post").mockResolvedValue({
      data: {
        transaction: {
          uid: "2can-payment-id",
          status: "pending",
          form: { action: "https://2can.test/payment-link" },
        },
      },
    } as never);

    const result = await service.createPayment({
      externalId: "order-2can",
      amount: 1000.5,
      callbackUrl: "https://api.example/payment/callback",
      provider: "TWO_CAN",
      description: "Оплата QR",
      customer: {
        id: "user-db-id",
        externalId: "telegram-id",
        firstName: "Иван",
        lastName: "Иванов",
        email: "ivan@example.com",
        phone: "+79991234567",
        address: "Москва, ул. Пример, 1",
        idNumber: "1234 567890",
      },
    });

    expect(result).toMatchObject({
      provider: "2can",
      providerPaymentId: "2can-payment-id",
      paymentUrl: "https://2can.test/payment-link",
      qrUrl: "https://2can.test/payment-link",
      status: "pending",
    });
    expect(post).toHaveBeenCalledWith(
      "https://2can.test/beyag/transactions/payments",
      {
        request: expect.objectContaining({
          amount: 100050,
          currency: "RUB",
          test: true,
          description: "Оплата QR; UID:user-db-id",
          tracking_id: "order-2can",
          notification_url: "https://api.example/payment/callback",
          customer: {
            id: "user-db-id",
            external_id: "telegram-id",
            first_name: "Иван",
            last_name: "Иванов",
            email: "ivan@example.com",
            phone: "+79991234567",
            address: "Москва, ул. Пример, 1",
            id_number: "1234 567890",
          },
          method: { type: "sbp" },
        }),
      },
      expect.objectContaining({
        auth: { username: "shop-id", password: "secret-key" },
      }),
    );
  });

  it("accepts a valid webhook signature and rejects a modified payload", () => {
    const payload = {
      id: 2826,
      metadata: { order_id: "order-1" },
      payment_status: "SUCCESS",
    };
    const canonical = JSON.stringify({
      id: 2826,
      metadata: { order_id: "order-1" },
      payment_status: "SUCCESS",
    });
    const signature = createHmac("sha256", "webhook-secret")
      .update(canonical)
      .digest("hex");

    expect(service.verifyArbipayWebhook(payload, signature)).toBe(true);
    expect(
      service.verifyArbipayWebhook(
        { ...payload, payment_status: "FAILED" },
        signature,
      ),
    ).toBe(false);
    expect(publicPem).toContain("BEGIN PUBLIC KEY");
  });

  it("accepts a signature calculated from the exact raw webhook body", () => {
    const payload = {
      payment_status: "SUCCESS",
      metadata: { order_id: "order-1", source: "arbipay" },
      id: 2826,
    };
    const rawBody = JSON.stringify(payload);
    const signature = createHmac("sha256", "webhook-secret")
      .update(rawBody)
      .digest("hex");

    const inspection = service.inspectArbipayWebhookSignature(
      payload,
      signature,
      rawBody,
    );

    expect(inspection).toMatchObject({
      accepted: true,
      rawBodyAvailable: true,
      matchingAlgorithm: "raw-body",
    });
  });
});

describe("RubPaymentProviderService DoverkaPay", () => {
  const originalEnv = { ...process.env };

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  it("creates an SBP QR with the locally calculated RUB amount", async () => {
    process.env.DOVERKAPAY_API_URL = "https://api.doverkapay.test";
    process.env.DOVERKAPAY_API_KEY = "dpk_test_key";
    jest.spyOn(axios, "get").mockResolvedValue({
      status: 200,
      headers: {},
      data: [{ currency_id: 3, currency_name: "US dollar", symbol: "USD" }],
    } as never);
    const post = jest.spyOn(axios, "post").mockResolvedValue({
      data: {
        id: 42,
        order_transaction_id: "order-doverka",
        link: "https://qr.nspk.ru/doverka",
        public_link: "https://doverkapay.example/pay/42",
        status: "PENDING",
        requires_verification: false,
      },
    } as never);
    const service = new RubPaymentProviderService({} as never);

    const result = await service.createPayment({
      externalId: "order-doverka",
      amount: 1500.5,
      currency: "RUB",
      callbackUrl: "https://api.example/callback",
      provider: "DOVERKAPAY",
      rateSource: "CBR",
    });

    expect(result).toMatchObject({
      provider: "doverkapay",
      providerPaymentId: "order-doverka",
      paymentUrl: "https://qr.nspk.ru/doverka",
      qrUrl: "https://qr.nspk.ru/doverka",
    });
    expect(post).toHaveBeenCalledWith(
      "https://api.doverkapay.test/v1/payments",
      expect.objectContaining({
        currency_id: 3,
        amount_rub: "1500.50",
        order_transaction_id: "order-doverka",
        require_verification: false,
        payment_method: "SBP",
      }),
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer dpk_test_key",
        }),
      }),
    );
    const request = post.mock.calls[0][1] as Record<string, unknown>;
    expect(request).not.toHaveProperty("amount");
  });

  it("checks payment status by order transaction id, not DoverkaPay numeric id", async () => {
    process.env.DOVERKAPAY_API_URL = "https://api.doverkapay.test";
    process.env.DOVERKAPAY_API_KEY = "dpk_test_key";
    const get = jest.spyOn(axios, "get").mockResolvedValue({
      status: 200,
      data: {
        id: 492626,
        order_transaction_id: "order-doverka",
        status: "PAID",
      },
    } as never);
    const service = new RubPaymentProviderService({} as never);

    await expect(
      service.getDoverkaPayPaymentStatus("order-doverka"),
    ).resolves.toMatchObject({
      providerPaymentId: "order-doverka",
      status: "PAID",
    });

    expect(get).toHaveBeenCalledWith(
      "https://api.doverkapay.test/v1/payments/order-doverka",
      expect.objectContaining({
        headers: { Authorization: "Bearer dpk_test_key" },
      }),
    );
  });

  it("rejects a provider response that requires DoverkaPay KYC", async () => {
    process.env.DOVERKAPAY_API_KEY = "dpk_test_key";
    jest.spyOn(axios, "get").mockResolvedValue({
      status: 200,
      headers: {},
      data: [{ currency_id: 3, symbol: "USD" }],
    } as never);
    jest.spyOn(axios, "post").mockResolvedValue({
      data: {
        id: 43,
        status: "PENDING",
        requires_verification: true,
      },
    } as never);
    const service = new RubPaymentProviderService({} as never);

    await expect(
      service.createPayment({
        externalId: "order-requires-kyc",
        amount: 1,
        callbackUrl: "https://api.example/callback",
        provider: "DOVERKAPAY",
      }),
    ).rejects.toThrow("DoverkaPay KYC is enabled");
  });

  it("refuses to create a QR when the requested currency is unavailable", async () => {
    process.env.DOVERKAPAY_API_KEY = "dpk_test_key";
    const get = jest.spyOn(axios, "get").mockResolvedValue({
      status: 200,
      headers: {},
      data: [{ currency_id: 1, symbol: "USDT" }],
    } as never);
    const post = jest.spyOn(axios, "post");
    const service = new RubPaymentProviderService({} as never);

    await expect(
      service.createPayment({
        externalId: "order-without-rub",
        amount: 1,
        currency: "RUB",
        callbackUrl: "https://api.example/callback",
        provider: "DOVERKAPAY",
      }),
    ).rejects.toThrow("DoverkaPay has no active settlement currency USD");

    expect(get).toHaveBeenCalledWith(
      "https://api.doverkapay.com/v1/currencies",
      expect.objectContaining({
        headers: { Authorization: "Bearer dpk_test_key" },
      }),
    );
    expect(post).not.toHaveBeenCalled();
  });

  it("requests a full refund by local order transaction id", async () => {
    process.env.DOVERKAPAY_API_URL = "https://api.doverkapay.test";
    process.env.DOVERKAPAY_API_KEY = "dpk_test_key";
    const post = jest.spyOn(axios, "post").mockResolvedValue({
      status: 202,
      data: { id: "refund-1", status: "PENDING" },
    } as never);
    const service = new RubPaymentProviderService({} as never);

    await expect(
      service.createDoverkaPayRefund("order-doverka"),
    ).resolves.toEqual({ id: "refund-1", status: "PENDING" });

    expect(post).toHaveBeenCalledWith(
      "https://api.doverkapay.test/v1/refunds",
      { order_transaction_id: "order-doverka" },
      expect.objectContaining({
        headers: expect.objectContaining({
          Authorization: "Bearer dpk_test_key",
        }),
      }),
    );
  });
});
