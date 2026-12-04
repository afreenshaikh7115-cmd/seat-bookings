import { createFileRoute } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { cancelBooking, cancelHold, confirmHold, idempotencyKeyFor, myStuff } from "@/lib/booking";

export const Route = createFileRoute("/_authenticated/my-bookings")({
  head: () => ({ meta: [
    { title: "My bookings — Seatlock" }, { name: "description", content: "Your holds and bookings." },
    { property: "og:title", content: "My bookings — Seatlock" }, { property: "og:description", content: "Your holds and bookings." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: MyPage,
});

function useNow() {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  return now;
}

function MyPage() {
  const qc = useQueryClient();
  const now = useNow();
  const q = useQuery({ queryKey: ["mine"], queryFn: myStuff, refetchInterval: 5000 });
  const done = () => qc.invalidateQueries();
  const confirm = useMutation({ mutationFn: (id: string) => confirmHold(id, idempotencyKeyFor(id)), onSuccess: done });
  const cHold = useMutation({ mutationFn: cancelHold, onSuccess: done });
  const cBook = useMutation({ mutationFn: cancelBooking, onSuccess: done });
  const err = confirm.error ?? cHold.error ?? cBook.error;

  const active = (q.data?.holds ?? []).filter((h) => h.status === "held" && new Date(h.expires_at).getTime() > now);
  const past = (q.data?.holds ?? []).filter((h) => !active.includes(h) && h.status !== "confirmed");

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="font-display text-5xl">My bookings</h1>
      {err && <p className="mt-4 text-destructive">{err.message}</p>}
      {q.isLoading && <p className="mt-4 text-muted-foreground">Loading…</p>}

      <h2 className="mt-10 font-display text-2xl">Active holds</h2>
      <div className="mt-3 space-y-3">
        {active.length === 0 && <p className="text-muted-foreground">No active holds.</p>}
        {active.map((h) => {
          const left = Math.max(0, Math.floor((new Date(h.expires_at).getTime() - now) / 1000));
          return (
            <div key={h.id} className="ticket grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
              <div className="min-w-0">
                <p className="truncate font-semibold">{h.events?.name}</p>
                <p className="font-mono text-sm text-muted-foreground">{h.quantity} seat(s) · expires in <span className="text-primary">{Math.floor(left / 60)}:{String(left % 60).padStart(2, "0")}</span></p>
              </div>
              <div className="flex gap-2">
                <button className="btn" disabled={confirm.isPending} onClick={() => confirm.mutate(h.id)}>Confirm</button>
                <button className="btn-ghost" onClick={() => cHold.mutate(h.id)}>Cancel</button>
              </div>
            </div>
          );
        })}
      </div>

      <h2 className="mt-10 font-display text-2xl">Bookings</h2>
      <div className="mt-3 space-y-3">
        {q.data?.bookings.length === 0 && <p className="text-muted-foreground">No bookings yet.</p>}
        {q.data?.bookings.map((b) => (
          <div key={b.id} className="ticket grid gap-3 p-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center">
            <div className="min-w-0">
              <p className="truncate font-semibold">{b.events?.name}</p>
              <p className="font-mono text-sm text-muted-foreground">{b.quantity} seat(s) · {b.status} · #{b.id.slice(0, 8)}</p>
            </div>
            {b.status === "confirmed" && <button className="btn-ghost" onClick={() => cBook.mutate(b.id)}>Cancel booking</button>}
          </div>
        ))}
      </div>

      {past.length > 0 && <>
        <h2 className="mt-10 font-display text-2xl">Released holds</h2>
        <ul className="mt-3 space-y-1 font-mono text-sm text-muted-foreground">
          {past.map((h) => <li key={h.id}>{h.events?.name} · {h.quantity} seat(s) · {h.status === "cancelled" ? "cancelled" : "expired"}</li>)}
        </ul>
      </>}
    </main>
  );
}
