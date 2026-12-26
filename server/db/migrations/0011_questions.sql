CREATE INDEX `appointments_end` ON `appointments` (`end_at`);--> statement-breakpoint
CREATE INDEX `contacts_created` ON `contacts` (`created_at`,`id`,`type`);--> statement-breakpoint
CREATE INDEX `contacts_type` ON `contacts` (`type`);--> statement-breakpoint
CREATE INDEX `contacts_more_emails` ON `contacts` (`id`) WHERE "contacts"."additional_emails" <> '[]';--> statement-breakpoint
CREATE INDEX `contacts_more_phones` ON `contacts` (`id`) WHERE "contacts"."additional_phones" <> '[]';--> statement-breakpoint
CREATE INDEX `conversations_snoozed` ON `conversations` (`snoozed_until`) WHERE "conversations"."snoozed_until" is not null;--> statement-breakpoint
CREATE INDEX `conversations_unread` ON `conversations` (`unread`) WHERE "conversations"."unread" > 0;--> statement-breakpoint
CREATE INDEX `messages_run` ON `messages` (`run_id`) WHERE "messages"."run_id" is not null;--> statement-breakpoint
CREATE INDEX `messages_texted` ON `messages` (`from_address`,`created_at`) WHERE "messages"."provider" = 'twilio' and "messages"."direction" = 'out';