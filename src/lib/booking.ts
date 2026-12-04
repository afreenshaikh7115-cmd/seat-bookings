import { supabase } from "@/integrations/supabase/client";

// All seat logic lives in Postgres functions (drizzle/migrations). The browser only calls them;
// the database checks ownership with auth.uid() and capacity under a row lock.
export type EventRow = {
  id: string; name: string; capacity: number; held: number; booked: number;
  available: number; organizer_id: string; created_at: string;
};

function unwrap<T>(r: { data: T | null; error: { message: string } | null }): T {
  if (r.error) throw new Error(r.error.message);
  return r.data as T;
}

export async function listEvents(): Promise<EventRow[]> {
  return unwrap(await supabase.rpc("list_events")) as EventRow[];
}
export async function createEvent(name: string, capacity: number) {
  return unwrap(await supabase.rpc("create_event", { _name: name, _capacity: capacity }));
}
export async function placeHold(eventId: string, qty: number) {
  return unwrap(await supabase.rpc("place_hold", { _event: eventId, _qty: qty }));
}
export async function confirmHold(holdId: string, key: string) {
  return unwrap(await supabase.rpc("confirm_hold", { _hold: holdId, _key: key }));
}
export async function cancelHold(holdId: string) {
  unwrap(await supabase.rpc("cancel_hold", { _hold: holdId }));
}
export async function cancelBooking(id: string) {
  unwrap(await supabase.rpc("cancel_booking", { _booking: id }));
}
export async function myStuff() {
  const holds = unwrap(await supabase.from("holds").select("*, events(name)").order("created_at", { ascending: false }));
  const bookings = unwrap(await supabase.from("bookings").select("*, events(name)").order("created_at", { ascending: false }));
  return { holds, bookings };
}

// One idempotency key per hold, kept across retries and reloads so a repeated confirm reuses it.
export function idempotencyKeyFor(holdId: string): string {
  const k = `idem:${holdId}`;
  let v = localStorage.getItem(k);
  if (!v) { v = crypto.randomUUID(); localStorage.setItem(k, v); }
  return v;
}
