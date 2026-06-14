import "dotenv/config";
import { writeFileSync } from "fs";
import { PrismaClient } from "@prisma/client";
import { createPrismaAdapter } from "src/prisma/prisma-adapter";
import {
  TELEGRAM_BUTTONS_FILE,
  TELEGRAM_MESSAGES_FILE,
} from "src/shared/texts/telegram-text-files";

const prisma = new PrismaClient({ adapter: createPrismaAdapter() });

const stringify = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

async function main() {
  const [messages, buttons] = await Promise.all([
    prisma.telegramMessage.findMany({
      orderBy: { key: "asc" },
      select: {
        key: true,
        label: true,
        text: true,
        textEn: true,
        textTh: true,
        textZh: true,
      },
    }),
    prisma.telegramButton.findMany({
      orderBy: { key: "asc" },
      select: {
        key: true,
        label: true,
        text: true,
        textEn: true,
        textTh: true,
        textZh: true,
        url: true,
      },
    }),
  ]);

  writeFileSync(TELEGRAM_MESSAGES_FILE, stringify(messages), "utf8");
  writeFileSync(TELEGRAM_BUTTONS_FILE, stringify(buttons), "utf8");

  console.log(
    `Telegram texts exported: ${messages.length} messages to ${TELEGRAM_MESSAGES_FILE}, ${buttons.length} buttons to ${TELEGRAM_BUTTONS_FILE}.`,
  );
}

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
