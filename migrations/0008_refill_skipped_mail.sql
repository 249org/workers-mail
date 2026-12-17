-- Backfill used to skip most of each span it read, leaving holes in older mail.
-- Walk every folder again from the top; mail already held is passed over.
UPDATE folders SET oldest_uid = last_uid + 1 WHERE last_uid IS NOT NULL;
--> statement-breakpoint
UPDATE mailboxes SET backfill_complete = 0 WHERE type = 'external_imap';
