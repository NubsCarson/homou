CREATE TABLE `forgotten` (
	`sid` text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE INDEX `activities_opportunity` ON `activities` (`opportunity_id`);--> statement-breakpoint
CREATE INDEX `ai_runs_contact` ON `ai_runs` (`contact_id`);--> statement-breakpoint
CREATE INDEX `appointments_opportunity` ON `appointments` (`opportunity_id`);--> statement-breakpoint
CREATE INDEX `approvals_contact` ON `approvals` (`contact_id`);--> statement-breakpoint
CREATE INDEX `approvals_run` ON `approvals` (`run_id`);--> statement-breakpoint
CREATE INDEX `calls_message` ON `calls` (`message_id`);--> statement-breakpoint
CREATE INDEX `calls_contact` ON `calls` (`contact_id`);--> statement-breakpoint
CREATE INDEX `files_opportunity` ON `files` (`opportunity_id`);--> statement-breakpoint
CREATE INDEX `messages_contact` ON `messages` (`contact_id`);--> statement-breakpoint
CREATE INDEX `notes_opportunity` ON `notes` (`opportunity_id`);--> statement-breakpoint
CREATE INDEX `tasks_opportunity` ON `tasks` (`opportunity_id`);--> statement-breakpoint
CREATE INDEX `runs_opportunity` ON `workflow_runs` (`opportunity_id`);--> statement-breakpoint
CREATE INDEX `runs_appointment` ON `workflow_runs` (`appointment_id`);
--> statement-breakpoint
-- The deal sheet used to save custom date fields as milliseconds. Calendar days are "YYYY-MM-DD" everywhere else.
-- The extra hour is for years after 2037, where SQLite can be an hour off around the clock change. Midnight must not become the day before.
UPDATE `opportunities` SET `custom` = json_patch(`custom`, (
	SELECT json_group_object(e.key, date(e.value / 1000 + 3600, 'unixepoch', 'localtime')) FROM json_each(`opportunities`.`custom`) e
	JOIN `custom_fields` f ON f.`object` = 'opportunity' AND f.`type` = 'date' AND f.`key` = e.key WHERE e.type = 'integer'
)) WHERE EXISTS (
	SELECT 1 FROM json_each(`opportunities`.`custom`) e
	JOIN `custom_fields` f ON f.`object` = 'opportunity' AND f.`type` = 'date' AND f.`key` = e.key WHERE e.type = 'integer'
);
