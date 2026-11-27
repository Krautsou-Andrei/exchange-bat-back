# Offline Cash Bot

This folder will own the Telegram bot for offline cash exchanges. Read this
file before changing that bot, its tables, the admin UI, Didit integration, or
its reporting. It is the source of truth for the domain; it deliberately does
not reuse the `Exchange`, `Payment`, or QR-payment lifecycle as its storage
model.

## Goal

The bot lets a cashier operate one physical cash desk during an opened shift,
record an offline exchange after the required identity check, and reconcile
physical cash with the ledger at close. Administrators assign cashiers,
manage desks and offline directions, authorise exceptional operations, manage
cash movements, request recounts, and export reports.

The admin application provisions the bot, administrator channel, document
channel, offline directions, cash desks and cashiers. It provisions Google
Drive credentials and a destination folder only after the storage decision is
approved. It also owns the editable Telegram messages and buttons, following
the existing `TelegramMessage` and `TelegramButton` catalogues. Visible text
must never be matched as a command: callback payloads and stable action keys
identify actions, while editable text is presentation.

## Boundaries

- `OfflineCashDesk`, `OfflineShift`, `OfflineCashMovement`, `OfflineExchange`,
  `OfflineCustomer`, and `OfflineAuditLog` are separate records. Do not add
  their balances, shifts, cash movements or KYC links to `Exchange`.
- Existing rate calculation is the source for a quote, but an offline exchange
  persists its own immutable rate, cost rate, rounding rule, margin and tax
  snapshots. Later rate changes must not alter a completed exchange.
- The existing Didit client may be reused as an HTTP and webhook foundation,
  but an offline KYC session belongs to `OfflineExchange`, not to a shared
  `User` session. Its vendor data includes the offline exchange ID.
- Existing Telegram bot registry, administrator allow-list, encrypted secrets,
  channel routing, text/button catalogues and Excel generation are reusable
  infrastructure. QR-provider rules and QR staff hierarchy are not offline
  cash roles.
- The owner approved Google Drive export for KYC documents on 2026-11-07.
  Before release, record the storage decision with its legal basis, retention,
  access roles and deletion procedure. No provider URL, Drive file ID,
  document image, passport number or full name is logged.

## Actors And Access

`SUPER_ADMIN` and `ADMIN` can configure the bot. Only an administrator can
assign or deactivate a cashier, open an exceptional reconciliation, approve a
cash movement, close a discrepant shift, or export a detailed report. A
cashier sees only their assigned desk, active shift and current operation.
An optional `AUDITOR` is read-only and can export reports without document
images unless explicitly granted the detailed-report right.

Deactivating a cashier or desk preserves all history. It blocks new shifts;
it must not cascade-delete shifts, movements, exchanges, KYC data, reports or
audit records.

Every permission decision and state transition is written to `OfflineAuditLog`
with actor kind, actor ID, event, entity kind, entity ID, before/after state,
and server timestamp. Do not place passport data, full name, KYC payload or
document URLs in this log.

## Ledger Invariant

`OfflineCashMovement` is immutable once posted. It records one signed amount
in one canonical currency with its reason, desk, optional shift, optional
exchange, creator, confirming actor and timestamps. The current expected cash
balance is derived from posted movements; it is never the result of changing a
balance field in place.

Each administrator transfer is an `OfflineCashOperation` containing one or
more currency movements. Amounts stay in its draft and do not affect balances
until the full operation is confirmed:

```text
DRAFT -> CASHIER_PENDING -> POSTED
  |          |
  |       CANCELED
  └---- CANCELED

Withdrawal: DRAFT -> CASHIER_PENDING -> ADMIN_RECEIPT_PENDING -> POSTED
```

The cashier cannot start or continue an exchange while a movement requires
their confirmation. An administrator may cancel a movement until it is posted.
Every callback is idempotent: repeated Telegram deliveries return the
already-known result and cannot add or subtract money twice. A withdrawal is
not accepted for confirmation unless the desk has enough posted balance in the
currency and the offline administrator chat is configured.

## Cash Desks And Shifts

A desk has a title, active flag, assigned cashier, enabled offline directions
and a set of currencies. A currency is added with a zero opening balance when
an administrator explicitly enables it for the desk. Do not infer a desk's
currency list from every globally enabled pair at runtime.

One desk has at most one active shift; a cashier has at most one active shift.
A cashier opens a shift by reviewing the expected closing balance from the
last successfully closed shift and confirming the displayed amounts. If a
physical count differs, the cashier selects each changed currency, enters its
actual amount and sends the complete count to the administrator. The
administrator can confirm that count or revise it through the same
currency-by-currency flow. A final cashier confirmation is required after the
administrator's decision; only then does the shift become `OPEN`. The approved
difference is recorded as a ledger adjustment rather than by overwriting a
cash balance.

Closing a shift collects an actual count for every desk currency. The UI shows
progress and, per currency, expected amount, actual amount and difference.
Only an exact count offers normal confirmation. A discrepancy creates a
reconciliation case with the signed difference for each currency. The cashier
may restart the count or cancel the close attempt. The administrator can order
a corrective deposit or withdrawal marked `POST_CLOSE_RECONCILIATION`; after
it posts, the cashier repeats the full close count. An administrator alone may
force-close a discrepancy, with a mandatory reason in the audit log.

## Cashier Flow

The persistent reply keyboard contains exactly one shift action:

- no active shift: `Open shift`;
- active shift: `Close shift` and `Create exchange`.

When a Telegram user who is neither an assigned cashier nor an administrator
sends `/start`, the bot does not create a cashier or cash desk. It renders the
editable `OFFLINE_CASH_NOT_ASSIGNED` message with the user's Telegram ID in an
HTML `<code>` element, so the user can copy it and send it to an administrator
for cashier and desk assignment.

An administrator creates a desk and cashier in the bot as one confirmed flow:
the desk title, then the internal ID of a user who has already sent `/start`,
then confirmation. The service resolves and stores the user's Telegram ID
server-side. The created desk receives zero balances for every currency used by
an enabled offline direction; the cashier receives an assignment notification.

Cash movements are held in `DRAFT` until the administrator confirms their
amount. The cashier then confirms receipt for a deposit, which posts it to the
ledger. For a withdrawal, cashier confirmation changes the movement to
`ADMIN_RECEIPT_PENDING`; the configured offline administrator chat confirms
receipt before it is posted. The document channel is never used for cash
movement actions. The administrator chat may be a group without topics or a
direct chat; it is distinct from the ordinary document channel.

Telegram text defaults are persisted in `TelegramMessage`. When changing an
offline-cash default that is already seeded, add a versioned migration in
`TelegramMessageService` that updates only the prior standard value; preserve
text edited through the admin catalogue.

An active exchange changes `Create exchange` to `Cancel exchange`; a cashier
cannot have two active exchanges. The exchange flow is:

1. Select an enabled offline direction. A reverse button changes which side's
   amount is entered; it does not reverse the selected direction.
2. Enter an amount, receive a quote, then optionally edit send or receive
   amount. The quote stores the rate and currency-specific rounding snapshot.
3. Confirm `Create exchange`. Create `OfflineExchange` in `DRAFT` state.
4. Either request administrator approval for an existing customer or start
   KYC. Customer lookup uses an exact internal ID or exact document number;
   name-only lookup must not expose a customer record. The cashier sees a
   minimal masked summary for confirmation.
5. Administrator approval changes the exchange to `APPROVED`; Didit approval
   changes it to `KYC_APPROVED`. Only then may the cashier complete or cancel
   it.
6. Completing posts the two cash movements atomically, stores immutable
   calculation snapshots and changes the exchange to `COMPLETED`.

An administrator rejection changes the exchange to `REJECTED`; it cannot be
resumed and the cashier starts a new exchange. A failed or expired KYC session
changes the exchange to `KYC_FAILED`; no money movement is posted.

## Didit OCR

Use a Didit workflow with `ID_VERIFICATION` (OCR) and the required identity
checks configured by the administrator. The workflow ID is configured for the
offline bot; its API key and webhook secret are the encrypted shared Didit
credentials from the main settings. The offline session creates a unique
vendor-data value containing the offline exchange ID and a server nonce.

The webhook signature is verified before parsing. Its receipt only schedules
or triggers a decision lookup by session ID; the durable decision endpoint is
the authority for `APPROVED` or failure. The handler must be idempotent and
must reject a payload whose vendor data does not belong to the exchange.

Do not require the hosted session URL to remain valid after a successful KYC.
Every request to Didit creates fresh OCR KYC for that exchange; an earlier
approval is never silently reused. Store the decision reference and minimal
extracted fields; retain raw payloads and media only under the configured
retention policy.

Implementation evidence is the official Didit documentation:

- [ID verification](https://docs.didit.me/core-technology/id-verification/overview);
- [create session](https://docs.didit.me/sessions-api/create-session);
- [retrieve session and decision](https://docs.didit.me/sessions-api/retrieve-session);
- [webhook signing and delivery](https://docs.didit.me/integration/webhooks);
- [session deletion](https://docs.didit.me/sessions-api/delete-session).

## Documents And Google Drive

After a successful KYC and completed exchange, enqueue document export after
the database transaction commits. The job creates or finds a private folder:

```text
offline-exchanges/YYYY/MM/DD/<offline-exchange-id>/
```

The path never contains a full name, passport number, Telegram ID or phone.
It uploads the document images returned by Didit and one generated exchange
report. Store Drive file IDs and checksums, not public share links. A failed
upload is retried with idempotency keyed by document kind and exchange ID; it
must not re-run the cash exchange.

The configured Drive principal has access only to the dedicated Shared Drive
and root folder. Credentials stay encrypted and are revealed only to the
adapter. Use `supportsAllDrives=true`, store Drive technical IDs rather than
paths, and use resumable uploads with bounded exponential backoff. The
document channel receives only the authorised transaction summary and files;
no public Drive URL is sent to Telegram. Relevant official Google references:

- [shared drives](https://developers.google.com/workspace/drive/api/guides/about-shareddrives);
- [shared-drive requests](https://developers.google.com/workspace/drive/api/guides/enable-shareddrives);
- [least-privilege scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth);
- [resumable uploads](https://developers.google.com/workspace/drive/api/guides/manage-uploads).

## Rates, Directions And Rounding

An offline direction refers to a configured rate pair but has its own flags:

- `enabledForOfflineCash` controls whether the pair appears to cashiers;
- `suspended` temporarily hides the pair without removing desk currencies;
- `addToCashDesk` and `removeFromCashDesk` are administrator commands, not
  implicit side effects of toggling the pair.

Each side of an offline pair has an independently configured rounding step and
rounding mode. The specification requires a deterministic bank-favourable
rounding rule; implementation starts only after the product owner approves an
example for direct and reverse amount entry for every pair orientation. The
quote stores input side, output side, pre-round amounts, rounded amounts and
the exact rule version.

`USD ONLINE` and `USDT` are one canonical cash currency (`USDT`). Display
labels may differ, but balances, movements and reporting must not create two
separate holdings for the same asset.

## Reporting

The administrator can export by employee, desk, shift or date interval; all,
completed or canceled exchanges; and brief or detailed form. A new report
request cancels the unfinished report wizard, but never changes data.

Brief export contains exchange ID, cashier and desk identifiers, timestamps,
amounts, currencies, rate snapshot, cost rate snapshot, margin, tax, net
profit and opening/closing balances by currency. Detailed export additionally
contains the identity fields and controlled document references. Detailed
exports require the explicit sensitive-report permission and create an audit
event.

Margin, tax and net-profit formulae are configuration values with a snapshot on
each completed exchange. Cash deposits, withdrawals and reconciliation
adjustments are not profit.

## Admin Configuration

The admin application must provide:

- Telegram bot token, username, administrator chat, document chat and active
  flag;
- editable Telegram messages and buttons for every cashier and administrator
  facing text in this flow;
- an OCR Didit workflow/application ID; the shared encrypted API key and
  webhook secret remain in the main Didit settings;
- encrypted Google OAuth or service-account credentials, destination folder
  or Shared Drive ID and export enablement;
- desks, cashier assignments, offline directions, desk currencies, rounding,
  accounting/tax configuration and report access roles;
- list/detail/filter pages for shifts, movements, reconciliation cases,
  offline customers, KYC sessions and offline exchanges.

Never expose an API secret, refresh token, service account private key, raw
KYC response or document image through the public configuration endpoint.

## Delivery Order

Build in this order:

1. schema, ledger, access model and audit trail;
2. desks, assignments, opening/closing shifts and reconciliation;
3. deposit/withdrawal operations with dual confirmation;
4. offline directions, calculation snapshots and cashier exchange wizard;
5. Didit OCR session and webhook;
6. document export and the restricted document channel;
7. admin lists, filters and report exports.

Each stage needs idempotency tests, role tests and a state-transition test for
every forbidden transition. Document export has separate retry tests.

## Open Product Decisions

Do not invent these answers during implementation:

1. Whether a desk can have more than one assigned cashier and whether a shift
   can be handed over.
2. Whether a forced close may leave a desk with a discrepancy, and the exact
   two-person approval threshold.
3. KYC validity period, document retention period, jurisdictions and who may
   read detailed reports or scans.
4. Exact tax, margin and profit formulae and their accounting currency.
5. Whether Google Drive is mandatory or object storage is an allowed fallback.
6. Whether a pre-existing verified customer can exchange without a new Didit
   session, and the freshness rule for that decision.
7. Exact rounding examples for every supported offline direction.
