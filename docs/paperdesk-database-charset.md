# Paper Desk database character sets

## Fresh installation

Create the **empty application database with `utf8mb4` as its default character set before running any migrations**. Set a collation appropriate to the deployment; for example, on a compatible MySQL/TiDB installation an administrator could provision an empty database with `CREATE DATABASE sky_app CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;`. Use your actual database name and approved collation. This is a fresh-install example, not an instruction to change an existing database. Collation affects comparison and sorting, including case and accent sensitivity.

Run the normal migrations, then run the check below. Existing tables or columns can override a database default, so changing a default alone does not fix them. Also verify the application connection uses a suitable Unicode character set; column metadata alone cannot verify the client configuration.

## Check an installed database

With dependencies installed, securely set the application's `DATABASE_URL` in the environment and run:

```sh
node scripts/check-paperdesk-charset.mjs
```

The URL must be a `mysql://` URL with an explicit database. The checker uses the existing `mysql2` driver and accepts common connection/TLS options in the URL; unsupported options are rejected rather than echoed. Use the deployment's approved TLS settings. Do not place credentials in shell history, logs, or tickets. Run it using an account able to see the targeted column metadata.

The checker makes one read-only, parameterized `information_schema.COLUMNS` query, plus reads the server's identifier-case setting in that query. It does not read application rows, modify data or schema, or print the connection string. A zero exit means that the following nine visible columns exist and report `utf8mb4`; a nonzero exit identifies missing or non-`utf8mb4` columns, or reports a configuration/connection/query failure:

- `savedPapers.externalId`, `savedPapers.title`, `savedPapers.authors`, `savedPapers.abstract`, `savedPapers.url`, `savedPapers.pdfUrl`
- `paperAnnotations.quote`, `paperAnnotations.note`
- `researchNotes.content`

A reported missing field may indicate missing migrations, a different selected database, or insufficient metadata visibility. Investigate before taking action. This is a narrow column-character-set check, **not** a whole-app Unicode audit or a guarantee of lossless end-to-end storage: it does not check existing data quality, client encoding, collations, indexes, or byte-length limits.

## Existing non-utf8mb4 data

The checker does not convert data. Do not blindly run `ALTER` or change a default and assume existing data has been fixed. First make a verified backup and test restoring it, then have a qualified database operator separately review and rehearse any conversion against a restored copy. Inventory actual byte encodings, mixed or mislabeled data and already-corrupted text; conversion cannot automatically repair prior loss. Plan a tested rollback and maintenance window.

Review the proposed charset **and collation** for accent/case comparison and sorting changes, unique-key collisions (notably `savedPapers`' user/source/external ID index), index byte limits, foreign keys, application compatibility, storage expansion and potential truncation or locking. Emoji and other supplementary characters use multiple bytes; text byte limits remain relevant. After a separately approved change, validate representative restored data and indexes and rerun this check. No conversion is performed by these instructions.

## Offline fixture tests

These tests use synthetic metadata and fake pools; they make no database or network connections:

```sh
node --test scripts/check-paperdesk-charset.test.mjs
```
