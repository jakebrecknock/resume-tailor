-- What each Claude call cost, read from the usage Claude reports at the end of its answer.
-- cost_micro is millionths of a dollar; 0 until the answer finishes (a stopped answer keeps what was seen).
ALTER TABLE usage ADD COLUMN in_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage ADD COLUMN out_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE usage ADD COLUMN cost_micro INTEGER NOT NULL DEFAULT 0;
