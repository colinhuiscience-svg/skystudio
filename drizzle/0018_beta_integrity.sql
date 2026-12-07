-- Preserve existing text while supporting the approved character limits with full UTF-8.
-- Explicit column encoding also supports installations with a Latin-1 table default.
ALTER TABLE `articleRevisions` MODIFY COLUMN `body` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL;--> statement-breakpoint
ALTER TABLE `articles` MODIFY COLUMN `body` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL;--> statement-breakpoint
ALTER TABLE `researchNotes` MODIFY COLUMN `content` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL;--> statement-breakpoint
-- Existing feedback keeps NULL: no historical rows/rewards are rewritten or removed.
ALTER TABLE `feedback` ADD `submissionHash` varchar(64);--> statement-breakpoint
ALTER TABLE `feedback` ADD CONSTRAINT `feedback_author_submission_idx` UNIQUE(`authorId`,`submissionHash`);
