export const withdrawalsFilters = (filters?: {
  id?: string;
  userId?: string;
}) => {
  const withdrawalsFilters = {
    ...(filters?.id ? { id: { contains: filters.id } } : {}),
    ...(filters?.userId ? { userId: { contains: filters.userId } } : {}),
  };

  return withdrawalsFilters;
};
