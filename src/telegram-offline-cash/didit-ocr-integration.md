# Didit OCR for offline-cash exchanges

This note records the official Didit API contract used by the offline-cash
implementation. It is deliberately limited to primary Didit documentation.

## Workflow and session

- Configure a **KYC** workflow with the `ID_VERIFICATION` feature (the legacy
  feature name is `OCR`). The hosted, session-based flow is the recommended
  approach for a person who photographs a document.
  [Didit ID verification](https://docs.didit.me/core-technology/id-verification/overview)
- Create the hosted session with `POST https://verification.didit.me/v3/session/`
  and the shared Didit API key in `x-api-key`. `workflow_id` is required;
  `url` in the response is the hosted link to give to the cashier/customer.
  [Create session](https://docs.didit.me/sessions-api/create-session)
- Use a random, opaque `vendor_data` that identifies this exchange/session;
  never put a name, document number, phone, or other PII in it. Didit echoes
  `vendor_data` in API responses and webhooks. One unfinished session already
  exists per `(workflow_id, vendor_data)`, so retries with the same pair return
  that pending session rather than creating a duplicate.
  [Vendor-data linking](https://docs.didit.me/entities/vendor-data-linking)
- Send `metadata: { offlineExchangeId: <exchange id> }`. The offline bot does
  not send a `callback`/return path to Didit: after verification the user stays
  in the hosted Didit flow, while the result is delivered to the separately
  configured webhook. A redirect is not a trusted approval signal.
  [Create session](https://docs.didit.me/sessions-api/create-session)

## Webhook and decision

- Configure a webhook destination for at least `status.updated` and
  `data.updated`. Webhook delivery can be repeated and out of order; identify
  repeats by `event_id`, never allow an older `created_at` to overwrite newer
  state, and obtain the current result from the decision endpoint.
  [Webhooks](https://docs.didit.me/integration/webhooks)
- Verify `X-Signature-V2` (canonical sorted JSON, HMAC-SHA256) and reject
  `X-Timestamp` outside the five-minute replay window. It authenticates the
  full payload. `X-Signature-Simple` is deprecated and only authenticates the
  envelope; if it is ever accepted, re-fetch the decision before acting.
  [Webhook signing](https://docs.didit.me/integration/webhooks#signature-verification)
- Read `GET /v3/session/{session_id}/decision/`, authenticated with the same
  `x-api-key`, as the durable source of truth. A KYC approval is the exact
  top-level status `Approved`; terminal non-approval states include `Declined`,
  `Abandoned`, `Expired` and `Kyc Expired`. `In Review` is not approval.
  [Retrieve decision](https://docs.didit.me/sessions-api/retrieve-session)

## OCR fields, documents and reuse

- Read KYC document results from the plural `id_verifications[]` array. An
  ID report exposes `full_name`, `document_number`, `nationality`,
  `front_image`, `back_image`, `full_front_image` and `full_back_image`.
  Media URLs are signed and short-lived: download promptly to approved private
  storage, retain IDs/checksums rather than the URLs, and never expose them in
  public links or logs.
  [ID verification report](https://docs.didit.me/core-technology/id-verification/report-id-verification)
- A new request to Didit for an offline exchange always creates a fresh OCR
  session with a fresh opaque nonce in `vendor_data`; an earlier approval is
  never silently reused for that request. The manual administrator-approval
  path does not call Didit and may show a previously verified local customer
  for human review.
  [Create-session idempotency](https://docs.didit.me/sessions-api/create-session)
