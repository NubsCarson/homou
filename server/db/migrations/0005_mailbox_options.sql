ALTER TABLE `mailboxes` ADD `ramp_start` integer DEFAULT 5 NOT NULL;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `ramp_step` integer DEFAULT 3 NOT NULL;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `gap_extra` integer DEFAULT 4 NOT NULL;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `tags` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `reply_to` text;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `paused_reason` text;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `rest_until` integer;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `bounces_from` integer;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `inbox_check` text;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `skip_words` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `known_only` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `import_days` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- Until now the extra was up to half of the gap, so mailboxes that are here already keep the rhythm they have.
UPDATE `mailboxes` SET `gap_extra` = max(1, (`gap_min` + 1) / 2);
