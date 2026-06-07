import { TYPE_EXCHANGE } from "@prisma/client";

export const exchangeFilters = (filters?: {
  id?: string;
  userId?: string;
  type?: TYPE_EXCHANGE;
  phone?: string;
}) => {
  const userFilters = {
    ...(filters?.id ? { id: filters.id } : {}),
    ...(filters?.userId ? { userId: { contains: filters.userId } } : {}),
    ...(filters?.phone ? { phone: { contains: filters.phone } } : {}),
    ...(filters?.type ? { type: filters.type } : {}),
  };

  return userFilters;
};
