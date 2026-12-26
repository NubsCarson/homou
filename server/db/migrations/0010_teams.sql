CREATE TABLE `assign_log` (
	`id` text PRIMARY KEY NOT NULL,
	`at` integer NOT NULL,
	`by_id` text,
	`why` text DEFAULT 'hand' NOT NULL,
	`from_id` text,
	`to_id` text,
	`items` text NOT NULL,
	`undone_at` integer
);
--> statement-breakpoint
CREATE INDEX `assign_log_at` ON `assign_log` (`at`);--> statement-breakpoint
CREATE TABLE `audit` (
	`id` text PRIMARY KEY NOT NULL,
	`at` integer NOT NULL,
	`member_id` text,
	`door` text,
	`ip` text,
	`what` text NOT NULL,
	`about` text,
	`detail` text
);
--> statement-breakpoint
CREATE INDEX `audit_at` ON `audit` (`at`);--> statement-breakpoint
CREATE TABLE `contact_followers` (
	`contact_id` text NOT NULL,
	`member_id` text NOT NULL,
	`why` text DEFAULT 'hand' NOT NULL,
	`ends_at` integer,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`member_id`, `contact_id`),
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `contact_followers_contact` ON `contact_followers` (`contact_id`);--> statement-breakpoint
CREATE TABLE `conversation_marks` (
	`conversation_id` text NOT NULL,
	`member_id` text NOT NULL,
	`read_at` integer,
	`snoozed_until` integer,
	PRIMARY KEY(`member_id`, `conversation_id`),
	FOREIGN KEY (`conversation_id`) REFERENCES `conversations`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `conversation_marks_conversation` ON `conversation_marks` (`conversation_id`);--> statement-breakpoint
CREATE TABLE `links` (
	`id` text PRIMARY KEY NOT NULL,
	`kind` text NOT NULL,
	`token_hash` text NOT NULL,
	`member_id` text NOT NULL,
	`by_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`expires_at` integer NOT NULL,
	`used_at` integer,
	`revoked_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `links_tokenHash_unique` ON `links` (`token_hash`);--> statement-breakpoint
CREATE TABLE `member_logins` (
	`member_id` text PRIMARY KEY NOT NULL,
	`password` text,
	`password_at` integer,
	`totp` text,
	`totp_last` integer,
	`recovery` text DEFAULT '[]' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `members` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text DEFAULT '' NOT NULL,
	`email` text,
	`phone` text,
	`title` text,
	`color` text DEFAULT '#2563EB' NOT NULL,
	`photo_id` text,
	`role` text DEFAULT 'member' NOT NULL,
	`sees` text DEFAULT 'all' NOT NULL,
	`rights` text DEFAULT '{}' NOT NULL,
	`status` text DEFAULT 'invited' NOT NULL,
	`short` text NOT NULL,
	`timezone` text,
	`locale` text,
	`hours` text,
	`days_off` text DEFAULT '[]' NOT NULL,
	`away_until` integer,
	`signature` text,
	`number` text,
	`mailbox_id` text,
	`ring_phone` integer DEFAULT false NOT NULL,
	`ring_in_hours` integer DEFAULT false NOT NULL,
	`notices` text DEFAULT '{}' NOT NULL,
	`ai_cap_usd` real,
	`joined_at` integer,
	`left_at` integer,
	`leaving` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `members_email_unique` ON `members` (`email`);--> statement-breakpoint
CREATE UNIQUE INDEX `members_short_unique` ON `members` (`short`);--> statement-breakpoint
CREATE TABLE `numbers` (
	`number` text PRIMARY KEY NOT NULL,
	`member_id` text,
	`ring` text,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text NOT NULL,
	`created_at` integer NOT NULL,
	`seen_at` integer NOT NULL,
	`ends_at` integer NOT NULL,
	`proved_at` integer,
	`device` text,
	`ip` text
);
--> statement-breakpoint
CREATE INDEX `sessions_member` ON `sessions` (`member_id`);--> statement-breakpoint
CREATE TABLE `sign_in_steps` (
	`id` text PRIMARY KEY NOT NULL,
	`member_id` text,
	`kind` text NOT NULL,
	`data` text,
	`tries` integer DEFAULT 0 NOT NULL,
	`expires_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `sign_in_tries` (
	`key` text PRIMARY KEY NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`until` integer,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `turns` (
	`list_id` text NOT NULL,
	`member_id` text NOT NULL,
	`given` integer DEFAULT 0 NOT NULL,
	`last_at` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`list_id`, `member_id`)
);
--> statement-breakpoint
ALTER TABLE `activities` ADD `member_id` text;--> statement-breakpoint
CREATE INDEX `activities_member` ON `activities` (`member_id`,`created_at`) WHERE "activities"."member_id" is not null;--> statement-breakpoint
ALTER TABLE `agents` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `agents` ADD `hand_to` text;--> statement-breakpoint
ALTER TABLE `ai_runs` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `ai_threads` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `appointments` ADD `assigned_id` text;--> statement-breakpoint
ALTER TABLE `appointments` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `appointments` ADD `with_ids` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
CREATE INDEX `appointments_assigned` ON `appointments` (`assigned_id`) WHERE "appointments"."assigned_id" is not null;--> statement-breakpoint
ALTER TABLE `approvals` ADD `asked_id` text;--> statement-breakpoint
ALTER TABLE `approvals` ADD `decided_id` text;--> statement-breakpoint
ALTER TABLE `calendars` ADD `team` text;--> statement-breakpoint
ALTER TABLE `calls` ADD `member_id` text;--> statement-breakpoint
CREATE INDEX `calls_member` ON `calls` (`member_id`,`started_at`) WHERE "calls"."member_id" is not null;--> statement-breakpoint
ALTER TABLE `companies` ADD `assigned_id` text;--> statement-breakpoint
CREATE INDEX `companies_assigned` ON `companies` (`assigned_id`) WHERE "companies"."assigned_id" is not null;--> statement-breakpoint
ALTER TABLE `contacts` ADD `assigned_id` text;--> statement-breakpoint
CREATE INDEX `contacts_assigned` ON `contacts` (`assigned_id`) WHERE "contacts"."assigned_id" is not null;--> statement-breakpoint
ALTER TABLE `dashboards` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `dashboards` ADD `edited_id` text;--> statement-breakpoint
ALTER TABLE `dashboards` ADD `edited_at` integer;--> statement-breakpoint
ALTER TABLE `email_sends` ADD `member_id` text;--> statement-breakpoint
CREATE INDEX `email_sends_member` ON `email_sends` (`member_id`,`sent_at`) WHERE "email_sends"."member_id" is not null;--> statement-breakpoint
ALTER TABLE `files` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `mailboxes` ADD `others_send` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `messages` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `mention_ids` text;--> statement-breakpoint
CREATE INDEX `messages_member` ON `messages` (`member_id`,`created_at`) WHERE "messages"."member_id" is not null;--> statement-breakpoint
ALTER TABLE `notes` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `notes` ADD `mention_ids` text;--> statement-breakpoint
ALTER TABLE `notifications` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `notifications` ADD `kind` text;--> statement-breakpoint
ALTER TABLE `notifications` ADD `mail` text;--> statement-breakpoint
CREATE INDEX `notifications_member` ON `notifications` (`member_id`,`created_at`) WHERE "notifications"."member_id" is not null;--> statement-breakpoint
ALTER TABLE `opportunities` ADD `assigned_id` text;--> statement-breakpoint
CREATE INDEX `opps_assigned` ON `opportunities` (`assigned_id`) WHERE "opportunities"."assigned_id" is not null;--> statement-breakpoint
ALTER TABLE `pipelines` ADD `edited_id` text;--> statement-breakpoint
ALTER TABLE `pipelines` ADD `edited_at` integer;--> statement-breakpoint
ALTER TABLE `smart_lists` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `assigned_id` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `member_id` text;--> statement-breakpoint
CREATE INDEX `tasks_assigned` ON `tasks` (`assigned_id`) WHERE "tasks"."assigned_id" is not null;--> statement-breakpoint
ALTER TABLE `templates` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `templates` ADD `edited_id` text;--> statement-breakpoint
ALTER TABLE `templates` ADD `edited_at` integer;--> statement-breakpoint
ALTER TABLE `workflow_people` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `workflow_versions` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `workflows` ADD `member_id` text;--> statement-breakpoint
ALTER TABLE `workflows` ADD `edited_id` text;--> statement-breakpoint
ALTER TABLE `workflows` ADD `edited_at` integer;