import { EXTERNAL_PAYMENT_STATUS, STATUS_EXCHANGE } from "@prisma/client";

type StatusLanguage = "ru" | "en" | "th" | "zh";

const STATUS_LABELS: Record<STATUS_EXCHANGE, Record<StatusLanguage, string>> = {
  [STATUS_EXCHANGE.IN_PROGRESS]: {
    ru: "В обработке",
    en: "In progress",
    th: "กำลังดำเนินการ",
    zh: "处理中",
  },
  [STATUS_EXCHANGE.WAIT_BANK]: {
    ru: "Ожидание банка",
    en: "Waiting for bank",
    th: "รอธนาคาร",
    zh: "等待银行",
  },
  [STATUS_EXCHANGE.OK]: {
    ru: "Деньги получены",
    en: "Funds received",
    th: "ได้รับเงินแล้ว",
    zh: "已收到款项",
  },
  [STATUS_EXCHANGE.COMPLETED]: {
    ru: "Сделка завершена",
    en: "Deal completed",
    th: "ธุรกรรมเสร็จสมบูรณ์",
    zh: "交易已完成",
  },
  [STATUS_EXCHANGE.HOLD]: {
    ru: "На удержании",
    en: "On hold",
    th: "ระงับชั่วคราว",
    zh: "暂停",
  },
  [STATUS_EXCHANGE.PAYMENT_RECEIVED_NO_PAYER_DATA]: {
    ru: "Платёж получен, ожидаются данные плательщика",
    en: "Payment received, waiting for payer data",
    th: "ได้รับการชำระเงินแล้ว รอข้อมูลผู้ชำระ",
    zh: "已收到付款，等待付款人信息",
  },
  [STATUS_EXCHANGE.PAYMENT_RECEIVED_WITH_PAYER_DATA]: {
    ru: "Платёж получен, данные плательщика получены",
    en: "Payment received, payer data received",
    th: "ได้รับข้อมูลผู้ชำระเงินแล้ว",
    zh: "已收到付款人信息",
  },
  [STATUS_EXCHANGE.CANCELED]: {
    ru: "Отменено",
    en: "Canceled",
    th: "ยกเลิกแล้ว",
    zh: "已取消",
  },
  [STATUS_EXCHANGE.ERROR_ANTIFRAUD]: {
    ru: "Отклонено антифродом",
    en: "Rejected by antifraud",
    th: "ถูกปฏิเสธโดยระบบป้องกันการฉ้อโกง",
    zh: "被反欺诈系统拒绝",
  },
  [STATUS_EXCHANGE.ERROR_BANK]: {
    ru: "Ошибка банка",
    en: "Bank error",
    th: "ข้อผิดพลาดของธนาคาร",
    zh: "银行错误",
  },
  [STATUS_EXCHANGE.REFUND_REQUESTED]: {
    ru: "Запрошен возврат",
    en: "Refund requested",
    th: "ขอคืนเงินแล้ว",
    zh: "已申请退款",
  },
  [STATUS_EXCHANGE.REFUNDED]: {
    ru: "Возвращено",
    en: "Refunded",
    th: "คืนเงินแล้ว",
    zh: "已退款",
  },
  [STATUS_EXCHANGE.ERROR_INIT]: {
    ru: "Ошибка инициализации",
    en: "Initialization error",
    th: "ข้อผิดพลาดในการเริ่มต้น",
    zh: "初始化错误",
  },
  [STATUS_EXCHANGE.TIMEOUT]: {
    ru: "Время ожидания истекло",
    en: "Timed out",
    th: "หมดเวลารอ",
    zh: "等待超时",
  },
};

export function getStatusLabel(status: unknown, language: StatusLanguage) {
  return typeof status === "string" && status in STATUS_LABELS
    ? STATUS_LABELS[status as STATUS_EXCHANGE][language]
    : status;
}

const EXTERNAL_PAYMENT_STATUS_LABELS: Record<
  EXTERNAL_PAYMENT_STATUS,
  Record<StatusLanguage, string>
> = {
  [EXTERNAL_PAYMENT_STATUS.WAIT]: {
    ru: "Ожидает обработки",
    en: "Waiting for processing",
    th: "รอดำเนินการ",
    zh: "等待处理",
  },
  [EXTERNAL_PAYMENT_STATUS.PAID]: {
    ru: "Оплачен",
    en: "Paid",
    th: "ชำระแล้ว",
    zh: "已支付",
  },
  [EXTERNAL_PAYMENT_STATUS.CANCELED]: {
    ru: "Отменён",
    en: "Canceled",
    th: "ยกเลิกแล้ว",
    zh: "已取消",
  },
  [EXTERNAL_PAYMENT_STATUS.REFUNDED]: {
    ru: "Возвращён",
    en: "Refunded",
    th: "คืนเงินแล้ว",
    zh: "已退款",
  },
  [EXTERNAL_PAYMENT_STATUS.ERROR]: {
    ru: "Ошибка",
    en: "Error",
    th: "ข้อผิดพลาด",
    zh: "错误",
  },
};

export function getExternalPaymentStatusLabel(
  status: unknown,
  language: StatusLanguage,
) {
  return typeof status === "string" && status in EXTERNAL_PAYMENT_STATUS_LABELS
    ? EXTERNAL_PAYMENT_STATUS_LABELS[status as EXTERNAL_PAYMENT_STATUS][
        language
      ]
    : status;
}
