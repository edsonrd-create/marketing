# Meta Conversions API — Purchase

Status: adapter implemented; network delivery has not been enabled. The current account is `act_1385766392968681`, Pixel `1591652472335986` (GUTO EXPRESS). These are identifiers, not credentials.

Run the local adapter tests with Node 22+:

```bash
node --test scripts/meta-capi/purchase.test.mjs
```

## Contract

`buildPurchase(order, now)` accepts only a trusted server-side paid-order record. `totalCents` is the finalized PDV amount; `paidAt` is the actual payment confirmation timestamp. `storeId` and `orderId` form the immutable event identifier `gx:<storeId>:<orderId>:purchase`. The browser must use that exact event ID with `Purchase` for the same transaction. Do not emit a second independent purchase at order creation or checkout initiation.

Required: explicit paid status, explicit non-test/non-cancelled flags, specific authorization for attribution sharing, valid timestamp and positive integer cents. The existing WhatsApp marketing consent is NOT an authorization for Meta advertising attribution. Use a separate consent/evidence workflow. The module hashes normalized Brazilian E.164 phone and email; it does not send raw contacts or order contents. Website events require the browser user agent and a real HTTPS origin, and may include browser identifiers actually captured with authorization. Use only trusted checkout metadata, not arbitrary client input. Physical-store events are separately supported. WhatsApp/business-messaging and native app events are intentionally rejected until their source-specific integration is validated.

`deliverPurchase(order, config)` is disabled unless mode is explicit. `dry-run` returns only event ID and value without a network call. `test` requires the Events Manager test code; `live` additionally requires `liveEnabled: true` and rejects a test code. The API version is explicit and must be confirmed with Meta. Use dedicated CAPI credentials stored in the server secret manager. Never copy a read-only ads token or expose tokens in logs/frontend. A successful response requires HTTP success and exactly one event acknowledged. No response body or user data is returned.

## Release gates

- Connect the PDV payment-confirmation path, including cash/card/PIX only when actually received; exclude marketplace orders unless the merchant has a valid authorization and channel attribution contract.
- Add a durable PostgreSQL outbox with unique event ID, atomic claim, bounded retry/backoff and dead-letter state. Preserve the original timestamp; do not replay stale events or old production orders. Recheck cancellation and consent before send. Never call Meta synchronously from checkout or payment confirmation.
- Capture checkout attribution and consent on the site, and coordinate browser event IDs. No production backfill.
- Obtain separate CAPI token and test event code securely, validate one isolated test with Events Manager; verify value/currency and deduplication. No production campaign changes.
- Only enable live sending after end-to-end validation and verified consent. Review access and retention before deployment.

Current automated tests use in-memory HTTP responses only; they do not establish Meta acceptance, live tracking, attribution or ROAS accuracy.
