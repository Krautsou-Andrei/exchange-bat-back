import { createHmac, timingSafeEqual } from "crypto";

type SignableValue = string | number | boolean | null | undefined;

export const buildDigisellerSignatureBase = (
  payload: Record<string, SignableValue>,
) =>
  Object.keys(payload)
    .filter((key) => key !== "signature" && payload[key] !== undefined)
    .sort((first, second) => first.localeCompare(second))
    .map((key) => `${key}:${payload[key] ?? ""};`)
    .join("");

export const signDigisellerPayload = (
  payload: Record<string, SignableValue>,
  secret: string,
) =>
  createHmac("sha256", secret)
    .update(buildDigisellerSignatureBase(payload))
    .digest("hex")
    .toUpperCase();

export const verifyDigisellerSignature = (
  payload: Record<string, SignableValue>,
  signature: string | undefined,
  secret: string,
) => {
  if (!signature) return false;

  const expected = signDigisellerPayload(payload, secret);
  const actual = signature.toUpperCase();

  if (expected.length !== actual.length) {
    return false;
  }

  return timingSafeEqual(Buffer.from(expected), Buffer.from(actual));
};
