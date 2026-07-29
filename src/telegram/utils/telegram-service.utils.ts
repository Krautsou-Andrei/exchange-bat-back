import axios from "axios";
import { Buffer } from "buffer";

export const normalizeTelegramChatId = (chatId: string) =>
  chatId
    .trim()
    .replace(/^['"]+|['"]+$/g, "")
    .replace(/\s/g, "");

export const normalizeTelegramGroupChatId = (chatId: string) => {
  const normalized = normalizeTelegramChatId(chatId);

  if (/^\d{10,}$/.test(normalized)) {
    return `-100${normalized}`;
  }

  return normalized;
};

export const getFilename = (url: string, fallback = "qr.jpg") => {
  try {
    return new URL(url).pathname.split("/").pop() || fallback;
  } catch {
    return fallback;
  }
};

export const getDataUrlFile = (value: string, filenamePrefix = "qr") => {
  const match = value.match(/^data:image\/([a-z0-9.+-]+);base64,(.+)$/i);

  if (!match) {
    return null;
  }

  const extension = match[1].replace(/[^a-z0-9]/gi, "") || "png";

  return {
    source: Buffer.from(match[2], "base64"),
    filename: `${filenamePrefix}.${extension}`,
  };
};

export const getPhotoInput = async (photoUrl: string, cookie?: string) => {
  const dataUrlFile = getDataUrlFile(photoUrl);

  if (dataUrlFile) {
    return dataUrlFile;
  }

  if (!cookie) {
    return photoUrl;
  }

  const response = await axios.get<ArrayBuffer>(photoUrl, {
    responseType: "arraybuffer",
    timeout: 15000,
    headers: {
      Cookie: cookie,
      Accept: "image/*,*/*",
    },
  });

  return {
    source: Buffer.from(response.data),
    filename: getFilename(photoUrl),
  };
};

export const getTelegramRetryAfterMs = (error: unknown) => {
  const retryAfter =
    (error as any)?.parameters?.retry_after ||
    (error as any)?.response?.parameters?.retry_after;

  return Number(retryAfter) > 0 ? Number(retryAfter) * 1000 : 0;
};

export const getTelegramStatus = (error: unknown) =>
  (error as any)?.status || (error as any)?.response?.statusCode;

export const getErrorCode = (error: unknown) =>
  (error as any)?.code || (error as any)?.errno;

export const getTelegramErrorMessage = (error: unknown) =>
  error instanceof Error ? error.message : String(error);

export const getTelegramErrorSummary = (error: unknown) => ({
  code: getErrorCode(error),
  status: getTelegramStatus(error),
  message: getTelegramErrorMessage(error),
});

export const isRetryableTelegramError = (error: unknown) => {
  const code = getErrorCode(error);
  const status = getTelegramStatus(error);

  return (
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504 ||
    [
      "ECONNRESET",
      "ETIMEDOUT",
      "ECONNREFUSED",
      "EAI_AGAIN",
      "ENOTFOUND",
      "EPIPE",
    ].includes(code || "") ||
    getTelegramErrorMessage(error).toLowerCase().includes("socket hang up")
  );
};

export const sleep = (ms: number) =>
  new Promise((resolve) => setTimeout(resolve, ms));
