import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { createEvent, listEvents, placeHold, type EventRow } from "@/lib/booking";

export const Route = createFileRoute("/_authenticated/events")({
  head: () => ({ meta: [
    { title: "Events — Seatlock" }, { name: "description", content: "Live seat availability for every event." },
    { property: "og:title", content: "Events — Seatlock" }, { property: "og:description", content: "Live seat availability for every event." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary" },
  ] }),
  component: EventsPage,
});

function EventsPage() {
  const qc = useQueryClient();
  const events = useQuery({ queryKey: ["events"], queryFn: listEvents, refetchInterval: 3000 });
  const [name, setName] = useState("");
  const [cap, setCap] = useState(50);
  const create = useMutation({
    mutationFn: () => createEvent(name, cap),
    onSuccess: () => { setName(""); qc.invalidateQueries({ queryKey: ["events"] }); },
  });

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <h1 className="font-display text-5xl">Events</h1>
      <p className="mt-2 text-muted-foreground">Availability refreshes every few seconds. Holds last 2 minutes.</p>

      <form onSubmit={(e) => { e.preventDefault(); create.mutate(); }} className="ticket mt-8 grid gap-3 p-5 sm:grid-cols-[1fr_8rem_auto] sm:items-end">
        <label className="text-sm">New event name<input required maxLength={200} value={name} onChange={(e) => setName(e.target.value)} className="field" /></label>
        <label className="text-sm">Seats<input type="number" min={1} max={100000} required value={cap} onChange={(e) => setCap(Number(e.target.value))} className="field" /></label>
        <button disabled={create.isPending} className="btn">Create event</button>
        {create.error && <p className="text-sm text-destructive sm:col-span-3">{create.error.message}</p>}
      </form>

      <div className="mt-8 space-y-4">
        {events.isLoading && <p className="text-muted-foreground">Loading…</p>}
        {events.error && <p className="text-destructive">{events.error.message}</p>}
        {events.data?.length === 0 && <p className="text-muted-foreground">No events yet. Create the first one above.</p>}
        {events.data?.map((ev) => <EventCard key={ev.id} ev={ev} />)}
      </div>
    </main>
  );
}

function EventCard({ ev }: { ev: EventRow }) {
  const qc = useQueryClient();
  const nav = useNavigate();
  const [qty, setQty] = useState(1);
  const hold = useMutation({
    mutationFn: () => placeHold(ev.id, qty),
    onSuccess: () => { qc.invalidateQueries(); nav({ to: "/my-bookings" }); },
  });
  const pct = Math.round(((ev.held + ev.booked) / ev.capacity) * 100);
  return (
    <article className="ticket grid gap-4 p-5 sm:grid-cols-[minmax(0,1fr)_auto]">
      <div className="min-w-0">
        <h2 className="truncate font-display text-2xl">{ev.name}</h2>
        <p className="mt-1 font-mono text-sm text-muted-foreground">
          {ev.available} of {ev.capacity} available · {ev.held} held · {ev.booked} booked
        </p>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-muted"><div className="h-full bg-primary" style={{ width: `${pct}%` }} /></div>
      </div>
      <div className="flex items-end gap-2">
        <input type="number" min={1} max={10} value={qty} onChange={(e) => setQty(Number(e.target.value))} aria-label="Seats to hold" className="field w-20" />
        <button disabled={hold.isPending || ev.available < 1} onClick={() => hold.mutate()} className="btn">
          {ev.available < 1 ? "Sold out" : "Hold seats"}
        </button>
      </div>
      {hold.error && <p className="text-sm text-destructive sm:col-span-2">{hold.error.message}</p>}
    </article>
  );
}
