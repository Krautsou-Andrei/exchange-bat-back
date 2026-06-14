import { TYPE_EXCHANGE } from "@prisma/client";

export const exchangeFilters = (filters?: {
  id?: string;
  userId?: string;
  telegramId?: string;
  username?: string;
  type?: TYPE_EXCHANGE;
  phone?: string;
}) => {
  const userFilters = {
    ...(filters?.id ? { id: { contains: filters.id } } : {}),
    ...(filters?.userId ? { userId: { contains: filters.userId } } : {}),
    ...(filters?.phone ? { phone: { contains: filters.phone } } : {}),
    ...(filters?.type ? { type: filters.type } : {}),
    ...((filters?.telegramId || filters?.username)
      ? {
          user: {
            ...(filters.telegramId
              ? { telegramId: { contains: filters.telegramId } }
              : {}),
            ...(filters.username
              ? { username: { contains: filters.username, mode: "insensitive" as const } }
              : {}),
          },
        }
      : {}),
  };

  return userFilters;
};
