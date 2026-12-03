-- CLAUDE.md rule 7: review_logs is append-only; only `undone` may change.
CREATE FUNCTION review_logs_append_only() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'review_logs is append-only: DELETE is not allowed';
  END IF;
  IF (to_jsonb(NEW) - 'undone') IS DISTINCT FROM (to_jsonb(OLD) - 'undone') THEN
    RAISE EXCEPTION 'review_logs is append-only: only "undone" may be updated';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
--> statement-breakpoint
CREATE TRIGGER review_logs_append_only
  BEFORE UPDATE OR DELETE ON review_logs
  FOR EACH ROW EXECUTE FUNCTION review_logs_append_only();
