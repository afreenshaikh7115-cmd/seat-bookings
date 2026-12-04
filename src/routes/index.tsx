import { createFileRoute, Link } from "@tanstack/react-router";

export const Route = createFileRoute("/")({
  head: () => ({ meta: [
    { title: "Seatlock — fair booking for limited seats" },
    { name: "description", content: "Hold and book seats for limited-capacity events. Never oversold." },
    { property: "og:title", content: "Seatlock — fair booking for limited seats" },
    { property: "og:description", content: "Hold and book seats for limited-capacity events. Never oversold." },
    { property: "og:type", content: "website" }, { name: "twitter:card", content: "summary_large_image" },
  ] }),
  component: Index,
});

function Index() {
  return (
    <main className="mx-auto max-w-4xl px-4 py-24">
      <p className="font-mono text-sm uppercase tracking-widest text-primary">Admit one. Exactly one.</p>
      <h1 className="mt-4 font-display text-6xl leading-none sm:text-8xl">Every seat,<br />sold once.</h1>
      <p className="mt-6 max-w-xl text-lg text-muted-foreground">
        Hold seats for two minutes, confirm when you're ready. When a rush hits, the last seat goes to exactly one person.
      </p>
      <div className="mt-10 flex gap-3">
        <Link to="/events" className="btn">Browse events</Link>
        <Link to="/auth" className="btn-ghost">Sign in</Link>
      </div>
    </main>
  );
}
