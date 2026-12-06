-- ROLLBACK of 20261207030000_maintenance_invoice_atomic.sql (run only to undo that migration).
-- Drops the new function. Invoices it wrote stay (history is never deleted); the app must be on a version that does not
-- call it (the maintenance panel then fails to save online and queues the operation).
DROP FUNCTION IF EXISTS public.process_maintenance_invoice_atomic(text, text, text, text, numeric, numeric, text, text, numeric, uuid, numeric, timestamptz);
