-- Split-box shipments: one order sent in several boxes, each with its own tracking number.
-- tracking_number stays the main (first) box, the one Smart Store and Cafe24 show per product line.
-- tracking_numbers keeps every box in order, main box first. Writers: order-dispatch only (service role).

ALTER TABLE public.order_dispatches
  ADD COLUMN tracking_numbers text[] NOT NULL DEFAULT '{}';

UPDATE public.order_dispatches
   SET tracking_numbers = ARRAY[tracking_number]
 WHERE cardinality(tracking_numbers) = 0;

ALTER TABLE public.order_dispatches
  ADD CONSTRAINT order_dispatches_tracking_numbers_check
  CHECK (
    cardinality(tracking_numbers) <= 20
    AND (cardinality(tracking_numbers) = 0 OR tracking_numbers[1] = tracking_number)
  );
