/* eslint-disable no-console */
import {
  HttpException,
  Injectable,
  OnModuleDestroy,
  OnModuleInit,
} from "@nestjs/common";
import { Prisma, STATUS_EXCHANGE } from "@prisma/client";
import { NotificationService } from "src/notification/notification.service";
import { PrismaService } from "src/prisma/prisma.service";
import { PAYMENT_PROVIDERS } from "src/shared/constants/currencies";
import { mapCallbackStatus } from "src/shared/lib/map-callback-status";
import {
  NspkPaymentStatusItem,
  RubPaymentProviderService,
} from "./rub-payment-provider.service";
import { ExchangeService } from "./exchange.service";
import { ReferralService } from "src/referral/referral.service";

const NSPK_AUTO_CANCEL_AFTER_MS = 12 * 60 * 1000;
const ARBIPAY_AUTO_CANCEL_AFTER_MS = 30 * 60 * 1000;
const MULTIFLOW_AUTO_CANCEL_AFTER_MS = 15 * 60 * 1000;
const DOVERKAPAY_AUTO_CANCEL_AFTER_MS = 15 * 60 * 1000;
const PROVIDER_RECONCILE_AFTER_MS = 12 * 60 * 1000;
// ARBIPAY webhooks are the fast path, but a missed webhook must not leave a
// paid exchange waiting for the 12-minute legacy reconciliation window.
const ARBIPAY_RECONCILE_AFTER_MS = 2 * 60 * 1000;
const TWO_CAN_RECONCILE_AFTER_MS = 2 * 60 * 1000;
const MULTIFLOW_RECONCILE_AFTER_MS = 2 * 60 * 1000;
const DOVERKAPAY_RECONCILE_AFTER_MS = 2 * 60 * 1000;
const NSPK_AUTO_CANCEL_TICK_MS = 2 * 60 * 1000;

type PaymentWithExchange = Prisma.PaymentGetPayload<{
  include: { exchange: true };
}>;

@Injectable()
export class ExchangePaymentAutoCancelService
  implements OnModuleInit, OnModuleDestroy
{
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly rubPaymentProvider: RubPaymentProviderService,
    private readonly notification: NotificationService,
    private readonly exchangeService: ExchangeService,
    private readonly referralService: ReferralService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(
      () => void this.processExpiredNspkPayments(),
      NSPK_AUTO_CANCEL_TICK_MS,
    );
    void this.processExpiredNspkPayments();
  }

  onModuleDestroy() {
    if (this.timer) {
      clearInterval(this.timer);
    }
  }

  private async processExpiredNspkPayments() {
    if (this.running) {
      return;
    }

    this.running = true;

    try {
      const now = Date.now();
      const nspkCutoff = new Date(now - PROVIDER_RECONCILE_AFTER_MS);
      const arbipayCutoff = new Date(now - ARBIPAY_RECONCILE_AFTER_MS);
      const twoCanCutoff = new Date(now - TWO_CAN_RECONCILE_AFTER_MS);
      const multiflowCutoff = new Date(now - MULTIFLOW_RECONCILE_AFTER_MS);
      const doverkaPayCutoff = new Date(now - DOVERKAPAY_RECONCILE_AFTER_MS);
      const payments = await this.prisma.payment.findMany({
        where: {
          statusPayment: {
            in: [STATUS_EXCHANGE.IN_PROGRESS, STATUS_EXCHANGE.WAIT_BANK],
          },
          OR: [
            {
              provider: PAYMENT_PROVIDERS.RUB_ARBIPAY,
              updatedAt: { lte: arbipayCutoff },
            },
            {
              provider: PAYMENT_PROVIDERS.RUB_2CAN,
              updatedAt: { lte: twoCanCutoff },
            },
            {
              provider: PAYMENT_PROVIDERS.RUB_MULTIFLOW,
              updatedAt: { lte: multiflowCutoff },
            },
            {
              provider: PAYMENT_PROVIDERS.RUB_DOVERKAPAY,
              updatedAt: { lte: doverkaPayCutoff },
            },
            {
              provider: PAYMENT_PROVIDERS.RUB_NSPK,
              updatedAt: { lte: nspkCutoff },
            },
          ],
          AND: [
            { OR: [{ qrUrl: { not: null } }, { paymentUrl: { not: null } }] },
          ],
        },
        include: { exchange: true },
        orderBy: { updatedAt: "asc" },
        take: 50,
      });

      for (const payment of payments) {
        await this.processExpiredPayment(payment).catch((error) => {
          console.error("[rub-payment] provider reconciliation failed", {
            paymentId: payment.id,
            externalId: payment.externalId,
            providerPaymentId: payment.providerPaymentId,
            ...this.getErrorSummary(error),
          });
        });
      }
    } finally {
      this.running = false;
    }
  }

  private async processExpiredPayment(payment: PaymentWithExchange) {
    const currentPayment = await this.prisma.payment.findUnique({
      where: { id: payment.id },
      include: { exchange: true },
    });

    if (
      !currentPayment ||
      (currentPayment.statusPayment !== STATUS_EXCHANGE.IN_PROGRESS &&
        currentPayment.statusPayment !== STATUS_EXCHANGE.WAIT_BANK)
    ) {
      return;
    }

    const isArbipay = currentPayment.provider === PAYMENT_PROVIDERS.RUB_ARBIPAY;
    const isTwoCan = currentPayment.provider === PAYMENT_PROVIDERS.RUB_2CAN;
    const isMultiflow =
      currentPayment.provider === PAYMENT_PROVIDERS.RUB_MULTIFLOW;
    const isDoverkaPay =
      currentPayment.provider === PAYMENT_PROVIDERS.RUB_DOVERKAPAY;
    const providerStatus = isArbipay
      ? await this.rubPaymentProvider.getArbipayPaymentStatus(
          currentPayment.providerPaymentId || currentPayment.paymentId || "",
        )
      : isTwoCan
        ? await this.rubPaymentProvider.getTwoCanPaymentStatus(
            currentPayment.providerPaymentId || currentPayment.paymentId || "",
          )
        : isMultiflow
          ? await this.rubPaymentProvider.getMultiflowPaymentStatus(
              currentPayment.providerPaymentId ||
                currentPayment.paymentId ||
                "",
              this.getMultiflowPaymentTestMode(currentPayment.providerPayload),
            )
          : isDoverkaPay
            ? await this.rubPaymentProvider.getDoverkaPayPaymentStatus(
                currentPayment.providerPaymentId ||
                  currentPayment.paymentId ||
                  currentPayment.externalId,
              )
            : await this.rubPaymentProvider.getNspkPaymentStatus(
                currentPayment.externalId,
              );
    const status = this.mapProviderStatus(providerStatus);

    if (status === STATUS_EXCHANGE.OK) {
      if (isArbipay || isDoverkaPay) {
        await this.exchangeService.moveProviderPaymentToManualReview(
          currentPayment,
          providerStatus?.raw || {},
          providerStatus?.id || providerStatus?.providerPaymentId || undefined,
        );
        return;
      }
      await this.applyPaymentStatus(currentPayment, status, {
        status: providerStatus?.raw || null,
      });
      return;
    }

    if (
      status === STATUS_EXCHANGE.CANCELED ||
      status === STATUS_EXCHANGE.TIMEOUT ||
      status === STATUS_EXCHANGE.ERROR_BANK ||
      status === STATUS_EXCHANGE.ERROR_ANTIFRAUD
    ) {
      await this.applyPaymentStatus(currentPayment, status, {
        status: providerStatus?.raw || null,
      });
      return;
    }

    // ARBIPAY has a 30-minute payment lifetime and no cancel endpoint in the
    // documented API. Keep reconciling until that timeout instead of marking
    // a still-pending QR as canceled after NSPK's 12-minute cutoff.
    const pendingLifetimeMs = isMultiflow
      ? MULTIFLOW_AUTO_CANCEL_AFTER_MS
      : isDoverkaPay
        ? DOVERKAPAY_AUTO_CANCEL_AFTER_MS
        : ARBIPAY_AUTO_CANCEL_AFTER_MS;
    if (
      (isArbipay || isTwoCan || isMultiflow || isDoverkaPay) &&
      Date.now() - currentPayment.updatedAt.getTime() < pendingLifetimeMs
    ) {
      return;
    }

    if (isArbipay || isTwoCan || isMultiflow || isDoverkaPay) {
      await this.applyPaymentStatus(
        currentPayment,
        STATUS_EXCHANGE.TIMEOUT,
        {
          status: providerStatus?.raw || null,
          reason: isMultiflow
            ? "multiflow_timeout_after_15_minutes"
            : isDoverkaPay
              ? "doverkapay_timeout_after_15_minutes"
              : isTwoCan
                ? "2can_timeout_after_30_minutes"
                : "arbipay_timeout_after_30_minutes",
        },
        providerStatus?.id || currentPayment.providerPaymentId || undefined,
      );
      return;
    }

    const providerPaymentId =
      providerStatus?.id ||
      currentPayment.providerPaymentId ||
      currentPayment.paymentId;
    let cancelResponse: Record<string, unknown> | null = null;

    if (providerPaymentId) {
      try {
        cancelResponse =
          await this.rubPaymentProvider.cancelNspkPayment(providerPaymentId);
      } catch (error) {
        const freshProviderStatus =
          await this.rubPaymentProvider.getNspkPaymentStatus(
            currentPayment.externalId,
          );
        const freshStatus = this.mapProviderStatus(freshProviderStatus);

        if (freshStatus === STATUS_EXCHANGE.OK) {
          await this.applyPaymentStatus(
            currentPayment,
            STATUS_EXCHANGE.OK,
            {
              status: freshProviderStatus?.raw || providerStatus?.raw || null,
              cancelError: this.getErrorSummary(error),
              reason: "provider_payment_was_paid_before_auto_cancel",
            },
            freshProviderStatus?.id || providerPaymentId,
          );
          return;
        }

        await this.applyPaymentStatus(
          currentPayment,
          freshStatus === STATUS_EXCHANGE.IN_PROGRESS
            ? STATUS_EXCHANGE.CANCELED
            : freshStatus,
          {
            status: freshProviderStatus?.raw || providerStatus?.raw || null,
            cancelError: this.getErrorSummary(error),
            reason: "auto_cancel_provider_cancel_rejected",
          },
          freshProviderStatus?.id || providerPaymentId,
        );
        return;
      }
    }

    await this.applyPaymentStatus(
      currentPayment,
      STATUS_EXCHANGE.CANCELED,
      {
        status: providerStatus?.raw || null,
        cancel: cancelResponse,
        reason: "auto_cancel_after_12_minutes_without_success_status",
      },
      providerPaymentId || undefined,
    );
  }

  private mapProviderStatus(statusItem: NspkPaymentStatusItem | null) {
    const status = mapCallbackStatus(
      statusItem?.status || statusItem?.providerStatus || undefined,
    );

    if (!statusItem || statusItem.error) {
      return STATUS_EXCHANGE.IN_PROGRESS;
    }

    return status;
  }

  private async applyPaymentStatus(
    payment: PaymentWithExchange,
    status: STATUS_EXCHANGE,
    payload: Record<string, unknown>,
    providerPaymentId?: string,
  ) {
    const updatedPayment = await this.prisma.payment.update({
      where: { id: payment.id },
      data: {
        statusPayment: status,
        callbackPayload: this.toJsonInput(payload),
        ...(providerPaymentId
          ? { paymentId: providerPaymentId, providerPaymentId }
          : {}),
      },
      include: { exchange: true },
    });

    const updatedExchange = updatedPayment.exchange
      ? await this.prisma.exchange.update({
          where: { id: updatedPayment.exchange.id },
          data: { statusExchange: status },
        })
      : null;

    await this.notification.updatePaymentByStatus(updatedPayment, status, {
      userIds: [updatedPayment.userId],
    });
    await this.exchangeService.syncExternalPaymentStatus(
      updatedPayment.id,
      status,
    );
    if (status === STATUS_EXCHANGE.OK && updatedExchange) {
      await this.referralService.processReferralPayment(updatedExchange);
    }
  }

  private toJsonInput(value: unknown): Prisma.InputJsonValue {
    return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
  }

  private getMultiflowPaymentTestMode(
    value: Prisma.JsonValue | null | undefined,
  ): boolean | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return undefined;
    }
    const payload = value as Record<string, unknown>;
    if (typeof payload.testMode === "boolean") return payload.testMode;
    for (const child of Object.values(payload)) {
      const testMode = this.getMultiflowPaymentTestMode(
        child as Prisma.JsonValue,
      );
      if (testMode !== undefined) return testMode;
    }
    return undefined;
  }

  private getErrorSummary(error: unknown) {
    if (error instanceof HttpException) {
      return {
        message: error.message,
        response: error.getResponse(),
        status: error.getStatus(),
      };
    }

    return {
      message: error instanceof Error ? error.message : String(error),
    };
  }
}
