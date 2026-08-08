import { Injectable, OnModuleDestroy, OnModuleInit } from "@nestjs/common";

import { PrismaService } from "src/prisma/prisma.service";

@Injectable()
export class SupportAutoReplyResetService
  implements OnModuleInit, OnModuleDestroy
{
  private timer?: NodeJS.Timeout;
  private isRunning = false;

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    this.timer = setInterval(() => void this.tick(), 60 * 1000);
    void this.tick();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async tick() {
    if (this.isRunning) return;
    this.isRunning = true;

    try {
      const config = await this.prisma.diditConfig.upsert({
        where: { id: "default" },
        create: { id: "default" },
        update: {},
        select: {
          exchangeWorkStartTime: true,
          exchangeWorkTimeZone: true,
          supportAutoReplyLastResetDate: true,
        },
      });
      const localNow = this.getLocalNow(
        config.exchangeWorkTimeZone || "UTC+7",
      );
      const today = this.formatLocalDate(localNow);
      const startMinutes = this.parseTimeToMinutes(
        config.exchangeWorkStartTime || "10:00",
      );
      const currentMinutes =
        localNow.getUTCHours() * 60 + localNow.getUTCMinutes();

      if (
        currentMinutes < startMinutes ||
        config.supportAutoReplyLastResetDate === today
      ) {
        return;
      }

      await this.prisma.$transaction(async (tx) => {
        const mark = await tx.diditConfig.updateMany({
          where: {
            id: "default",
            OR: [
              { supportAutoReplyLastResetDate: null },
              { supportAutoReplyLastResetDate: { not: today } },
            ],
          },
          data: { supportAutoReplyLastResetDate: today },
        });

        if (mark.count === 0) return;

        await tx.user.updateMany({
          data: { supportAutoReplyPending: true },
        });
      });
    } catch (error) {
      console.error("[support-auto-reply] daily reset failed", error);
    } finally {
      this.isRunning = false;
    }
  }

  private getLocalNow(timeZone: string) {
    const offset = this.parseUtcOffset(timeZone);

    return new Date(Date.now() + offset * 60 * 60 * 1000);
  }

  private parseUtcOffset(timeZone: string) {
    const normalized = String(timeZone || "").trim();
    const match = normalized.match(/^UTC\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?$/i);

    if (!match) return 7;

    const sign = match[1] === "-" ? -1 : 1;
    const hours = Number(match[2] || 0);
    const minutes = Number(match[3] || 0);

    return sign * (hours + minutes / 60);
  }

  private parseTimeToMinutes(value: string) {
    const match = String(value || "").match(/^(\d{1,2}):(\d{2})$/);

    if (!match) return 10 * 60;

    const hours = Math.min(Math.max(Number(match[1]), 0), 23);
    const minutes = Math.min(Math.max(Number(match[2]), 0), 59);

    return hours * 60 + minutes;
  }

  private formatLocalDate(date: Date) {
    const year = date.getUTCFullYear();
    const month = String(date.getUTCMonth() + 1).padStart(2, "0");
    const day = String(date.getUTCDate()).padStart(2, "0");

    return `${year}-${month}-${day}`;
  }
}
