ALTER TABLE gmail_grants ADD COLUMN backfill boolean NOT NULL DEFAULT true,
 ADD COLUMN page_token varchar(4096),
 ADD COLUMN window_start bigint,
 ADD COLUMN window_end bigint,
 ADD COLUMN pages integer NOT NULL DEFAULT 0,
 ADD COLUMN last_scan_end bigint,
 ADD CONSTRAINT mail_window CHECK(page_token IS NULL OR (window_start IS NOT NULL AND window_end>window_start));
