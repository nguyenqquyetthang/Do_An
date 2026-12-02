ALTER TABLE draw_results
  ALTER COLUMN ticket_id DROP NOT NULL;

ALTER TABLE draw_results
  ADD COLUMN IF NOT EXISTS announced_number VARCHAR(30);

UPDATE draw_results dr
SET announced_number = t.ticket_number
FROM lottery_tickets t
WHERE t.ticket_id = dr.ticket_id
  AND dr.announced_number IS NULL;

UPDATE draw_results
SET ticket_id = NULL
WHERE is_winner = FALSE;

ALTER TABLE draw_results
  ALTER COLUMN announced_number SET NOT NULL;

ALTER TABLE draw_results
  DROP CONSTRAINT IF EXISTS ck_result_prize;

ALTER TABLE draw_results
  ADD CONSTRAINT ck_result_prize CHECK (
    (is_winner = TRUE AND prize_id IS NOT NULL AND ticket_id IS NOT NULL)
    OR
    (is_winner = FALSE AND ticket_id IS NULL)
  );

CREATE UNIQUE INDEX IF NOT EXISTS uq_draw_announced_number
  ON draw_results(draw_id, announced_number);
