# DocChat

Chat with your own documents: sign up, upload PDFs or text files, and ask questions. Every answer cites the document, version and page it came from.

_Setup, configuration and the rest of the design notes are still being written._

## Design notes

### Versioning: a new upload replaces the old version

Uploading a file with the same name as one of your documents creates version N+1 of that document. The match is exact and case-sensitive, and the previous version is removed at once.

**What happens on upload.** In one database transaction, the upload:

1. bumps the version and sets the status back to `processing`
2. deletes the old version's chunks
3. writes the new file

The file is stored as `storage/<userId>/<documentId>-v<N>.<ext>`, so it never overwrites the old file before the transaction commits. Once the transaction commits:

- Answers can no longer come from the old version.
- The document gives no answers until the new version is ready.
- If writing the new file fails, the transaction rolls back and the old version stays as it was.

**Stale ingest jobs.** Each ingest job carries the version it was started for, and only saves if the document is still at that version. If you upload v3 while v2 is still processing, v2's job saves nothing and can't mark v3 as failed.

**Caveat: the old file is deleted just after the commit.** A file on disk can't be part of a database transaction, so the old version's file is deleted immediately after the commit, not inside it. If the API crashed in that instant, the old file would stay on disk. It would never be used, because answers come only from chunks, and the old chunks were deleted in the transaction.

**Start-up sweep.** Each time the API starts, before it accepts requests, it deletes every stored file that isn't the current version of an existing document. That covers:

- files left behind by the crash case above
- files of deleted documents or accounts
- new files whose transaction never committed

Folders left empty are removed. The sweep only deletes files with names the app itself creates; anything else in the storage folder is left alone and logged.

This assumes a single API instance, as background ingest already does. With several instances, one instance's sweep could delete a file another instance had just written but not yet committed.

### Delete means gone

- **Deleting a document** (`DELETE /documents/:id`) hard-deletes:
  - the row and all its chunks, in one statement through `ON DELETE CASCADE`
  - every stored file of that document, whatever its version
- **Deleting an account** (`DELETE /auth/account`) needs the password again. It deletes:
  - the user row, which takes all documents and chunks with it through the cascade
  - the whole `storage/<userId>/` folder

  Every request also checks that the account still exists, so deleting an account ends all of its sessions at once. Login tokens stay valid for 7 days, so without this check an old session would keep working until it expired.
- **If a document is deleted while it is still being processed,** the ingest job saves nothing when it finishes.
- **Another user's document** gets the same 404 as a document that doesn't exist.
- **Files** are deleted just after the database commit, as with versioning. The start-up sweep removes any file a crash leaves behind.
- **In the browser,** answers that cite a deleted document are removed from the chat panel.

**Logs don't keep content.** Log lines contain only IDs, counts and similarity scores, never question text, document text or summaries. Otherwise deleted content would survive in the logs. Two details make this hold:

- **Errors** are logged as their type, error code and code location only. Their messages can carry data: an OpenAI error body can repeat the input, and a Postgres error can include row values.
- **Signup** uses `INSERT … ON CONFLICT DO NOTHING` instead of catching the unique-constraint error. Otherwise Postgres would write the duplicate email into its own server log.

## Risks and limitations

- **Text sent to the AI provider is outside our delete control.** These are sent to OpenAI:
  - document chunks, for embeddings and as answer context
  - the first chunks of each document, for the summary
  - every question

  Deleting a document or an account removes everything we store. It can't remove what the provider has already received, which falls under the provider's own data-retention policy. For OpenAI's API, that is a limited retention period for abuse monitoring, and no training on API data by default. Check the current policy, and the zero-data-retention options, before uploading sensitive documents.
