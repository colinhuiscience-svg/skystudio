CREATE TABLE `articleReactions` (
  `id` int NOT NULL AUTO_INCREMENT,
  `articleId` int NOT NULL,
  `userId` int NOT NULL,
  `reactionKey` varchar(24) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `articleReactions_id` PRIMARY KEY (`id`),
  KEY `article_reactions_article_idx` (`articleId`, `createdAt`),
  KEY `article_reactions_user_idx` (`userId`, `createdAt`),
  UNIQUE KEY `article_reactions_user_article_key_idx` (`userId`, `articleId`, `reactionKey`),
  CONSTRAINT `articleReactions_articleId_articles_id_fk` FOREIGN KEY (`articleId`) REFERENCES `articles` (`id`) ON DELETE CASCADE,
  CONSTRAINT `articleReactions_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB;
