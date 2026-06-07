export class ResponseRateDto {
  id: string;

  currency_from: string;

  currency_to: string;

  amount_from?: string | null;

  amount_to?: string | null;

  rate: string;

  expires_at: string;
}
