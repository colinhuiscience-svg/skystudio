CREATE TABLE `paperAnnotationOperations` (
  `userId` int NOT NULL,
  `operationId` varchar(36) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `paperId` int NOT NULL,
  `requestFingerprint` varchar(64) CHARACTER SET ascii COLLATE ascii_bin NOT NULL,
  `annotationId` int NOT NULL,
  `allocationNumber` int NOT NULL,
  `createdAt` timestamp NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT `paperAnnotationOperations_userId_operationId_pk` PRIMARY KEY (`userId`, `operationId`),
  KEY `paper_annotation_operations_paper_idx` (`paperId`),
  UNIQUE KEY `paper_annotation_operations_allocation_idx` (`userId`, `paperId`, `allocationNumber`),
  CONSTRAINT `paperAnnotationOperations_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users` (`id`),
  CONSTRAINT `paperAnnotationOperations_paperId_savedPapers_id_fk` FOREIGN KEY (`paperId`) REFERENCES `savedPapers` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB;
