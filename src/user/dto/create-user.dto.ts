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
  refLevel1?: number;
  refLevel2?: number;
  refTransaction?: number;
};
