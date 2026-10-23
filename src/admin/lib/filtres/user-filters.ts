import {
  Prisma,
  ROLE,
  START_VERIFY,
  STATUS_USER,
  STATUS_VERIFY,
  STATUS_VERIFY_ADDRESS,
  STATUS_VERIFY_PASSPORT,
} from "@prisma/client";

export const userFilters = (filters?: {
  id?: string;
  search?: string;
  telegramId?: string;
  username?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  accountId?: string;
  address?: string;
  wallet?: string;
  altunWallet?: string;
  referralCode?: string;
  inviterCode?: string;
  diditStatus?: string;
  role?: string;
  status?: string;
  verify?: string;
  startVerify?: string;
  verifyAddress?: string;
  verifyPassport?: string;
}) => {
  const userFilters: Prisma.UserWhereInput = {
    ...(filters?.id ? { id: { contains: filters.id } } : {}),
    ...(filters?.search
      ? {
          OR: [
            { id: { contains: filters.search } },
            { telegramId: { contains: filters.search } },
            { username: { contains: filters.search, mode: "insensitive" as const } },
            { firstName: { contains: filters.search, mode: "insensitive" as const } },
            { lastName: { contains: filters.search, mode: "insensitive" as const } },
            { email: { contains: filters.search, mode: "insensitive" as const } },
            { phone: { contains: filters.search } },
          ],
        }
      : {}),
    ...(filters?.telegramId ? { telegramId: { contains: filters.telegramId } } : {}),
    ...(filters?.username
      ? { username: { contains: filters.username, mode: "insensitive" as const } }
      : {}),
    ...(filters?.firstName
      ? { firstName: { contains: filters.firstName, mode: "insensitive" as const } }
      : {}),
    ...(filters?.lastName
      ? { lastName: { contains: filters.lastName, mode: "insensitive" as const } }
      : {}),
    ...(filters?.email
      ? { email: { contains: filters.email, mode: "insensitive" as const } }
      : {}),
    ...(filters?.phone ? { phone: { contains: filters.phone } } : {}),
    ...(filters?.accountId ? { accountId: { contains: filters.accountId } } : {}),
    ...(filters?.address
      ? { address: { contains: filters.address, mode: "insensitive" as const } }
      : {}),
    ...(filters?.wallet ? { wallet: { contains: filters.wallet } } : {}),
    ...(filters?.altunWallet
      ? { altunWallet: { contains: filters.altunWallet } }
      : {}),
    ...(filters?.referralCode
      ? { referralCode: { contains: filters.referralCode } }
      : {}),
    ...(filters?.inviterCode
      ? { inviterCode: { contains: filters.inviterCode } }
      : {}),
    ...(filters?.diditStatus
      ? { diditStatus: { contains: filters.diditStatus, mode: "insensitive" as const } }
      : {}),
    ...(isEnumValue(ROLE, filters?.role) ? { role: filters.role } : {}),
    ...(isEnumValue(STATUS_USER, filters?.status) ? { status: filters.status } : {}),
    ...(isEnumValue(STATUS_VERIFY, filters?.verify) ? { verify: filters.verify } : {}),
    ...(isEnumValue(START_VERIFY, filters?.startVerify)
      ? { startVerify: filters.startVerify }
      : {}),
    ...(isEnumValue(STATUS_VERIFY_PASSPORT, filters?.verifyAddress)
      ? { verifyAddress: filters.verifyAddress }
      : {}),
    ...(isEnumValue(STATUS_VERIFY_ADDRESS, filters?.verifyPassport)
      ? { verifyPassport: filters.verifyPassport }
      : {}),
  };

  return userFilters;
};

const isEnumValue = <T extends Record<string, string>>(
  enumObject: T,
  value?: string,
): value is T[keyof T] => Boolean(value && Object.values(enumObject).includes(value));
