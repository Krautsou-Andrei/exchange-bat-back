import { BadRequestException, Injectable } from "@nestjs/common";
import axios from "axios";
import * as QRCode from "qrcode";

/**
 * Converts provider-specific QR responses into values suitable for delivery.
 * The original provider URL is never changed in the payment/API contract.
 */
@Injectable()
export class QrImageService {
  async resolveImage(
    qrValue: string,
    options?: { cookie?: string },
  ): Promise<{
    buffer: Buffer;
    contentType: string;
  }> {
    const value = qrValue.trim();

    if (!value) {
      throw new BadRequestException("Payment provider returned no QR");
    }

    const dataUrl = this.getDataUrlBuffer(value);

    if (dataUrl) {
      return dataUrl;
    }

    if (/^https?:\/\//i.test(value)) {
      try {
        const downloaded = await this.download(value, options?.cookie);

        if (this.isImageBuffer(downloaded.buffer)) {
          return downloaded;
        }
      } catch (error) {
        console.warn("[qr-image] download failed; generating image from value", {
          message: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return {
      buffer: await this.generatePng(value),
      contentType: "image/png",
    };
  }

  async resolveImageBuffer(
    qrValue: string,
    options?: { cookie?: string },
  ): Promise<Buffer> {
    return (await this.resolveImage(qrValue, options)).buffer;
  }

  toImageSrc(value: string): string {
    const trimmed = value.trim();

    if (!trimmed) return "";
    if (/^data:image\//i.test(trimmed)) return trimmed;
    if (/^<svg[\s>]/i.test(trimmed)) {
      return `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(trimmed)}`;
    }
    if (/^https?:\/\//i.test(trimmed)) {
      return this.isImageUrl(trimmed) ? trimmed : this.buildQrImageUrl(trimmed);
    }
    if (this.isImageBase64(trimmed)) {
      return `data:${this.detectBase64ImageMime(trimmed)};base64,${trimmed.replace(/\s/g, "")}`;
    }

    return this.buildQrImageUrl(trimmed);
  }

  resolveImageSrc(value: string): string {
    return this.toImageSrc(value);
  }

  private async download(qrUrl: string, cookie?: string): Promise<{
    buffer: Buffer;
    contentType: string;
  }> {
    const response = await axios.get(qrUrl, {
      responseType: "arraybuffer",
      timeout: 10_000,
      validateStatus: () => true,
      headers: {
        Accept: "image/*,*/*;q=0.8",
        "User-Agent": "exchange-app-back/1.0",
        ...(cookie ? { Cookie: cookie } : {}),
      },
    });
    const buffer = Buffer.from(response.data);

    console.log("[qr-image] download result", {
      status: response.status,
      contentType: String(response.headers["content-type"] || ""),
      size: buffer.length,
      header: buffer.slice(0, 8).toString("hex"),
    });

    return {
      buffer,
      contentType: this.normalizeImageContentType(response.headers["content-type"]),
    };
  }

  private generatePng(value: string) {
    return QRCode.toBuffer(value, {
      type: "png",
      width: 512,
      margin: 2,
      errorCorrectionLevel: "M",
    });
  }

  private getDataUrlBuffer(value: string) {
    const match = value.match(
      /^data:(image\/[a-z0-9.+-]+);base64,(.+)$/i,
    );

    return match
      ? { buffer: Buffer.from(match[2], "base64"), contentType: match[1] }
      : null;
  }

  private isImageBuffer(buffer: Buffer): boolean {
    if (!buffer || buffer.length < 8) return false;

    const header = buffer.slice(0, 12).toString("hex").toLowerCase();
    return (
      header.startsWith("89504e47") || // PNG
      header.startsWith("ffd8ff") || // JPEG
      header.startsWith("47494638") || // GIF
      header.startsWith("52494646") // WEBP (RIFF)
    );
  }

  private isImageUrl(value: string) {
    try {
      const url = new URL(value);

      if (/api\.qrserver\.com$/i.test(url.hostname)) return true;

      return /\.(png|jpe?g|webp|gif|svg)(\?.*)?$/i.test(
        url.pathname + url.search,
      );
    } catch {
      return false;
    }
  }

  private isImageBase64(value: string) {
    const compact = value.replace(/\s/g, "");

    if (compact.length < 80 || !/^[a-z0-9+/=_-]+$/i.test(compact)) {
      return false;
    }

    return /^(iVBORw0KGgo|\/9j\/|R0lGOD|UklGR|PHN2Z)/.test(compact);
  }

  private detectBase64ImageMime(value: string) {
    const compact = value.replace(/\s/g, "");

    if (compact.startsWith("/9j/")) return "image/jpeg";
    if (compact.startsWith("R0lGOD")) return "image/gif";
    if (compact.startsWith("UklGR")) return "image/webp";
    if (compact.startsWith("PHN2Z")) return "image/svg+xml";

    return "image/png";
  }

  private normalizeImageContentType(value: unknown) {
    const contentType = String(value || "").split(";", 1)[0].trim();

    return /^image\//i.test(contentType) ? contentType : "image/png";
  }

  private buildQrImageUrl(payload: string) {
    return `https://api.qrserver.com/v1/create-qr-code/?size=480x480&data=${encodeURIComponent(
      payload,
    )}`;
  }
}
