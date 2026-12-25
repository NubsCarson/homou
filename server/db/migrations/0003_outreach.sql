CREATE TABLE `ai_threads` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text,
	`pinned_at` integer,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `blocklist` (
	`id` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL,
	`reason` text DEFAULT 'manual' NOT NULL,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `blocklist_value_unique` ON `blocklist` (`value`);--> statement-breakpoint
CREATE TABLE `campaign_leads` (
	`id` text PRIMARY KEY NOT NULL,
	`campaign_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`status` text DEFAULT 'waiting' NOT NULL,
	`step_id` text,
	`next_at` integer,
	`mailbox_id` text,
	`thread_id` text,
	`vars` text DEFAULT '{}' NOT NULL,
	`interest` text,
	`reason` text,
	`last_sent_at` integer,
	`replied_at` integer,
	`finished_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`campaign_id`) REFERENCES `campaigns`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `campaign_leads_once` ON `campaign_leads` (`campaign_id`,`contact_id`);--> statement-breakpoint
CREATE INDEX `campaign_leads_due` ON `campaign_leads` (`campaign_id`,`status`,`next_at`);--> statement-breakpoint
CREATE INDEX `campaign_leads_contact` ON `campaign_leads` (`contact_id`);--> statement-breakpoint
CREATE TABLE `campaigns` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'draft' NOT NULL,
	`steps` text DEFAULT '[]' NOT NULL,
	`settings` text NOT NULL,
	`mailbox_ids` text DEFAULT '[]' NOT NULL,
	`practice` integer DEFAULT false NOT NULL,
	`paused_reason` text,
	`launched_at` integer,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `dashboards` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`description` text,
	`widgets` text DEFAULT '[]' NOT NULL,
	`range` text DEFAULT '30d' NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `email_events` (
	`id` text PRIMARY KEY NOT NULL,
	`message_id` text NOT NULL,
	`type` text NOT NULL,
	`at` integer NOT NULL,
	`machine` integer DEFAULT false NOT NULL,
	`url` text,
	`detail` text,
	`ref` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_events_ref_unique` ON `email_events` (`ref`);--> statement-breakpoint
CREATE INDEX `email_events_message` ON `email_events` (`message_id`,`type`);--> statement-breakpoint
CREATE INDEX `email_events_at` ON `email_events` (`type`,`at`);--> statement-breakpoint
CREATE TABLE `email_sends` (
	`message_id` text PRIMARY KEY NOT NULL,
	`token` text NOT NULL,
	`contact_id` text,
	`campaign_id` text,
	`lead_id` text,
	`workflow_id` text,
	`step_id` text,
	`variant_id` text,
	`mailbox_id` text,
	`sent_at` integer NOT NULL,
	`practice` integer DEFAULT false NOT NULL,
	`tracks_opens` integer DEFAULT false NOT NULL,
	`tracks_clicks` integer DEFAULT false NOT NULL,
	`links` text DEFAULT '[]' NOT NULL,
	`opened_at` integer,
	`clicked_at` integer,
	`replied_at` integer,
	`auto_replied_at` integer,
	`bounced_at` integer,
	`unsubscribed_at` integer,
	`positive` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `email_sends_token_unique` ON `email_sends` (`token`);--> statement-breakpoint
CREATE INDEX `email_sends_campaign` ON `email_sends` (`campaign_id`,`sent_at`);--> statement-breakpoint
CREATE INDEX `email_sends_workflow` ON `email_sends` (`workflow_id`,`step_id`);--> statement-breakpoint
CREATE INDEX `email_sends_mailbox` ON `email_sends` (`mailbox_id`,`sent_at`);--> statement-breakpoint
CREATE INDEX `email_sends_contact` ON `email_sends` (`contact_id`,`sent_at`);--> statement-breakpoint
CREATE INDEX `email_sends_lead` ON `email_sends` (`lead_id`);--> statement-breakpoint
CREATE TABLE `google_calendars` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`calendar_id` text NOT NULL,
	`name` text NOT NULL,
	`color` text,
	`primary` integer DEFAULT false NOT NULL,
	`can_write` integer DEFAULT false NOT NULL,
	`on` integer DEFAULT false NOT NULL,
	`sync_token` text
);
--> statement-breakpoint
CREATE TABLE `knowledge_chunks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`source_id` text NOT NULL,
	`path` text NOT NULL,
	`title` text DEFAULT '' NOT NULL,
	`part` integer DEFAULT 0 NOT NULL,
	`line` integer,
	`text` text NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `knowledge`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `knowledge_chunks_source` ON `knowledge_chunks` (`source_id`,`path`,`part`);--> statement-breakpoint
CREATE TABLE `mailboxes` (
	`id` text PRIMARY KEY NOT NULL,
	`email` text NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`signature` text,
	`paused` integer DEFAULT false NOT NULL,
	`daily_limit` integer DEFAULT 30 NOT NULL,
	`ramp_up` integer DEFAULT true NOT NULL,
	`gap_min` integer DEFAULT 8 NOT NULL,
	`dns` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `mailboxes_email_unique` ON `mailboxes` (`email`);--> statement-breakpoint
ALTER TABLE `agents` ADD `tone` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `length` text DEFAULT 'normal' NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `shares` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `agents` ADD `scope` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `ai_runs` ADD `file_ids` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `appointments` ADD `google_calendar_id` text;--> statement-breakpoint
ALTER TABLE `appointments` ADD `manage_token` text;--> statement-breakpoint
ALTER TABLE `appointments` ADD `answers` text;--> statement-breakpoint
ALTER TABLE `appointments` ADD `guest_timezone` text;--> statement-breakpoint
CREATE UNIQUE INDEX `appointments_manageToken_unique` ON `appointments` (`manage_token`);--> statement-breakpoint
ALTER TABLE `calendars` ADD `booking` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `calendars` ADD `google_calendar_id` text;--> statement-breakpoint
ALTER TABLE `calendars` ADD `conflict_ids` text;--> statement-breakpoint
ALTER TABLE `google_events` ADD `calendar_id` text;--> statement-breakpoint
ALTER TABLE `knowledge` ADD `kind` text DEFAULT 'note' NOT NULL;--> statement-breakpoint
ALTER TABLE `knowledge` ADD `agent_ids` text;--> statement-breakpoint
ALTER TABLE `knowledge` ADD `config` text DEFAULT '{}' NOT NULL;--> statement-breakpoint
ALTER TABLE `knowledge` ADD `status` text DEFAULT 'ready' NOT NULL;--> statement-breakpoint
ALTER TABLE `knowledge` ADD `error` text;--> statement-breakpoint
ALTER TABLE `knowledge` ADD `item_count` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `knowledge` ADD `synced_at` integer;--> statement-breakpoint
ALTER TABLE `messages` ADD `mailbox_id` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `campaign_id` text;--> statement-breakpoint
-- Word search over knowledge_chunks. Drizzle does not know virtual tables, so this part is written by hand.
CREATE VIRTUAL TABLE knowledge_fts USING fts5(title, path, text, content='knowledge_chunks', content_rowid='id', tokenize="porter unicode61 tokenchars '_'");
--> statement-breakpoint
CREATE TRIGGER knowledge_chunks_added AFTER INSERT ON knowledge_chunks BEGIN INSERT INTO knowledge_fts(rowid, title, path, text) VALUES (new.id, new.title, new.path, new.text); END;
--> statement-breakpoint
CREATE TRIGGER knowledge_chunks_removed AFTER DELETE ON knowledge_chunks BEGIN INSERT INTO knowledge_fts(knowledge_fts, rowid, title, path, text) VALUES ('delete', old.id, old.title, old.path, old.text); END;
--> statement-breakpoint
CREATE TRIGGER knowledge_chunks_changed AFTER UPDATE ON knowledge_chunks BEGIN INSERT INTO knowledge_fts(knowledge_fts, rowid, title, path, text) VALUES ('delete', old.id, old.title, old.path, old.text); INSERT INTO knowledge_fts(rowid, title, path, text) VALUES (new.id, new.title, new.path, new.text); END;
