import { ADMIN_ROLES } from "@prisma/client";

export const ROLE = {
  USER: "USER" as const,
  ...(Object.fromEntries(
    Object.values(ADMIN_ROLES).map((role) => [role, role]),
  ) as Record<ADMIN_ROLES, ADMIN_ROLES>),
} as const;

// Создаем енам для обращения ROLE.USER и тд объединяя призму + наши значения
export type ROLE = (typeof ROLE)[keyof typeof ROLE];
