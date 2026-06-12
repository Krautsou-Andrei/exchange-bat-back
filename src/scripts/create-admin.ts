import { PrismaClient } from "@prisma/client";
import * as argon2 from "argon2";
import { createPrismaAdapter } from "../prisma/prisma-adapter";

const prisma = new PrismaClient({ adapter: createPrismaAdapter() });

const createAdmin = async (
  username: string,
  password: string,
  isSuperAdmin: boolean,
) => {
  const hashedPassword = await argon2.hash(password);

  const role = isSuperAdmin ? "SUPER_ADMIN" : "ADMIN";

  const admin = await prisma.admin.create({
    data: {
      username,
      password: hashedPassword,
      role,
    },
  });

  console.log(`Admin created: ${admin.username}`);
};

const main = async () => {
  const args = process.argv.slice(2);

  if (args.length < 3) {
    console.error(
      "Usage: yarn create-admin <username> <password> <isSuperAdmin:true|false>",
    );
    process.exit(1);
  }

  const [username, password, isSuperAdmin] = args;

  await createAdmin(username, password, isSuperAdmin === "true");
  await prisma.$disconnect();
};

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
