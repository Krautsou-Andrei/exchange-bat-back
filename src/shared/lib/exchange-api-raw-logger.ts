import { appendFileSync, mkdirSync } from "fs";
import { inspect } from "util";
import { dirname, resolve } from "path";

type ExchangeApiRawLogPayload = {
  title: string;
  exchangeId: string;
  provider?: string;
  path?: string;
  status?: number;
  url?: string;
  data: unknown;
};

const DEFAULT_LOG_FILE = "logs/exchange-api-raw-responses.log";

export class ExchangeApiRawLogger {
  static write(payload: ExchangeApiRawLogPayload) {
    const filePath = this.getFilePath();
    const header = [
      "",
      "================================================================================",
      `[${new Date().toISOString()}] ${payload.title} / ${payload.exchangeId}${payload.provider ? ` / ${payload.provider}` : ""}`,
      payload.path ? `path: ${payload.path}` : undefined,
      payload.status ? `status: ${payload.status}` : undefined,
      payload.url ? `url: ${payload.url}` : undefined,
      "raw api response:",
    ]
      .filter(Boolean)
      .join("\n");
    const body = inspect(payload.data, {
      depth: null,
      colors: false,
      maxArrayLength: null,
      maxStringLength: null,
    });

    mkdirSync(dirname(filePath), { recursive: true });
    appendFileSync(filePath, header + "\n" + body + "\n", "utf8");
  }

  static getFilePath() {
    return resolve(process.env.EXCHANGE_API_RAW_LOG_FILE || DEFAULT_LOG_FILE);
  }
}
