import { v4 as uuidv4 } from "uuid";

export const generateReferralCode = (): string => {
  const uuid = uuidv4();
  const shortCode = uuid.replace(/-/g, "").substring(0, 8).toUpperCase();
  return `${shortCode.substring(0, 4)}-${shortCode.substring(4)}`;
};
