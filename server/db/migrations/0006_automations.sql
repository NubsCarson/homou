-- Campaigns become automations, and nobody loses one. Only new tables, added columns and dropped columns: rebuilding workflow_runs or messages would take their logs, calls and files along.
CREATE TABLE `workflow_people` (
	`id` text PRIMARY KEY NOT NULL,
	`workflow_id` text NOT NULL,
	`contact_id` text NOT NULL,
	`run_id` text,
	`source` text,
	`vars` text DEFAULT '{}' NOT NULL,
	`start_at` integer,
	`batch` text,
	`started_at` integer,
	`left_out` text,
	`paused_at` integer,
	`paused_reason` text,
	`mailbox_id` text,
	`mailbox_at` integer,
	`away_until` integer,
	`first_email_at` integer,
	`last_email_at` integer,
	`first_answer_at` integer,
	`last_answer_at` integer,
	`interest` text,
	`interest_at` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`workflow_id`) REFERENCES `workflows`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `workflow_people_once` ON `workflow_people` (`workflow_id`,`contact_id`);--> statement-breakpoint
CREATE INDEX `workflow_people_start` ON `workflow_people` (`workflow_id`,`run_id`,`start_at`);--> statement-breakpoint
CREATE INDEX `workflow_people_contact` ON `workflow_people` (`contact_id`);--> statement-breakpoint
ALTER TABLE `contacts` ADD `email_status` text;--> statement-breakpoint
ALTER TABLE `workflows` ADD `practice` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `workflows` ADD `paused_reason` text;--> statement-breakpoint
ALTER TABLE `workflows` ADD `launched_at` integer;--> statement-breakpoint
ALTER TABLE `workflows` ADD `finished_at` integer;--> statement-breakpoint
ALTER TABLE `workflows` ADD `wordings_off` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `turn_at` integer;--> statement-breakpoint
ALTER TABLE `workflow_runs` ADD `outcome` text;--> statement-breakpoint
CREATE INDEX `runs_turn` ON `workflow_runs` (`workflow_id`,`turn_at`);--> statement-breakpoint
ALTER TABLE `tasks` ADD `workflow_id` text;--> statement-breakpoint
ALTER TABLE `tasks` ADD `step_id` text;--> statement-breakpoint
CREATE INDEX `tasks_workflow` ON `tasks` (`workflow_id`,`step_id`);--> statement-breakpoint
ALTER TABLE `messages` ADD `workflow_id` text;--> statement-breakpoint
ALTER TABLE `messages` ADD `step_id` text;--> statement-breakpoint
ALTER TABLE `email_sends` ADD `run_id` text;--> statement-breakpoint
ALTER TABLE `email_sends` ADD `paced` integer DEFAULT false NOT NULL;--> statement-breakpoint
-- Settings count at once from now on. The ones that really run today stay in force, and not a change that was never made live.
UPDATE `workflows` SET `settings` = (SELECT v.`settings` FROM `workflow_versions` v WHERE v.`id` = `workflows`.`version_id`)
WHERE `status` = 'published' AND EXISTS (SELECT 1 FROM `workflow_versions` v WHERE v.`id` = `workflows`.`version_id`);
--> statement-breakpoint
-- Where emails go out from and what they count was a choice in every email step. It is one for the whole automation now, so it moves to where it is shown.
WITH g AS (SELECT w.`id`, coalesce((SELECT v.`graph` FROM `workflow_versions` v WHERE v.`id` = w.`version_id` AND w.`status` = 'published'), w.`draft`) `graph` FROM `workflows` w),
	said AS (SELECT g.`id`, t.`key`, t.`value` FROM g, json_tree(g.`graph`) t WHERE (t.`key` = 'track' AND t.`value` IN ('opens', 'clicks', 'both')) OR (t.`key` = 'mailboxId' AND t.`value` <> ''))
UPDATE `workflows` SET `settings` = json_set(`settings`, '$.email', json_object(
	'mailboxes', json((SELECT json_group_array(DISTINCT s.`value`) FROM said s WHERE s.`id` = `workflows`.`id` AND s.`key` = 'mailboxId' AND s.`value` IN (SELECT `id` FROM `mailboxes`))),
	'trackOpens', json(CASE WHEN EXISTS (SELECT 1 FROM said s WHERE s.`id` = `workflows`.`id` AND s.`value` IN ('opens', 'both')) THEN 'true' ELSE 'false' END),
	'trackClicks', json(CASE WHEN EXISTS (SELECT 1 FROM said s WHERE s.`id` = `workflows`.`id` AND s.`value` IN ('clicks', 'both')) THEN 'true' ELSE 'false' END)))
WHERE `id` IN (SELECT `id` FROM said);
--> statement-breakpoint
UPDATE `messages` SET `workflow_id` = (SELECT r.`workflow_id` FROM `workflow_runs` r WHERE r.`id` = `messages`.`run_id`) WHERE `source` = 'workflow' AND `run_id` IS NOT NULL;
--> statement-breakpoint
UPDATE `email_sends` SET `run_id` = (SELECT m.`run_id` FROM `messages` m WHERE m.`id` = `email_sends`.`message_id`) WHERE `workflow_id` IS NOT NULL;
--> statement-breakpoint
-- One row for everyone who went through an automation, with their newest run, or the one that is still going. Its id is made of the two it is about,
-- so that two computers with the same data end up with the same row and not with one each.
INSERT INTO `workflow_people` (`id`, `workflow_id`, `contact_id`, `run_id`, `started_at`, `created_at`)
SELECT replace(r.`workflow_id`, '-', '') || replace(r.`contact_id`, '-', ''), r.`workflow_id`, r.`contact_id`,
	(SELECT x.`id` FROM `workflow_runs` x WHERE x.`workflow_id` = r.`workflow_id` AND x.`contact_id` = r.`contact_id` AND x.`test` = 0 ORDER BY x.`status` IN ('active', 'waiting') DESC, x.`created_at` DESC, x.`id` DESC LIMIT 1),
	min(r.`created_at`), min(r.`created_at`)
FROM `workflow_runs` r WHERE r.`test` = 0 AND r.`contact_id` IS NOT NULL GROUP BY r.`workflow_id`, r.`contact_id`;
--> statement-breakpoint
-- Texts, calls, tasks and emails count per step from here on. The moment of the last thing that happened before stands for now, because that is the same on every computer.
INSERT INTO `settings` (`key`, `value`, `secret`, `updated_at`)
SELECT 'stats_since', CAST(t.`at` AS text), 0, t.`at` FROM (SELECT max(coalesce((SELECT max(`created_at`) FROM `messages`), 0), coalesce((SELECT max(`created_at`) FROM `tasks`), 0), max(r.`created_at`)) `at`, count(*) `n` FROM `workflow_runs` r WHERE r.`test` = 0) t WHERE t.`n` > 0;
--> statement-breakpoint
-- Every campaign becomes an automation under its own id, with the same steps and wordings, and everyone in it stays where they are: campaigns-to-automations.ts.
-- update.ts runs that in this place. Anything else that runs this file stops here, before a campaign could be lost.
SELECT in_code('campaigns');
--> statement-breakpoint
-- What campaigns sent counts for the automations they are now, and what a deleted one sent still counts for its mailboxes.
UPDATE `email_sends` SET `workflow_id` = `campaign_id`, `paced` = 1 WHERE `campaign_id` IS NOT NULL;
--> statement-breakpoint
UPDATE `messages` SET `workflow_id` = `campaign_id`, `step_id` = (SELECT s.`step_id` FROM `email_sends` s WHERE s.`message_id` = `messages`.`id`) WHERE `campaign_id` IS NOT NULL;
--> statement-breakpoint
-- An email that was on its way goes out in its turn, once the automation carries on, and not by itself.
UPDATE `messages` SET `status` = 'failed', `scheduled_at` = NULL, `error` = 'It was on its way when the CRM was updated, so it was held back.' WHERE `campaign_id` IS NOT NULL AND (`status` IN ('scheduled', 'queued', 'sending') OR (`status` = 'failed' AND `error` LIKE '%This email goes out by itself%'));
--> statement-breakpoint
UPDATE `activities` SET `meta` = json_patch(json_remove(`meta`, '$.campaignId', '$.leadId'), json_object('workflowId', json_extract(`meta`, '$.campaignId'), 'personId', json_extract(`meta`, '$.leadId'))) WHERE json_type(`meta`, '$.campaignId') = 'text';
--> statement-breakpoint
UPDATE `waiting_events` SET `event` = json_set(`event`, '$.data.workflowId', json_extract(`event`, '$.data.campaignId'), '$.data.personId', json_extract(`event`, '$.data.leadId'), '$.data.runId', json_extract(`event`, '$.data.leadId')) WHERE json_type(`event`, '$.data.campaignId') = 'text';
--> statement-breakpoint
UPDATE `notifications` SET `link` = '/workflows/' || substr(`link`, 12) WHERE `link` LIKE '/campaigns/%';
--> statement-breakpoint
UPDATE `settings` SET `key` = 'sample_automations' WHERE `key` = 'sample_campaigns';
--> statement-breakpoint
-- With Supabase connected: what had not gone up yet goes up under its new name, or the older state in there would win.
INSERT INTO `sync_log` (`tbl`, `pk`, `at`) SELECT n.`tbl`, l.`pk`, l.`at` FROM `sync_log` l JOIN (SELECT 'campaigns' `was`, 'workflows' `tbl` UNION ALL SELECT 'campaigns', 'workflow_versions' UNION ALL SELECT 'campaign_leads', 'workflow_people' UNION ALL SELECT 'campaign_leads', 'workflow_runs') n ON n.`was` = l.`tbl`;
--> statement-breakpoint
INSERT INTO `sync_log` (`tbl`, `pk`, `at`) SELECT 'workflow_people', p.`id`, l.`at` FROM `sync_log` l JOIN `workflow_people` p ON p.`run_id` = l.`pk` WHERE l.`tbl` = 'workflow_runs';
--> statement-breakpoint
DELETE FROM `sync_log` WHERE `tbl` IN ('campaigns', 'campaign_leads');--> statement-breakpoint
ALTER TABLE `messages` DROP COLUMN `campaign_id`;--> statement-breakpoint
CREATE INDEX `messages_workflow` ON `messages` (`workflow_id`,`step_id`);--> statement-breakpoint
DROP INDEX `email_sends_campaign`;--> statement-breakpoint
DROP INDEX `email_sends_lead`;--> statement-breakpoint
ALTER TABLE `email_sends` DROP COLUMN `campaign_id`;--> statement-breakpoint
ALTER TABLE `email_sends` DROP COLUMN `lead_id`;--> statement-breakpoint
CREATE INDEX `email_sends_flow` ON `email_sends` (`workflow_id`,`sent_at`);--> statement-breakpoint
CREATE INDEX `email_sends_run` ON `email_sends` (`run_id`);--> statement-breakpoint
DROP TABLE `campaign_leads`;--> statement-breakpoint
DROP TABLE `campaigns`;--> statement-breakpoint
UPDATE `contacts` SET `email_status` = 'invalid' WHERE `email` IN (SELECT `value` FROM `blocklist` WHERE `reason` = 'bounced');
--> statement-breakpoint
-- The steps that put people into a campaign or took them out of one are the ones for automations now, with the same id in them. Before the next one, which gives the campaign its new name too.
-- One with a name of its own has that between its type and its settings, so it says nothing about which ones. It never does more than before.
UPDATE `workflows` SET `draft` = replace(replace(replace(replace(replace(replace(replace(`draft`,
	'"type":"add_to_campaign"', '"type":"add_to_workflow"'), '"type":"stop_campaign","config":{}', '"type":"remove_from_workflow","config":{"scope":"campaigns"}'),
	'"type":"stop_campaign","config":{"campaignId":""', '"type":"remove_from_workflow","config":{"scope":"campaigns"'), '"type":"stop_campaign","config":{"campaignId":null', '"type":"remove_from_workflow","config":{"scope":"campaigns"'),
	'"type":"stop_campaign","config":{', '"type":"remove_from_workflow","config":{"scope":"one",'), '"type":"stop_campaign"', '"type":"remove_from_workflow"'), '"campaignId":', '"workflowId":')
WHERE `draft` LIKE '%"type":"add_to_campaign"%' OR `draft` LIKE '%"type":"stop_campaign"%';
--> statement-breakpoint
UPDATE `workflow_versions` SET `graph` = replace(replace(replace(replace(replace(replace(replace(`graph`,
	'"type":"add_to_campaign"', '"type":"add_to_workflow"'), '"type":"stop_campaign","config":{}', '"type":"remove_from_workflow","config":{"scope":"campaigns"}'),
	'"type":"stop_campaign","config":{"campaignId":""', '"type":"remove_from_workflow","config":{"scope":"campaigns"'), '"type":"stop_campaign","config":{"campaignId":null', '"type":"remove_from_workflow","config":{"scope":"campaigns"'),
	'"type":"stop_campaign","config":{', '"type":"remove_from_workflow","config":{"scope":"one",'), '"type":"stop_campaign"', '"type":"remove_from_workflow"'), '"campaignId":', '"workflowId":')
WHERE `graph` LIKE '%"type":"add_to_campaign"%' OR `graph` LIKE '%"type":"stop_campaign"%';
--> statement-breakpoint
-- An email that is opened or a link that is clicked is now one of the things that can happen in an automation. What listened to one campaign keeps its id, and what listened to campaigns goes on hearing emails to a list. The other two never did.
UPDATE `workflows` SET `draft` = replace(replace(replace(replace(replace(replace(replace(`draft`,
	'"type":"email_opened","config":{}', '"type":"automation_event","config":{"what":"opened"}'), '"type":"email_opened","config":{', '"type":"automation_event","config":{"what":"opened",'),
	'"type":"link_clicked","config":{}', '"type":"automation_event","config":{"what":"clicked"}'), '"type":"link_clicked","config":{', '"type":"automation_event","config":{"what":"clicked",'),
	'"type":"campaign_event","config":{}', '"type":"automation_event","config":{"lists":true}'), '"type":"campaign_event","config":{', '"type":"automation_event","config":{"lists":true,'), '"campaignId":', '"workflowId":')
WHERE `draft` LIKE '%"type":"email_opened"%' OR `draft` LIKE '%"type":"link_clicked"%' OR `draft` LIKE '%"type":"campaign_event"%';
--> statement-breakpoint
UPDATE `workflow_versions` SET `graph` = replace(replace(replace(replace(replace(replace(replace(`graph`,
	'"type":"email_opened","config":{}', '"type":"automation_event","config":{"what":"opened"}'), '"type":"email_opened","config":{', '"type":"automation_event","config":{"what":"opened",'),
	'"type":"link_clicked","config":{}', '"type":"automation_event","config":{"what":"clicked"}'), '"type":"link_clicked","config":{', '"type":"automation_event","config":{"what":"clicked",'),
	'"type":"campaign_event","config":{}', '"type":"automation_event","config":{"lists":true}'), '"type":"campaign_event","config":{', '"type":"automation_event","config":{"lists":true,'), '"campaignId":', '"workflowId":')
WHERE `graph` LIKE '%"type":"email_opened"%' OR `graph` LIKE '%"type":"link_clicked"%' OR `graph` LIKE '%"type":"campaign_event"%';
--> statement-breakpoint
-- What an agent was allowed to do stays allowed under its new name. The other tools for campaigns can do more now, so those wait for the owner.
UPDATE `agents` SET `tools` = replace(`tools`, '"set_lead_interest"', '"label_answer"') WHERE `tools` LIKE '%"set_lead_interest"%';
--> statement-breakpoint
-- An agent for certain campaigns stays with exactly those.
UPDATE `agents` SET `scope` = json_set(json_remove(`scope`, '$.campaignIds'), '$.workflowIds', json(json_extract(`scope`, '$.campaignIds'))) WHERE json_type(`scope`, '$.campaignIds') IS NOT NULL;
--> statement-breakpoint
UPDATE `dashboards` SET `widgets` = replace(replace(replace(`widgets`, '.campaign_id"', '.workflow_id"'), '"campaign_people"', '"automation_people"'), '"campaign_results"', '"automation_results"') WHERE `widgets` LIKE '%campaign%';
--> statement-breakpoint
-- Sending hours can be more than one stretch now.
UPDATE `settings` SET `value` = json_remove(json_set(`value`, '$.defaults.windows', json_array(json_object(
	'days', json(coalesce(json_extract(`value`, '$.defaults.days'), '["mon","tue","wed","thu","fri"]')), 'start', coalesce(json_extract(`value`, '$.defaults.start'), '09:00'), 'end', coalesce(json_extract(`value`, '$.defaults.end'), '17:00')))),
	'$.defaults.days', '$.defaults.start', '$.defaults.end')
WHERE `key` = 'protection' AND coalesce(json_type(`value`, '$.defaults.days'), json_type(`value`, '$.defaults.start'), json_type(`value`, '$.defaults.end')) IS NOT NULL;
