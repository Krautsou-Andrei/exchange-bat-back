export const userFilters = (filters?: {
  id?: string;
  telegramId?: string;
  username?: string;
  phone?: string;
}) => {
  const userFilters = {
    ...(filters?.id ? { id: { contains: filters.id } } : {}),
    ...(filters?.telegramId ? { telegramId: { contains: filters.telegramId } } : {}),
    ...(filters?.username
      ? { username: { contains: filters.username, mode: "insensitive" as const } }
      : {}),
    ...(filters?.phone ? { phone: { contains: filters.phone } } : {}),
  };

  return userFilters;
};
