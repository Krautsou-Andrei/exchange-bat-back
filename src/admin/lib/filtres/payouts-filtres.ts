export const payoutsFilters = (filters?: {
  id?: string;
  userId?: string;
  currency?: string;
}) => {
  const payoutsFilters = {
    ...(filters?.id ? { id: filters.id } : ""),
    ...(filters?.userId ? { userId: { contains: filters.userId } } : {}),
    ...(filters?.currency
      ? { toCurrency: { contains: filters.currency } }
      : {}),
  };

  return payoutsFilters;
};
