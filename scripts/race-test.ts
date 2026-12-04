// Guarantee checks against the live database. Run:
//   TEST_EMAIL=a@x.com TEST_PASSWORD=... [TEST_EMAIL2=b@x.com TEST_PASSWORD2=...] bun scripts/race-test.ts
import { createClient } from "@supabase/supabase-js";

const url = process.env["VITE_SUPABASE_URL"]!;
const key = process.env["VITE_SUPABASE_PUBLISHABLE_KEY"]!;
async function login(email?: string, password?: string) {
  if (!email || !password) return null;
  const c = createClient(url, key, { auth: { persistSession: false } });
  const { error } = await c.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return c;
}
let failed = false;
const check = (ok: boolean, msg: string) => { console.log(ok ? "PASS" : "FAIL", msg); if (!ok) failed = true; };

const a = (await login(process.env["TEST_EMAIL"], process.env["TEST_PASSWORD"]))!;
const b = await login(process.env["TEST_EMAIL2"], process.env["TEST_PASSWORD2"]);
const CAP = 5, N = 60;
const { data: ev, error } = await a.rpc("create_event", { _name: `race ${Date.now()}`, _capacity: CAP });
if (error) throw error;

// G1: N concurrent single-seat holds on a 5-seat event
const res = await Promise.all(Array.from({ length: N }, () => a.rpc("place_hold", { _event: ev.id, _qty: 1 })));
const ok = res.filter((r) => !r.error);
check(ok.length === CAP, `G1 ${ok.length} of ${N} concurrent holds succeeded (capacity ${CAP})`);

// G5
const { data: list } = await a.rpc("list_events");
const row = list!.find((e: { id: string }) => e.id === ev.id);
check(row.available === CAP - row.held - row.booked && row.available === 0, `G5 available=${row.available} held=${row.held} booked=${row.booked}`);

// G3: same confirm fired concurrently 10 times with one key
const hold = ok[0]!.data;
const idem = crypto.randomUUID();
const confirms = await Promise.all(Array.from({ length: 10 }, () => a.rpc("confirm_hold", { _hold: hold.id, _key: idem })));
const ids = new Set(confirms.filter((r) => !r.error).map((r) => r.data.id));
check(ids.size === 1, `G3 10 retries produced ${ids.size} distinct booking(s)`);

// G4: another user cannot touch these
if (b) {
  const r1 = await b.rpc("cancel_hold", { _hold: ok[1]!.data.id });
  const r2 = await b.rpc("cancel_booking", { _booking: [...ids][0] });
  const r3 = await b.rpc("confirm_hold", { _hold: ok[2]!.data.id, _key: crypto.randomUUID() });
  check(!!r1.error && !!r2.error && !!r3.error, "G4 other user refused on cancel hold / cancel booking / confirm");
} else console.log("SKIP G4 (set TEST_EMAIL2/TEST_PASSWORD2)");

// cancel returns seats
await a.rpc("cancel_hold", { _hold: ok[1]!.data.id });
const { data: list2 } = await a.rpc("list_events");
check(list2!.find((e: { id: string }) => e.id === ev.id).available === 1, "cancel returns a seat");
process.exit(failed ? 1 : 0);
