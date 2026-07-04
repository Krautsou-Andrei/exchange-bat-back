import { BadRequestException, Injectable, NotFoundException } from "@nestjs/common";
import type { Prisma } from "@prisma/client";

import { PrismaService } from "src/prisma/prisma.service";

type OfficeInput = Record<string, string | number | boolean | null | undefined>;

@Injectable()
export class OfficesService {
  constructor(private readonly prisma: PrismaService) {}

  async getPublicOffices() {
    const [offices, config] = await Promise.all([
      this.prisma.office.findMany({ orderBy: [{ order: "asc" }, { createdAt: "asc" }] }),
      this.prisma.diditConfig.findUnique({ where: { id: "default" } }),
    ]);
    const defaults = {
      start: config?.exchangeWorkStartTime || "10:00",
      end: config?.exchangeWorkEndTime || "23:30",
      timeZone: config?.exchangeWorkTimeZone || "UTC+7",
    };

    return offices.map((office) => {
      const start = office.workStartTime || defaults.start;
      const end = office.workEndTime || defaults.end;
      const timeZone = office.workTimeZone || defaults.timeZone;
      return {
        id: office.id,
        title: office.title,
        titleEn: office.titleEn,
        address: office.address,
        addressEn: office.addressEn,
        latitude: office.latitude,
        longitude: office.longitude,
        isOpen: office.isOpen,
        status:
          office.isOpen && this.isWithinWorkingHours(start, end, timeZone)
            ? "OPEN"
            : "CLOSED",
        workStartTime: office.isOpen ? start : null,
        workEndTime: office.isOpen ? end : null,
        workTimeZone: office.isOpen ? timeZone : null,
        imagePath: office.image ? `/offices/${office.id}/image` : null,
      };
    });
  }

  async getAdminOffices(page = 1, limit = 25) {
    const [offices, total] = await Promise.all([
      this.prisma.office.findMany({
        skip: Math.max(page - 1, 0) * limit,
        take: limit,
        orderBy: [{ order: "asc" }, { createdAt: "asc" }],
      }),
      this.prisma.office.count(),
    ]);
    return { data: offices.map((office) => this.toAdminOffice(office)), total };
  }

  async getAdminOffice(id: string) {
    const office = await this.prisma.office.findUnique({ where: { id } });
    if (!office) throw new NotFoundException("Office not found");
    return this.toAdminOffice(office);
  }

  async create(input: OfficeInput, file?: Express.Multer.File) {
    if (!file) throw new BadRequestException("Office image is required");
    this.validateImage(file);
    const office = await this.prisma.office.create({
      data: {
        ...(this.normalizeInput(input, true) as Prisma.OfficeUncheckedCreateInput),
        image: file?.buffer,
        imageMimeType: file?.mimetype,
      },
    });
    return this.toAdminOffice(office);
  }

  async update(id: string, input: OfficeInput, file?: Express.Multer.File) {
    await this.getAdminOffice(id);
    this.validateImage(file);
    const office = await this.prisma.office.update({
      where: { id },
      data: {
        ...(this.normalizeInput(input, false) as Prisma.OfficeUncheckedUpdateInput),
        ...(file ? { image: file.buffer, imageMimeType: file.mimetype } : {}),
      },
    });
    return this.toAdminOffice(office);
  }

  async remove(id: string) {
    return this.toAdminOffice(await this.prisma.office.delete({ where: { id } }));
  }

  async getImage(id: string) {
    const office = await this.prisma.office.findUnique({
      where: { id },
      select: { image: true, imageMimeType: true },
    });
    if (!office?.image) throw new NotFoundException("Office image not found");
    return { buffer: office.image, mimeType: office.imageMimeType || "image/jpeg" };
  }

  private normalizeInput(input: OfficeInput, create: boolean) {
    const text = (key: string, required = false) => {
      const value = input[key];
      if (value === undefined && !create) return undefined;
      const result = String(value ?? "").trim();
      if (required && !result) throw new BadRequestException(`${key} is required`);
      return result || null;
    };
    const number = (key: string, fallback?: number) => {
      const value = input[key];
      if ((value === undefined || value === "") && !create) return undefined;
      const result = value === undefined || value === "" ? fallback : Number(value);
      if (result === undefined || !Number.isFinite(result)) {
        throw new BadRequestException(`${key} must be a number`);
      }
      return result;
    };

    return {
      title: text("title", true),
      titleEn: text("titleEn"),
      address: text("address", true),
      addressEn: text("addressEn"),
      latitude: number("latitude"),
      longitude: number("longitude"),
      workStartTime: text("workStartTime"),
      workEndTime: text("workEndTime"),
      workTimeZone: text("workTimeZone"),
      isOpen:
        input.isOpen === undefined
          ? create
          : input.isOpen === true || input.isOpen === "true",
      order: number("order", 0),
    };
  }

  private validateImage(file?: Express.Multer.File) {
    if (!file) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.mimetype)) {
      throw new BadRequestException("Only JPEG, PNG and WEBP images are allowed");
    }
    if (file.size > 5 * 1024 * 1024) {
      throw new BadRequestException("Image must be smaller than 5 MB");
    }
  }

  private isWithinWorkingHours(start: string, end: string, timeZone: string) {
    const minutes = (value: string) => {
      const match = /^(\d{1,2}):(\d{2})$/.exec(value);
      return match ? Number(match[1]) * 60 + Number(match[2]) : null;
    };
    const startMinutes = minutes(start);
    const endMinutes = minutes(end);
    if (startMinutes === null || endMinutes === null) return false;

    const match = /^UTC([+-]\d{1,2})(?::(\d{2}))?$/.exec(timeZone);
    const hours = match ? Number(match[1]) : 0;
    const offset = hours * 60 + Math.sign(hours) * Number(match?.[2] || 0);
    const now = new Date();
    const current = ((now.getUTCHours() * 60 + now.getUTCMinutes() + offset) % 1440 + 1440) % 1440;

    return startMinutes <= endMinutes
      ? current >= startMinutes && current < endMinutes
      : current >= startMinutes || current < endMinutes;
  }

  private toAdminOffice(office: {
    id: string;
    title: string;
    titleEn: string | null;
    address: string;
    addressEn: string | null;
    latitude: number;
    longitude: number;
    workStartTime: string | null;
    workEndTime: string | null;
    workTimeZone: string | null;
    isOpen: boolean;
    order: number;
    image: Uint8Array | null;
    createdAt: Date;
    updatedAt: Date;
  }) {
    const { image, ...data } = office;
    return { ...data, imagePath: image ? `/offices/${office.id}/image` : null };
  }
}
