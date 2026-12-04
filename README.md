# Seatlock — limited-capacity event booking

Stack: TanStack Start (React) + Postgres (Lovable Cloud / Supabase) with Supabase Auth.

## How the guarantees are met
All seat logic is in Postgres functions (`drizzle/migrations/0000_booking_core.sql`); tables are read-only to clients (only SELECT granted, RLS restricts holds/bookings to their owner).

- **G1 no oversell** — `place_hold` takes `SELECT ... FOR UPDATE` on the event row, recounts active holds + confirmed bookings, and inserts only if it fits. All holds for one event serialize on that lock, so two requests for the last seat cannot both pass.
- **G2 expiry** — lazy expiry: a hold counts only while `status='held' AND expires_at > clock_timestamp()`. The time is read *after* taking the lock, so expiry is judged at the serialized moment.
- **G3 idempotent confirm** — `UNIQUE(user_id, idempotency_key)` and `UNIQUE(hold_id)` on bookings; `confirm_hold` returns the stored booking when the key was already used. The client stores one key per hold in localStorage so retries reuse it.
- **G4 owners only** — every function filters by `auth.uid()` server-side; someone else's id gives "not found".
- **G5 reconcile** — `list_events` computes `available = capacity - held - booked` from the same query used by `place_hold`; no separate counter can drift.

## Run locally
```
bun install
bun run dev
```
`.env` holds the public backend URL and key.

## Tests
`TEST_EMAIL=... TEST_PASSWORD=... TEST_EMAIL2=... TEST_PASSWORD2=... bun scripts/race-test.ts`
fires 60 concurrent holds at a 5-seat event, 10 concurrent confirms with one key, and cross-user attempts.
