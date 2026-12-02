# ASK-1 decisions

- Links are read-only; editing needs an account.
- One active link per list. Creating a new one requires revoking the old one.
- Tokens are random 128-bit values, not list ids, so links can't be guessed.
- The read-only page shows the live list, not a snapshot taken when the link was made.
- Track: full (new UI on both clients). Clients: web and Android.
- (Iteration 2) Links expire 7 days after creation. Expired and revoked links answer 410 Gone.
- (Iteration 2) The share dialog shows the expiry date; there is no way to extend a link.
- (Iteration 2) Only web changes now; Android picks up expiry in a later ask. Web restarts at implementation.
