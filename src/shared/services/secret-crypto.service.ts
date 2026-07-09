import { Injectable, InternalServerErrorException } from "@nestjs/common";
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "crypto";

@Injectable()
export class SecretCryptoService {
  private readonly prefix = "enc:v1:";

  encrypt(value?: string | null) {
    if (!value) return value ?? null;
    if (this.isEncrypted(value)) return value;

    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.getKey(), iv);
    const encrypted = Buffer.concat([
      cipher.update(value, "utf8"),
      cipher.final(),
    ]);
    const tag = cipher.getAuthTag();

    return [
      this.prefix.slice(0, -1),
      iv.toString("base64url"),
      tag.toString("base64url"),
      encrypted.toString("base64url"),
    ].join(":");
  }

  decrypt(value?: string | null) {
    if (!value) return value ?? null;
    if (!this.isEncrypted(value)) return value;

    const [, version, ivBase64, tagBase64, encryptedBase64] = value.split(":");
    if (version !== "v1" || !ivBase64 || !tagBase64 || !encryptedBase64) {
      throw new InternalServerErrorException("Invalid encrypted secret format");
    }

    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.getKey(),
      Buffer.from(ivBase64, "base64url"),
    );
    decipher.setAuthTag(Buffer.from(tagBase64, "base64url"));

    return Buffer.concat([
      decipher.update(Buffer.from(encryptedBase64, "base64url")),
      decipher.final(),
    ]).toString("utf8");
  }

  isEncrypted(value?: string | null) {
    return Boolean(value?.startsWith(this.prefix));
  }

  mask(value?: string | null) {
    return value ? "" : null;
  }

  private getKey() {
    const secret =
      process.env.SECRETS_ENCRYPTION_KEY ||
      process.env.JWT_SECRET ||
      process.env.API_KEY_SECRET;

    if (!secret) {
      throw new InternalServerErrorException(
        "SECRETS_ENCRYPTION_KEY or JWT_SECRET is required for encrypted secrets",
      );
    }

    return createHash("sha256").update(secret).digest();
  }
}
