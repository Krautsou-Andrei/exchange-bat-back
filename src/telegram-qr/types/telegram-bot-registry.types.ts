import { QR_BOT_STAFF_ROLE } from "@prisma/client";

export type TelegramBotWizardState = {
  step:
    | "pair"
    | "from"
    | "confirm"
    | "editFrom"
    | "editTo"
    | "creating"
    | "managerTelegramId"
    | "managerPercent"
    | "managerNotificationChatId"
    | "sellerTelegramId"
    | "sellerPercent"
    | "staffUpdatePercent"
    | "staffUpdateChannel"
    | "verificationTelegramId"
    | "qrUserId"
    | "twoCanPhone"
    | "thai_count"
    | "p2p_order_ttl"
    | "p2p_polling_interval"
    | "post_custom_message"
    | "post_custom_button";
  userId?: string;
  createMode?: "qr" | "usdt";
  rateId?: string;
  receiveMethodId?: string | null;
  fromCurrency?: string;
  toCurrency?: string;
  fromAmount?: number;
  useCurrentUser?: boolean;
  userTelegramId?: string;
  payerPhone?: string;
  toAmount?: number;
  rate?: string;
  amountMode?: "from" | "to";
  calculatorOnly?: boolean;
  creatorStaffId?: string;
  creatorMinPercent?: number;
  systemRate?: number;
  rateAdjustedByRole?: boolean;
  newStaffTelegramId?: string;
  newStaffUsername?: string;
  newStaffNotificationChatId?: string;
  newStaffMinPercent?: number;
  updateStaffPercentId?: string;
  updateStaffChannelId?: string;
  verificationTelegramId?: string;
  postChannelChatIds?: string[];
  postSourceChatId?: number | string;
  postSourceMessageId?: number;
};

export type QrStaffPayload = {
  botId: string;
  role: QR_BOT_STAFF_ROLE;
  telegramId: string;
  notificationChatId?: string | null;
  username?: string | null;
  name?: string | null;
  minRatePercent?: number | string | null;
  hasAccess?: boolean | string | null;
  createdByAdminId?: string | null;
  parentStaffId?: string | null;
};

export type QrStaffUpdatePayload = Partial<{
  botId: string;
  role: QR_BOT_STAFF_ROLE;
  telegramId: string;
  notificationChatId?: string | null;
  username: string | null;
  name: string | null;
  minRatePercent: number | string | null;
  hasAccess: boolean | string | null;
  createdByAdminId: string | null;
  parentStaffId: string | null;
}>;

export type QrStaffAccess = {
  level: "ADMIN" | QR_BOT_STAFF_ROLE;
  adminId?: string;
  isSuperAdmin?: boolean;
  staff?: {
    id: string;
    botId: string;
    role: QR_BOT_STAFF_ROLE;
    telegramId: string;
    notificationChatId: string | null;
    username: string | null;
    name: string | null;
    minRatePercent: number;
    hasAccess: boolean;
    createdByAdminId: string | null;
    parentStaffId: string | null;
    createdAt: Date;
    updatedAt: Date;
  } | null;
  canPost: boolean;
  canCreateManager: boolean;
  canCreateSeller: boolean;
  canCreateQr: boolean;
  canSendVerification: boolean;
  minPercent: number;
};
