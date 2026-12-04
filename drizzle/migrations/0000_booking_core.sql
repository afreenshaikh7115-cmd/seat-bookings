CREATE TABLE public.events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  capacity int NOT NULL CHECK (capacity > 0 AND capacity <= 100000),
  organizer_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE public.holds (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  quantity int NOT NULL CHECK (quantity BETWEEN 1 AND 10),
  status text NOT NULL DEFAULT 'held' CHECK (status IN ('held','confirmed','cancelled')),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX holds_event_active ON public.holds(event_id) WHERE status = 'held';
CREATE INDEX holds_user ON public.holds(user_id);
CREATE TABLE public.bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  hold_id uuid NOT NULL UNIQUE REFERENCES public.holds(id),
  event_id uuid NOT NULL REFERENCES public.events(id) ON DELETE CASCADE,
  user_id uuid NOT NULL,
  quantity int NOT NULL CHECK (quantity > 0),
  status text NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed','cancelled')),
  idempotency_key text NOT NULL CHECK (length(idempotency_key) BETWEEN 8 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, idempotency_key)
);
CREATE INDEX bookings_event_active ON public.bookings(event_id) WHERE status = 'confirmed';

GRANT SELECT ON public.events, public.holds, public.bookings TO authenticated;
GRANT ALL ON public.events, public.holds, public.bookings TO service_role;
ALTER TABLE public.events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.holds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bookings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "signed-in read events" ON public.events FOR SELECT TO authenticated USING (true);
CREATE POLICY "own holds" ON public.holds FOR SELECT TO authenticated USING (user_id = auth.uid());
CREATE POLICY "own bookings" ON public.bookings FOR SELECT TO authenticated USING (user_id = auth.uid());

-- Seats in use right now. Caller must hold the event row lock for the result to be stable.
CREATE OR REPLACE FUNCTION public._seats_used(_event uuid, _at timestamptz)
RETURNS TABLE(held int, booked int) LANGUAGE sql STABLE SET search_path = public AS $$
  SELECT
    COALESCE((SELECT sum(quantity) FROM holds WHERE event_id=_event AND status='held' AND expires_at > _at),0)::int,
    COALESCE((SELECT sum(quantity) FROM bookings WHERE event_id=_event AND status='confirmed'),0)::int
$$;
REVOKE EXECUTE ON FUNCTION public._seats_used(uuid, timestamptz) FROM public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_event(_name text, _capacity int)
RETURNS public.events LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE r events;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE='28000'; END IF;
  INSERT INTO events(name, capacity, organizer_id) VALUES (trim(_name), _capacity, auth.uid()) RETURNING * INTO r;
  RETURN r;
END $$;

CREATE OR REPLACE FUNCTION public.list_events()
RETURNS TABLE(id uuid, name text, capacity int, held int, booked int, available int, organizer_id uuid, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT e.id, e.name, e.capacity, u.held, u.booked, e.capacity - u.held - u.booked, e.organizer_id, e.created_at
  FROM events e CROSS JOIN LATERAL _seats_used(e.id, clock_timestamp()) u
  WHERE auth.uid() IS NOT NULL
  ORDER BY e.created_at DESC
$$;

-- G1: lock the event row, recount, insert only if it fits. Concurrent holds on one event serialize here.
CREATE OR REPLACE FUNCTION public.place_hold(_event uuid, _qty int)
RETURNS public.holds LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE cap int; u record; r holds; t timestamptz;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE='28000'; END IF;
  IF _qty IS NULL OR _qty < 1 OR _qty > 10 THEN RAISE EXCEPTION 'quantity must be 1 to 10' USING ERRCODE='22023'; END IF;
  SELECT capacity INTO cap FROM events WHERE id=_event FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'event not found' USING ERRCODE='P0002'; END IF;
  t := clock_timestamp();  -- read after the lock, so expiry is judged at the serialized moment
  SELECT * INTO u FROM _seats_used(_event, t);
  IF u.held + u.booked + _qty > cap THEN
    RAISE EXCEPTION 'not enough seats: % left', cap - u.held - u.booked USING ERRCODE='P0001';
  END IF;
  INSERT INTO holds(event_id, user_id, quantity, expires_at) VALUES (_event, auth.uid(), _qty, t + interval '2 minutes') RETURNING * INTO r;
  RETURN r;
END $$;

-- G3 + G4: one booking per hold (unique hold_id) and per (user, key); owner checked in SQL.
CREATE OR REPLACE FUNCTION public.confirm_hold(_hold uuid, _key text)
RETURNS public.bookings LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE h holds; b bookings;
BEGIN
  IF auth.uid() IS NULL THEN RAISE EXCEPTION 'not signed in' USING ERRCODE='28000'; END IF;
  IF _key IS NULL OR length(_key) < 8 THEN RAISE EXCEPTION 'idempotency key required' USING ERRCODE='22023'; END IF;
  SELECT * INTO h FROM holds WHERE id=_hold;
  IF NOT FOUND OR h.user_id <> auth.uid() THEN RAISE EXCEPTION 'hold not found' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM events WHERE id=h.event_id FOR UPDATE;
  SELECT * INTO h FROM holds WHERE id=_hold FOR UPDATE;
  SELECT * INTO b FROM bookings WHERE user_id=auth.uid() AND idempotency_key=_key;
  IF FOUND THEN
    IF b.hold_id <> _hold THEN RAISE EXCEPTION 'idempotency key already used for another hold' USING ERRCODE='23505'; END IF;
    RETURN b;
  END IF;
  IF h.status = 'confirmed' THEN RAISE EXCEPTION 'hold already confirmed with a different key' USING ERRCODE='23505'; END IF;
  IF h.status <> 'held' OR h.expires_at <= clock_timestamp() THEN RAISE EXCEPTION 'hold expired or cancelled' USING ERRCODE='P0001'; END IF;
  UPDATE holds SET status='confirmed' WHERE id=_hold;
  INSERT INTO bookings(hold_id, event_id, user_id, quantity, idempotency_key)
    VALUES (_hold, h.event_id, auth.uid(), h.quantity, _key) RETURNING * INTO b;
  RETURN b;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_hold(_hold uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  UPDATE holds SET status='cancelled' WHERE id=_hold AND user_id=auth.uid() AND status='held';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'hold not found or not active' USING ERRCODE='42501'; END IF;
END $$;

CREATE OR REPLACE FUNCTION public.cancel_booking(_booking uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE n int;
BEGIN
  UPDATE bookings SET status='cancelled' WHERE id=_booking AND user_id=auth.uid() AND status='confirmed';
  GET DIAGNOSTICS n = ROW_COUNT;
  IF n = 0 THEN RAISE EXCEPTION 'booking not found or not active' USING ERRCODE='42501'; END IF;
END $$;

REVOKE EXECUTE ON FUNCTION public.create_event(text,int), public.list_events(), public.place_hold(uuid,int),
  public.confirm_hold(uuid,text), public.cancel_hold(uuid), public.cancel_booking(uuid) FROM public, anon;
GRANT EXECUTE ON FUNCTION public.create_event(text,int), public.list_events(), public.place_hold(uuid,int),
  public.confirm_hold(uuid,text), public.cancel_hold(uuid), public.cancel_booking(uuid) TO authenticated;