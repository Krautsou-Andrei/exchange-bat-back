import { v4 as uuidv4 } from "uuid";
import { createHmac } from "crypto";
import { ApiHeaders } from "../types/api.types";

export function generateApiHeadersCommon(
  url: string,
  body: any,
  apiKeyId?: string,
  secret?: string,
): ApiHeaders {
  const apiKeyIdAltun = apiKeyId || process.env.API_KEY_ID || "";
  const secretAltun = secret || process.env.API_KEY_SECRET || "";

  const timestamp = Math.floor(Date.now() / 1000).toString();
  const nonce = uuidv4();
  const signatureBase = `${timestamp}\n${nonce}\n${url}\n${body}`;
  const signature = `v1=${createHmac("sha256", secretAltun).update(signatureBase).digest("base64")}`;

  return {
    "X-API-Key-Id": apiKeyIdAltun,
    "X-Timestamp": timestamp,
    "X-Nonce": nonce,
    "X-Signature": signature,
  };
}
