ALTER TABLE `articles` ADD `clientDraftId` varchar(64);--> statement-breakpoint
ALTER TABLE `paperAnnotations` ADD `style` enum('highlight','underline') DEFAULT 'highlight' NOT NULL;--> statement-breakpoint
-- These profile columns were already present in the managed database before its snapshot was updated.
-- Preserve them there, while allowing a fresh database to apply the full migration history.
SET @sky_beta_column_sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `users` ADD `profileDecoration` varchar(32)', 'SELECT 1') FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'profileDecoration');--> statement-breakpoint
PREPARE sky_beta_column_statement FROM @sky_beta_column_sql;--> statement-breakpoint
EXECUTE sky_beta_column_statement;--> statement-breakpoint
DEALLOCATE PREPARE sky_beta_column_statement;--> statement-breakpoint
SET @sky_beta_column_sql = (SELECT IF(COUNT(*) = 0, 'ALTER TABLE `users` ADD `profileAccent` varchar(32)', 'SELECT 1') FROM information_schema.columns WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users' AND COLUMN_NAME = 'profileAccent');--> statement-breakpoint
PREPARE sky_beta_column_statement FROM @sky_beta_column_sql;--> statement-breakpoint
EXECUTE sky_beta_column_statement;--> statement-breakpoint
DEALLOCATE PREPARE sky_beta_column_statement;--> statement-breakpoint
ALTER TABLE `articles` ADD CONSTRAINT `articles_author_draft_identity_idx` UNIQUE(`authorId`,`clientDraftId`);--> statement-breakpoint
ALTER TABLE `users` ADD CONSTRAINT `users_email_unique_idx` UNIQUE(`email`);
