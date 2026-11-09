import { CurrencyRate, QR_BOT_STAFF_ROLE } from "@prisma/client";
import { TelegramBotWizardState } from "../types/telegram-bot-registry.types";

export type QrStaffDisplay = {
  role: QR_BOT_STAFF_ROLE;
  telegramId: string;
  username?: string | null;
  minRatePercent: number;
  hasAccess: boolean;
};

export function parsePercent(value: string) {
  const percent = Number(value.replace(",", "."));
  return Number.isFinite(percent) && percent >= 0 && percent <= 100
    ? percent
    : null;
}

export function buildManualRate(fromAmount: number, toAmount: number) {
  return `${trimRateNumber(fromAmount)}/${trimRateNumber(toAmount)}`;
}

export function formatDisplayRateText(
  fromAmount: number,
  toAmount: number,
  fromCurrency: string,
  toCurrency: string,
) {
  const directRate = toAmount / fromAmount;
  if (Number.isFinite(directRate) && directRate > 0 && directRate < 1) {
    return `${formatAmount(fromAmount / toAmount)} ${fromCurrency} = 1 ${toCurrency}`;
  }

  return `1 ${fromCurrency} = ${formatAmount(directRate)} ${toCurrency}`;
}

export function shortId(id?: string | null) {
  return id ? id.slice(0, 8) : "";
}

export function formatQrStaffLine(staff: QrStaffDisplay) {
  const role =
    staff.role === QR_BOT_STAFF_ROLE.MANAGER ? "Менеджер" : "Продавец";
  const name = staff.username ? `@${staff.username}` : staff.telegramId;

  return `${role}: ${name} (${staff.telegramId}), плюс ${formatAmount(
    staff.minRatePercent,
  )}%, доступ: ${staff.hasAccess ? "включён" : "отключён"}`;
}

export function formatQrStaffButtonName(staff: {
  telegramId: string;
  username?: string | null;
}) {
  return staff.username
    ? `@${staff.username} (${staff.telegramId})`
    : staff.telegramId;
}

export function formatQrRateButtonTitle(
  rate: Pick<CurrencyRate, "fromCurrency" | "toCurrency">,
  methodTitle: string,
) {
  return [
    `${rate.fromCurrency} → ${rate.toCurrency}`,
    methodTitle ? `(${methodTitle})` : "",
  ]
    .filter(Boolean)
    .join(" ");
}

export function formatAmount(value: number) {
  return new Intl.NumberFormat("ru-RU", {
    maximumFractionDigits: 2,
  }).format(value);
}

export function normalizeCurrencyCode(value: string) {
  return String(value || "")
    .replace(/[\s_-]+/g, "")
    .toUpperCase();
}

export function isAmountInRange(
  amount: number,
  range: { minAmount: number | null; maxAmount: number | null },
) {
  return (
    (range.minAmount === null || range.minAmount <= amount) &&
    (range.maxAmount === null || range.maxAmount >= amount)
  );
}

export function trimRateNumber(value: number) {
  return Number(value.toFixed(8)).toString();
}

export function getExchangeRate(
  range: Pick<CurrencyRate, "fromRate" | "toRate">,
) {
  const fromRateAmount = Number(range.fromRate);
  const toRateAmount = Number(range.toRate);

  if (
    !Number.isFinite(fromRateAmount) ||
    !Number.isFinite(toRateAmount) ||
    fromRateAmount <= 0 ||
    toRateAmount <= 0
  ) {
    return 0;
  }

  return toRateAmount / fromRateAmount;
}

export function getDistanceToRange(
  amount: number,
  range: Pick<CurrencyRate, "minAmount" | "maxAmount">,
) {
  if (
    (range.minAmount === null || range.minAmount <= amount) &&
    (range.maxAmount === null || range.maxAmount >= amount)
  ) {
    return 0;
  }

  if (range.minAmount !== null && amount < range.minAmount) {
    return range.minAmount - amount;
  }

  if (range.maxAmount !== null && amount > range.maxAmount) {
    return amount - range.maxAmount;
  }

  return Number.MAX_SAFE_INTEGER;
}

export function roundCalculatedAmount(
  value: number,
  rounded: boolean,
  roundingStep: number,
) {
  if (rounded) {
    const step = Number(roundingStep);
    if (Number.isFinite(step) && step > 0) {
      return Math.floor(value / step) * step;
    }
  }

  return Number(value.toFixed(2));
}

export function roundCalculatedAmountDown(
  value: number,
  rounded: boolean,
  roundingStep: number,
) {
  if (rounded) {
    const step = Number(roundingStep);
    if (Number.isFinite(step) && step > 0) {
      return Math.floor(value / step) * step;
    }
  }

  return Number(value.toFixed(2));
}

export function roundCalculatedAmountUp(
  value: number,
  rounded: boolean,
  roundingStep: number,
) {
  if (rounded) {
    const step = Number(roundingStep);
    if (Number.isFinite(step) && step > 0) {
      return Math.ceil(value / step) * step;
    }
  }

  return Number(value.toFixed(2));
}

export function roundCalculatedAmountForQrStaff(
  value: number,
  maximumValue: number,
  rounded: boolean,
  roundingStep: number,
  state: Pick<TelegramBotWizardState, "creatorMinPercent">,
) {
  const hasStaffPercent = Number(state.creatorMinPercent || 0) > 0;
  const roundedValue = roundCalculatedAmount(value, rounded, roundingStep);

  if (!hasStaffPercent || roundedValue <= maximumValue + Number.EPSILON) {
    return {
      result: roundedValue,
      log: {
        value,
        maximumValue,
        rounded,
        roundingStep,
        staffPercent: state.creatorMinPercent || 0,
        result: roundedValue,
        direction: "default",
      },
    };
  }

  const roundedDownValue = roundCalculatedAmountDown(
    maximumValue,
    rounded,
    roundingStep,
  );

  return {
    result: roundedDownValue,
    log: {
      value,
      maximumValue,
      rounded,
      roundingStep,
      staffPercent: state.creatorMinPercent || 0,
      roundedResult: roundedValue,
      result: roundedDownValue,
      direction: "down-to-keep-staff-rate",
    },
  };
}

export function roundCalculatedFromAmount(
  value: number,
  rounded: boolean,
  roundingStep: number,
  staffMaxRate: number,
  toAmount: number,
) {
  const roundedValue = roundCalculatedAmount(value, rounded, roundingStep);

  if (!staffMaxRate || roundedValue <= 0) {
    return {
      result: roundedValue,
      log: null,
    };
  }

  const currentRate = toAmount / roundedValue;
  if (currentRate <= staffMaxRate + Number.EPSILON) {
    return {
      result: roundedValue,
      log: {
        value,
        rounded,
        roundingStep,
        staffMaxRate,
        toAmount,
        result: roundedValue,
        currentRate,
        direction: "default",
      },
    };
  }

  const roundedUpValue = roundCalculatedAmountUp(
    toAmount / staffMaxRate,
    rounded,
    roundingStep,
  );

  return {
    result: roundedUpValue,
    log: {
      value,
      rounded,
      roundingStep,
      staffMaxRate,
      toAmount,
      roundedResult: roundedValue,
      result: roundedUpValue,
      currentRate: toAmount / roundedUpValue,
      direction: "up-to-keep-staff-rate",
    },
  };
}
