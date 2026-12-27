CREATE TABLE `api_tokens` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`user_id` text NOT NULL,
	`token_hash` text NOT NULL,
	`prefix` text NOT NULL,
	`scopes` text DEFAULT '["*"]' NOT NULL,
	`outbound_mode` text DEFAULT 'always_ask' NOT NULL,
	`last_used_at` integer,
	`revoked_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `api_tokens_tokenHash_unique` ON `api_tokens` (`token_hash`);--> statement-breakpoint
CREATE INDEX `api_tokens_user` ON `api_tokens` (`user_id`);--> statement-breakpoint
CREATE TABLE `contact_locks` (
	`target_key` text PRIMARY KEY NOT NULL,
	`owner_id` text NOT NULL,
	`fencing_token` integer DEFAULT 1 NOT NULL,
	`expires_at` integer NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `contact_locks_expires` ON `contact_locks` (`expires_at`);--> statement-breakpoint
ALTER TABLE `blocklist` ADD `digest` text;--> statement-breakpoint
ALTER TABLE `blocklist` ADD `sticky` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE INDEX `blocklist_digest` ON `blocklist` (`digest`);--> statement-breakpoint
ALTER TABLE `companies` ADD `domain` text;--> statement-breakpoint
CREATE INDEX `companies_domain` ON `companies` (`domain`);