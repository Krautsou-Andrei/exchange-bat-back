export type CreateUserDto = {
  referralCode: string;
  telegramId?: string;
  phone?: string;
  username?: string;
  email?: string;
  firstName?: string;
  lastName?: string;
  photo?: string;
  inviterCode?: string;
};
