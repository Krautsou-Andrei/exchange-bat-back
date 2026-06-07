export class ResponseLIstSBP {
  bank_id: string;
  name: string;
  logo_url: string;
  schema: string;
  package_name: string;
  web_client_url: string;
  is_dr_active: boolean;
}

export class ResponseCreateExchangePayout {
  id: string;
  external_id: string;
  status: number;
  account_number?: string;
  amount?: string;
  currency?: string;
  tx_hash?: string;
}
