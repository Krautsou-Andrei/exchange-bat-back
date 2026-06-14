import "dotenv/config";
import { PrismaClient } from "@prisma/client";
import { createPrismaAdapter } from "src/prisma/prisma-adapter";
import {
  readTelegramButtonFile,
  readTelegramMessageFile,
} from "src/shared/texts/telegram-text-files";

const prisma = new PrismaClient({ adapter: createPrismaAdapter() });
const force = process.argv.includes("--force");
const messageCatalog = readTelegramMessageFile();
const buttonCatalog = readTelegramButtonFile();

const pickExistingOrCatalog = <T>(
  existingValue: T | null | undefined,
  catalogValue: T | null | undefined,
) => (force || existingValue === null || existingValue === undefined || existingValue === ""
  ? catalogValue
  : existingValue);

async function syncMessages() {
  for (const item of messageCatalog) {
    const existing = await prisma.telegramMessage.findUnique({
      where: { key: item.key },
    });

    await prisma.telegramMessage.upsert({
      where: { key: item.key },
      create: {
        key: item.key,
        label: item.label,
        text: item.text,
        textEn: item.textEn || item.text,
        textTh: item.textTh || item.text,
        textZh: item.textZh || item.text,
      },
      update: {
        label: pickExistingOrCatalog(existing?.label, item.label),
        text: pickExistingOrCatalog(existing?.text, item.text) || item.text,
        textEn: pickExistingOrCatalog(existing?.textEn, item.textEn || item.text),
        textTh: pickExistingOrCatalog(existing?.textTh, item.textTh || item.text),
        textZh: pickExistingOrCatalog(existing?.textZh, item.textZh || item.text),
      },
    });
  }
}

async function syncButtons() {
  for (const item of buttonCatalog) {
    const existing = await prisma.telegramButton.findUnique({
      where: { key: item.key },
    });

    await prisma.telegramButton.upsert({
      where: { key: item.key },
      create: {
        key: item.key,
        label: item.label,
        text: item.text,
        textEn: item.textEn || item.text,
        textTh: item.textTh || item.text,
        textZh: item.textZh || item.text,
        url: item.url,
      },
      update: {
        label: pickExistingOrCatalog(existing?.label, item.label),
        text: pickExistingOrCatalog(existing?.text, item.text) || item.text,
        textEn: pickExistingOrCatalog(existing?.textEn, item.textEn || item.text),
        textTh: pickExistingOrCatalog(existing?.textTh, item.textTh || item.text),
        textZh: pickExistingOrCatalog(existing?.textZh, item.textZh || item.text),
        url: pickExistingOrCatalog(existing?.url, item.url) || item.url,
      },
    });
  }
}

async function main() {
  await syncMessages();
  await syncButtons();

  console.log(
    `Telegram texts synced: ${messageCatalog.length} messages, ${buttonCatalog.length} buttons${force ? " (forced)" : ""}.`,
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
