export const withdrawalsFilters = (filters?: {
  id?: string;
  userId?: string;
}) => {
  const withdrawalsFilters = {
    ...(filters?.id ? { id: filters.id } : {}),
    ...(filters?.userId ? { userId: { contains: filters.userId } } : {}),
  };

  return withdrawalsFilters;
};
