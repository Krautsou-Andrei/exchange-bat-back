import { PrismaPg } from "@prisma/adapter-pg";

export const createPrismaAdapter = () => {
  const url = process.env.DATABASE_URL;

  if (!url) {
    throw new Error("DATABASE_URL is not configured");
  }

  return new PrismaPg(url);
};
