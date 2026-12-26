CREATE TABLE `silenced` (
	`address` text PRIMARY KEY NOT NULL,
	`dnd` text NOT NULL,
	`at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `trash` (
	`id` text PRIMARY KEY NOT NULL,
	`contact_id` text,
	`company_id` text,
	`opportunity_id` text,
	`actor` text DEFAULT 'me' NOT NULL,
	`by_name` text,
	`member_id` text,
	`deleted_at` integer NOT NULL,
	FOREIGN KEY (`contact_id`) REFERENCES `contacts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`company_id`) REFERENCES `companies`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`opportunity_id`) REFERENCES `opportunities`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `trash_contact` ON `trash` (`contact_id`);--> statement-breakpoint
CREATE INDEX `trash_company` ON `trash` (`company_id`);--> statement-breakpoint
CREATE INDEX `trash_opportunity` ON `trash` (`opportunity_id`);