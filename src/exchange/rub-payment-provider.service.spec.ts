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

  it("reports when the provider signs JSON without key sorting", () => {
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
      accepted: false,
      rawBodyAvailable: true,
      matchingAlgorithm: "json-stringify",
    });
  });
});
