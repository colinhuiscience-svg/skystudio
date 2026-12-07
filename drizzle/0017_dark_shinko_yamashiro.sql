ALTER TABLE `articles` ADD `moderationHidden` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `articles` ADD `moderationReason` text;