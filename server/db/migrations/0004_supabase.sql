CREATE TABLE `sync_conflicts` (
	`id` text PRIMARY KEY NOT NULL,
	`tbl` text NOT NULL,
	`row_id` text NOT NULL,
	`lost` text NOT NULL,
	`why` text DEFAULT 'newer' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `sync_conflicts_created` ON `sync_conflicts` (`created_at`);--> statement-breakpoint
CREATE TABLE `sync_files` (
	`path` text PRIMARY KEY NOT NULL,
	`state` text NOT NULL,
	`tried_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sync_log` (
	`seq` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`tbl` text NOT NULL,
	`pk` text NOT NULL,
	`at` integer NOT NULL,
	`held_until` integer,
	`error` text
);
--> statement-breakpoint
CREATE INDEX `sync_log_row` ON `sync_log` (`tbl`,`pk`);--> statement-breakpoint
CREATE TABLE `sync_state` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text
);
--> statement-breakpoint
CREATE TABLE `waiting_events` (
	`id` text PRIMARY KEY NOT NULL,
	`event` text NOT NULL,
	`created_at` integer NOT NULL
);
