CREATE TABLE `projects` (
	`id` text PRIMARY KEY NOT NULL,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`domain` text,
	`description` text,
	`status` text DEFAULT 'active' NOT NULL,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `projects_slug_unique` ON `projects` (`slug`);--> statement-breakpoint
CREATE INDEX `projects_status` ON `projects` (`status`);--> statement-breakpoint
CREATE TABLE `segments` (
	`id` text PRIMARY KEY NOT NULL,
	`project_id` text,
	`pipeline_id` text,
	`slug` text NOT NULL,
	`name` text NOT NULL,
	`status` text DEFAULT 'testing' NOT NULL,
	`ignored_reason` text,
	`icp_summary` text,
	`disqualifiers` text,
	`demand_score` integer,
	`aeo_score` integer,
	`notes` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`deleted_at` integer,
	FOREIGN KEY (`project_id`) REFERENCES `projects`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`pipeline_id`) REFERENCES `pipelines`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `segments_project` ON `segments` (`project_id`);--> statement-breakpoint
CREATE INDEX `segments_pipeline` ON `segments` (`pipeline_id`);--> statement-breakpoint
CREATE INDEX `segments_status` ON `segments` (`status`);--> statement-breakpoint
ALTER TABLE `companies` ADD `project_id` text REFERENCES projects(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `companies` ADD `segment_id` text REFERENCES segments(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `companies_project` ON `companies` (`project_id`);--> statement-breakpoint
CREATE INDEX `companies_segment` ON `companies` (`segment_id`);--> statement-breakpoint
ALTER TABLE `contacts` ADD `project_id` text REFERENCES projects(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `contacts` ADD `segment_id` text REFERENCES segments(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `contacts_project` ON `contacts` (`project_id`);--> statement-breakpoint
CREATE INDEX `contacts_segment` ON `contacts` (`segment_id`);--> statement-breakpoint
ALTER TABLE `opportunities` ADD `project_id` text REFERENCES projects(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `opportunities` ADD `segment_id` text REFERENCES segments(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `opps_project` ON `opportunities` (`project_id`);--> statement-breakpoint
CREATE INDEX `opps_segment` ON `opportunities` (`segment_id`);--> statement-breakpoint
ALTER TABLE `pipelines` ADD `project_id` text REFERENCES projects(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `pipelines_project` ON `pipelines` (`project_id`);