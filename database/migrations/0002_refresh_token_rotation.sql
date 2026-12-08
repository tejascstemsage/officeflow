-- Distinguish "rotated normally" from "revoked" so the multi-tab grace window
-- never applies to tokens killed by logout, password change or theft detection.
alter table refresh_tokens add column rotated_at timestamptz;
