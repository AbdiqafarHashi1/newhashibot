# Channel program — 19 December 2026

## What was missing

The production program was enabled at editorial version 2, its five-minute intelligence schedule was active, and all three public rooms allowed promotions. Nevertheless, both the TypeScript editorial validator and SQL reservation function rejected every VIP invitation with `VIP_SALES_CONTENT_BLOCKED`. No execution-invitation scheduler existed.

The existing Free invitation was embedded in the 16:00 education edition. Its link pointed to the Netlify mirror and the concise renderer presented it as a generic source link. The 18 December education edition did deliver to Free; the problem was not a universally disabled Telegram sender.

## Resulting schedule

- Free invitations point to `https://hashibot.app/vip`.
- VIP execution invitations point to `https://hashibot.app/execution`, the actual public product route that leads into setup. Copy describes configured sizing and protective-order submission, without claiming guaranteed fills, profit or protection from all losses.
- Tuesday, Thursday and Saturday at 16:00 EAT use the invitation in the existing lesson slot. Other days retain education. This does not increase the four-post VIP or three-post Free daily settings.
- Invitations retain the channel's promotion switch, normal spacing and trade-message priority, plus one per Nairobi day and three per rolling seven days in each room.
- A single explicit launch edition per audience can publish outside quiet hours during the six hours after its saved approval time. It keeps the normal invitation caps and trade priority. Static launch identities prevent a program revision or retry from buying another launch post.
- The Forex/Gold Friday closing notice follows 16:59 New York and expires after 30 minutes. Only that verified weekly service notice may bypass optional editorial spacing. It says new entries pause while existing positions remain managed.
- Forex/Gold weekend guidance is scheduled at 08:00 EAT. Paid live Forex intelligence generation is skipped while the underlying weekly session is closed. Crypto intelligence remains independent.
- Single full-target AI/strategy plans display **TARGET HIT** in their outcome text, PNG and caption. Canonical `TP1` event IDs remain unchanged. Split plans retain **TP1**, the next target and declared runner instructions.

Price values remain the original immutable reference values. The publication snapshot does not carry sufficient immutable instrument tick metadata to justify guessing a new rounded stop in subscriber copy.

## Deployment and activation

1. Integrate the `forex-market-session.ts` helper supplied by the weekend-policy change. This change imports it but does not own a duplicate copy.
2. Apply `20261219013000_channel_program.sql` using the migration deployment path. It installs disabled switches and does not send anything.
3. Deploy affected dependency closures, including `intelligence-engine` and canonical Telegram rendering/transport packages.
4. Re-read the production editorial program. The recorded checkpoint was version 2, approved by the current Admin owner, valid until 9 January 2027. If unchanged, bind the current approved Admin UUID in a private copy of the reviewed `scripts/operations/enable-channel-program-20261219.sql` template. It performs guarded administrator DML, creates the audit record and sets version 3. It does not spoof JWT claims or change the approval expiry.
5. The normal five-minute intelligence schedule queues the launch automatically. To use an existing authenticated internal dispatcher, the Edge action is `{"action":"channel_program_launch"}`. Do not fabricate an auth token or bypass the service-role RPC boundary.
6. Confirm canonical delivery acknowledgements for `channel-program:v1:launch:free` to `free`, and `channel-program:v1:launch:vip` to `vip_crypto` and `vip_forex_gold`.

Normal application configuration uses `configure_signal_channel_program(actor, expected_version, enabled, execution_invitations, weekend_notes, launch)`. It requires a service role and a verified Admin actor; enabling also requires the current approved general program and three distinct verified rooms. Repeated calls must use the freshly returned version. From a SQL client, use `select * from configure_signal_channel_program(...)`; expanding `(function()).*` can evaluate a volatile function more than once.

All planned publications are canonical immutable editions. The final send checks current program approval and exact edition scope again, so a queued invitation cannot outlive a pause or become an arbitrary VIP sales post. Public conditional setups remain off and stop outcome routing remains Admin-only.

## Focused verification

Passed 46 focused assertions/tests across program scheduling, immutable queue retries, strict TypeScript, actual PGlite migration/reservation gates, AI outcome text, full-target media, legacy split plans, public-copy redaction and channel content controls. The three SQL tests exercise Admin-only activation, expected-version conflicts, final-send pause rechecks, daily/weekly invitation caps, quiet-hour exceptions, exact New York closing schedule and wrong-room rejection. Production delivery must be checked after activation; local tests do not claim a Telegram acknowledgement.
