# ACDB Converter CLI: Design

**Date:** 2026-12-11  
**Status:** Approved; selector update implemented
**Requirements:** [acdb-convert-requirements.md](../requirements/acdb-convert-requirements.md)

## 1. Summary

`acdb-convert` is a separate Node.js workspace package. It exposes a flag-selected
CLI for converting `.awsp` or `.qwsp` workspace files with ACDB files to the
documented JSON tree, and converting a conformant JSON tree back to an ACDB
and workspace file pair.

The CLI manually composes the existing core buses and database adapters. It
does not start the Nest application or an HTTP listener. It imports the API's
current database and TypeORM unit-of-work internals directly, as selected for
this phase. `@arc/core` adds JSON tree mapping and handles the AWSP binary
wrapper (header and ZIP payload). AWSP and QWSP contain the same zipped JSON
files; converting between those workspace formats preserves those files and
only adapts the wrapper and ZIP-payload encryption. QWSP encryption is provided
by the separate optional `@arc/qwsp-codec` package; ACDB/AWSP serialization
continues through existing serializers.

## 2. Decisions

### 2.1 Runtime composition

The CLI constructs its runtime directly from existing components:

- `CommandBus`, `QueryBus`, and their handler registries from `@arc/core`.
- `DataSourceProvider`, `getDatabasePath`, and
  `createTypeOrmUnitOfWorkFactory` from the current `@arc/api` infrastructure
  wrapper. The CLI constructs these classes directly and calls their lifecycle
  methods; it does not bootstrap `AppModule` or create a Nest application.
- Query services and ID-generation adapters from `@arc/persistence`.
- `NodeFileSystemAdapter`, `NodeProfilerAdapter`, and the worker-pool factory
  from `@arc/fs`.
- The optional `@arc/qwsp-codec` package, loaded dynamically when available.
- `LoggerFactory`, `PinoLogService`, `ConsoleTransport`, and `FileTransport`
  from `@arc/logger`, configured for CLI console and file output only.

The main database uses the same `getDatabasePath('database.db')` location and
migrations as the API. Its directory is
`<user-home>/AppData/Local/audioreach-creator` on Windows,
`~/Library/Application Support/audioreach-creator` on macOS, and
`~/.local/share/audioreach-creator` on Linux. The database remains outside the
distributable. The CLI does not initialize or write to the API's SQLite
logging database.

This deliberately uses API internals for the current release. A later rewrite
can replace the runtime with calls to the released ARC backend APIs.

### 2.2 JSON tree import and export

The JSON contract remains the authoritative definition of paths, fields,
ordering, names, and production/debug omissions. No database or file-format
logic is duplicated in the CLI.

`@arc/core` owns the pure JSON-tree mapping services. The CLI owns directory
enumeration, UTF-8 JSON parsing, archive extraction, and file writing; it passes
parsed documents and raw workspace entry bytes to core without passing paths or
other Node.js objects.

- `JsonTreeWriter` projects the existing `DownloadEntities` model into graph
  and calibration tree documents. Persistence supplies stored row `systemId`
  values as encounter-order metadata for contract-defined arrays. The writer
  uses that metadata without changing the sort order needed by binary
  serializers.
- `JsonTreeEntityBuilder` validates cross-document references and maps the
  tree into the existing `DownloadEntities` serializer model before database
  work begins. Workspace JSON bytes are retained separately and are not
  regenerated for archive output.
- See the [JSON tree mapper low-level design](./json-tree-mapper-design.md) for
  the per-file mapping from output JSON paths to `DownloadEntities`
  collections, writer phases, and debugging checkpoints.
- The AWSP archive reader and writer handle workspace entry extraction and
  packaging. They accept or return the original three entry byte sequences;
  the CLI does not transform their JSON contents.

Forward conversion manually wires `UploadFileCommand`, the existing bulk-read
query service, and `JsonTreeWriter`. It reads the persisted entities with
`readAllEntitiesForFile()` and retains their encounter-order metadata for the
JSON projection. The JSON mapping does not need a new CQRS operation.

Reverse conversion first maps and serializes the tree into an intermediate
ACDB/AWSP pair. It then sends that pair through `UploadFileCommand` into a
temporary project and uses `DownloadFileQuery` to produce the published pair.
This preserves the existing database-backed workflow for both directions and
keeps reverse output on the same parser and serializer path as backend file
downloads. The raw workspace entry bytes are supplied to the final AWSP writer
so their contents remain unchanged. Project cleanup is shared by both
directions and a cleanup failure makes the command fail.

The JSON mapper reuses existing parameter codecs, ID formatting, serializers,
and bulk-read models. A generic `JSONUtilities` catch-all is not needed because
workspace JSON documents pass through unchanged. Reverse conversion preserves
the IDs and relationships present in the tree; it does not promise byte-for-byte
binary output.

### 2.3 QWSP provider and AWSP conversion

AWSP and QWSP contain the same JSON files in a ZIP archive. AWSP stores the ZIP
payload without encryption; QWSP encrypts that payload. Converting between
these workspace formats does not parse or rewrite the JSON files. A shared
`AwspFileEnvelopeCodec` in core handles the binary wrapper (header and ZIP
payload boundary) for the AWSP parser, AWSP serializer, and QWSP adapter. The
optional provider decrypts or encrypts the ZIP bytes and changes only
`workspaceFileInfo.isEncrypted`; it preserves the JSON archive and other
workspace header fields.

For forward conversion, the existing AWSP archive reader extracts the
`definitions.json`, `configuration.json`, and `ui-metadata.json` entry bytes
directly into the three matching `workspace/` tree paths. The AWSP parser still
processes the workspace for database import and graph/calibration export, but
these three output documents are copied from the archive rather than
regenerated from entities. For reverse conversion, the existing AWSP archive
writer accepts the three tree files as raw entry bytes and places them at the
corresponding archive paths. It must not regenerate these entries from the
database or serialize the JSON tree's directory structure into the archive.
The other graph and calibration documents continue through the dedicated
JSON-tree mapping services described above.

Core defines a Node-free `QwspCodecPort` over `Uint8Array` workspace envelopes.
The separate `@arc/qwsp-codec` workspace package implements that port with
Node's crypto API. `acdb-convert` declares the provider as optional and loads it
dynamically; absence is a supported state. The package uses the shared core
envelope codec and the C# implementation in
`context/qwspConverter/Utilities.cs` and
`context/qwspConverter/AwspWorkspaceFilePacker.cs` as its format references:

```typescript
export interface QwspCodecPort {
  decryptToAwsp(qwspEnvelope: Uint8Array): Uint8Array;
  encryptToQwsp(awspEnvelope: Uint8Array): Uint8Array;
}
```

The package exports a factory that returns this port. A missing package is
treated as unavailable; a present package with a missing factory or an
incompatible API version is a load error.

- Encode the existing QWSP password as UTF-16LE.
- Use those bytes as both the AES key and IV.
- Use AES-128-CBC with PKCS7 padding, matching the `RijndaelManaged` defaults
  for a 128-bit block and 128-bit key.
- Use the `Qact235!` password constant from the supplied
  `AwspWorkspaceFilePacker.cs` implementation.
- Encrypt or decrypt the ZIP payload only; do not add a GZip transformation.

The plugin exposes two operations: convert a QWSP envelope to an AWSP envelope,
and convert an AWSP envelope to QWSP. It changes only the encrypted payload and
`workspaceFileInfo.isEncrypted`; other header fields are preserved. For
forward conversion, the CLI invokes the first operation and writes its result
to a temporary `.awsp` file for the existing `UploadFileCommand`, which
currently validates the `.awsp` extension. An `.awsp` input skips the plugin
and goes directly to that command. For reverse conversion, the existing
serializers produce ACDB bytes and the AWSP archive writer produces an AWSP
envelope using the three supplied workspace document byte sequences. The CLI
calls the plugin only when QWSP was selected.

When the optional package is absent, `--qwsp` and `--json2qact` fail with a
diagnostic, while `--awsp` and `--json2arc` remain available. A present but
incompatible or faulty provider is an error; the CLI must not treat
provider-load failures as ordinary absence and silently change the requested
conversion.

The selected workspace header's `acdbFilePath` is used to locate the paired
ACDB. Relative paths are resolved against that workspace file's directory. A
generated QWSP stores `audio_cal.acdb` as the paired ACDB's relative filename
so the two files can move together.

### 2.4 CLI contract

The CLI infers direction from exactly one input selector:

```text
acdb-convert --qwsp <file.qwsp> [--acdb <file.acdb>] [--output-dir <dir>] [--debug]
acdb-convert --awsp <file.awsp> [--acdb <file.acdb>] [--output-dir <dir>] [--debug]
acdb-convert --json2qact <tree-dir> [--output-dir <dir>] [--force]
acdb-convert --json2arc <tree-dir> [--output-dir <dir>] [--force]
acdb-convert --help
acdb-convert --help <qwsp|awsp|json>
```

The argument parser maps `--json2qact` and `--json2arc` to one internal JSON
conversion operation with an explicit `workspaceFormat: 'qwsp' | 'awsp'`
value. The selector, not provider availability, determines that value. This
keeps the reverse-conversion pipeline shared while preventing an implicit
format fallback.

`--acdb` takes precedence over `acdbFilePath` in either workspace header. If
neither path is usable, the CLI prompts for an ACDB path when standard input is
interactive; otherwise it reports an error that recommends `--acdb`. Paths
typed at the prompt are resolved relative to the current working directory.

Unless help is requested, supplying more than one selector or none is an
invocation error. `--debug` is valid only with `--qwsp` or `--awsp`; `--force`
is valid only with `--json2qact` or `--json2arc`. The removed `--json` and
`--arc-format` options are rejected as unknown options.

`--json2qact` always writes `.qwsp` and requires the compatible optional
provider. If it is unavailable, the CLI fails before reading the JSON tree or
initializing the database, and recommends `--json2arc`. `--json2arc` always
writes `.awsp` and does not load or require the provider. Explicit QWSP input
through `--qwsp` also requires the provider. `--help` documents all modes and
options; `--help qwsp`, `--help awsp`, and `--help json` document one topic
each. The `json` help topic describes both reverse selectors. Help reports
provider availability and exits before starting database or conversion work.

Default output locations are:

| Direction | Default |
|---|---|
| AWSP/QWSP to JSON | Beside the selected ACDB: `<acdb-stem>_json/` or `<acdb-stem>_json_debug/` |
| JSON to binaries | Under `<output-root>/<tree-stem>/`: `audio_cal.acdb` and `workspacefile.qwsp` for `--json2qact` or `workspacefile.awsp` for `--json2arc`; a trailing `_json` or `_json_debug` is removed from the input tree directory name |

For reverse conversion, `<output-root>` is the input tree's parent directory
unless `--output-dir` is supplied; `--output-dir` is the base under which the
`<tree-stem>` output folder is created. Forward `--output-dir` continues to
name the JSON output directory itself. Forward conversion fails if that output
directory already exists. Reverse conversion fails if either target file
exists unless `--force` is supplied; `--force` replaces only those two files.
The target folder itself may already exist; unrelated files in it are left
untouched. If no `_json` or `_json_debug` suffix is present, the input tree's
directory name is used as `<tree-stem>`, so the output files may be added to the
input tree directory.

### 2.5 CLI logging

The CLI uses the existing `@arc/logger` Pino factory and transports, without
bootstrapping Nest or creating the SQLite logging data source. Its Pino logger
runs at `trace`; `ConsoleTransport` routes `info` and higher to the console,
and `FileTransport` routes `trace` and higher to the run log. This keeps
conversion logs aligned with ARC's existing level mapping and structured
records while making help and invalid invocations independent of any database.

The recommended log root is a `logs/acdb-convert` directory under the same
per-user application-data directory as `database.db`. The CLI derives that
directory from the API's `getDatabasePath('database.db')` helper, so logs stay
writable in workspace installs and standalone distributions and remain
outside the distributable and conversion output directories. The user
approved this per-user log location; OQ-3 is resolved.

At process start, before parsing options or displaying help, the CLI captures
local time and formats the required basename as
`acdb-convert-log-<mmddyy-HHmmss>.log`. It creates a unique per-run subdirectory
under the log root (using a collision-resistant directory name) and configures
`FileTransport` with that directory and the required basename. Separate run
directories let simultaneous invocations in the same second keep the exact
required filename without appending to or reusing another invocation's file.
The CLI writes a startup record immediately, ensuring that the new file is
created even for help and invalid invocations.

The CLI sends structured records through `PinoLogService`; records include
`msg`, `action`, `component`, `tag`, `timestamp`, and `description`, and identify
their `source` as `CLI`. Failures include an `Error` object so the existing
Pino serializer records its message and stack. A conversion success record is
written only after all outputs have been published. Invalid invocations and
conversion failures produce an error record and useful console diagnostic.
Before exit, the CLI flushes the Pino logger so buffered file records are
written. If it cannot create the log directory or file, it writes the startup
failure directly to stderr and exits non-zero before conversion work begins.

## 3. Conversion flows

```mermaid
flowchart LR
    subgraph Forward
      QWSP["QWSP input"] --> Provider["Optional QWSP provider"]
      Provider --> AwspInput["Temporary AWSP input"]
      AWSP["AWSP input"] --> AwspInput
      AwspInput --> Upload["UploadFileCommand"]
      ACDB["ACDB input"] --> Upload
      Upload --> DB1["Temporary project"]
      DB1 --> Read["BulkReadQueryService"]
      Read --> Writer["JsonTreeWriter in core"]
      Writer --> Tree["JSON tree"]
      AwspInput --> Entries["Workspace entry bytes"]
      Entries --> Tree
    end
    subgraph Reverse
      Tree2["JSON tree"] --> Builder["JsonTreeEntityBuilder in core"]
      Builder --> Serializers["Core serializers"]
      Serializers --> Staged["Staged ACDB/AWSP pair"]
      Staged --> Upload2["UploadFileCommand"]
      Upload2 --> DB2["Temporary project"]
      DB2 --> Download["DownloadFileQuery"]
      Download --> ACDBOut["Final ACDB/AWSP pair"]
      Tree2 --> Entries["Workspace entry bytes"]
      Entries --> Serializers
      ACDBOut --> Format{"QWSP selected?"}
      Format -->|yes| Encode["Encrypt with optional provider"]
      Format -->|no| AWSP2["AWSP output"]
      Encode --> QWSP2["QWSP output"]
    end
```

### 3.1 AWSP/QWSP to JSON

1. Initialize the per-invocation logger and write a startup record before
   inspecting arguments. Handle `--help` by loading only the optional provider
   needed to report availability; do not initialize the application database
   or worker pool. Otherwise, validate that exactly one of `--qwsp`, `--awsp`,
   `--json2qact`, and `--json2arc` was supplied. Log invalid invocations and
   return non-zero.
2. For `--qwsp`, require the detected provider and decrypt the ZIP payload,
   updating the wrapper's encryption flag, to create a temporary `.awsp` file.
   The archive's JSON files remain unchanged. For `--awsp`, pass the input path
   directly.
3. Select the ACDB path from `--acdb` or `acdbFilePath` in the selected
   workspace header. Resolve relative header paths against the workspace
   directory. Prompt only when needed and only when interactive input is
   available.
4. Execute `UploadFileCommand` with the ACDB and AWSP paths.
5. If ingestion reports data-loss issues or a non-ready status, fail the
   conversion and delete the temporary project.
6. Read the project's `DownloadEntities` through the existing bulk-read query
   service, map them with the core `JsonTreeWriter`, and copy the three raw
   workspace entry byte sequences into the output tree. Publish the tree from a
   staging directory after all documents are ready.
7. In `finally`, delete the project, temporary AWSP directory/file, and staging
   data, then close runtime resources. Log the result and flush the logger
   before exiting.

### 3.2 JSON to ACDB and workspace file

1. Initialize the per-invocation logger and write a startup record. Validate
   the invocation and reverse selector before opening the input tree or
   initializing the application database. Log invalid invocations and return
   non-zero.
2. Map `--json2qact` to QWSP and require the optional provider before reading
   the input tree. If unavailable, fail with guidance to use `--json2arc` for
   AWSP output. Map `--json2arc` to AWSP without loading the provider.
3. Enumerate the input tree. The CLI reads each JSON file; the core
   `JsonTreeEntityBuilder` validates required fields and cross-file references
   before a project or database connection is created.
4. Map the tree into the existing `DownloadEntities` model and serialize a
   staged ACDB/AWSP pair. The AWSP writer receives the original bytes for the
   three `workspace/` documents and stores `audio_cal.acdb` in its header.
5. Create a temporary project by passing that pair to `UploadFileCommand`.
   Stop if ARC reports a non-ready upload status.
6. Execute `DownloadFileQuery` for the temporary project, supplying the raw
   workspace documents again. This produces the final pair through the normal
   database-backed parser and serializer path.
7. If `--json2qact` selected QWSP, encrypt the final AWSP ZIP payload and set
   the wrapper's encryption flag with the optional provider. If
   `--json2arc` selected AWSP, keep the AWSP bytes. Publish `audio_cal.acdb`
   and the selector's fixed workspace filename together; `--force` replaces
   only these two files.
8. In `finally`, delete the temporary project and intermediate files, close
   runtime resources, and flush the logger. Any cleanup failure makes the
   command fail.

## 4. Errors, cleanup, and output integrity

- Invalid command options fail before file or database work begins.
- Malformed AWSP wrappers, unsupported header versions, invalid ciphertext,
  missing ACDB inputs, malformed JSON, missing required documents, and
  unresolved tree references produce contextual diagnostics and a non-zero
  exit status.
- A missing QWSP provider is reported as an error for `--qwsp` and
  `--json2qact`. `--json2arc` remains available without the provider.
- Invalid JSON trees are rejected before a temporary project is created.
- Forward upload results containing data-loss issues are treated as failures;
  they are not silently emitted as JSON.
- The CLI always attempts temporary-project deletion through the existing
  project repository after a project is created.
  Cleanup errors are reported and force a non-zero exit status, alongside any
  conversion error.
- Output is written to a staging path in the destination's parent. A failed
  conversion removes staging data. Reverse conversion stages both binary files
  before publishing them under `<tree-stem>`; if replacement fails, the CLI
  attempts to restore prior files when `--force` was used.
- The application data source and worker pool are closed in the runtime
  shutdown path. CLI logging uses only console and file transports; it does
  not create a logging data source. The logger is flushed before exit.

## 5. Distribution

The current release format is a self-contained folder bundle, with one bundle
for each supported target:

- Windows x64 and arm64.
- macOS x64 and arm64.
- Linux x64 and arm64 using glibc.

Each bundle contains the CLI launcher, a Node.js runtime, production dependency
closure, and target-specific native modules such as `sqlite3`. It runs without
a repository checkout, pnpm installation, or separately installed Node.js.
The per-user application database and CLI log files remain outside the bundle.
Full release bundles include `@arc/qwsp-codec`, making `--json2qact` available;
`--json2arc` writes AWSP regardless of codec availability.

Build each target on a matching native runner so its native dependencies match
the OS and architecture. The package-folder script validates the platform and
architecture reported by the supplied runtime against the runner. The runtime
path in `ACDB_CONVERT_NODE_RUNTIME` may be a version-manager shim, so the
metadata probe also reads `process.execPath`; copy that resolved Node executable
into the bundle.

Run `pnpm deploy --prod --legacy` with pnpm's hoisted node linker, scoped to the
packaging subprocess. This creates a conventional dependency directory without
changing the workspace's normal pnpm layout or relying on the isolated install's
dependency junctions. Keep the deployment, runtime, and launcher inside a
temporary staging directory until the bundle passes validation.

Before publishing, recursively inspect the complete staging tree with `lstat`
without following links. Node reports Windows junctions as symbolic links, so
the scan covers Windows reparse points as well as POSIX symbolic links. If a
link remains, report its relative path, fail packaging, and remove staging; do
not copy link targets or repair the tree. Rename staging to the requested
output only after the complete tree passes. The requested output directory must
not already exist, so the script never rewrites an existing bundle in place.

Release verification builds and launches each target on its matching native
runner, including Windows arm64. It then copies the completed bundle to a
different path and launches it there. This checks that the published folder
does not depend on the workspace, pnpm store, or temporary staging paths.
Single-file packaging remains out of scope until native dependencies can be
embedded and verified for a target.

## 6. Documentation and verification boundaries

The adjacent
[`json-output-format-requirements.md`](../requirements/json-output-format-requirements.md)
defines the JSON tree without changing its paths or fields. Its
reverse-conversion exclusion clarifies
that consumers may accept a conformant tree and that reverse mechanics belong
to the CLI contract. A CLI guide will document all three help topics, input
options, provider detection, explicit format selection, path lookup and
prompting, ID regeneration, cleanup, log location and naming, console/file log
levels, and distribution.

Verification belongs to the package that implements each boundary: core tests
cover mapping and AWSP envelope handling; persistence tests cover ordered
reads and upload/download conversion; codec checks cover QWSP/AWSP payload
transforms and unchanged archive entries; CLI checks cover option handling,
provider gating, selected output formats and names, logging, and cleanup. Each
distribution target also needs a launch and capability smoke check on its
matching runner. Tests
and platform packaging smoke checks remain outstanding.

The design separates four independently reviewable boundaries: JSON mapping,
the AWSP binary wrapper (header and ZIP payload), the optional QWSP provider
package, and database/CLI orchestration. The JSON contract remains the
conformance source. QWSP behavior is grounded in the supplied C# implementation;
package artifacts must be checked against the release matrix.

## 7. Alternatives considered

### Runtime composition

- **Full API application context:** Reuses all DI providers but loads REST
  modules and controllers into the command process.
- **Manual wiring (selected):** Constructs the buses and adapters directly,
  while reusing API database and unit-of-work internals. It keeps the CLI
  independent of the running server and fits the planned later rewrite to ARC
  APIs.
- **CLI-local persistence implementation:** Avoids API imports but duplicates
  database setup and transaction wiring.

### Reverse JSON import

- **Database-native importer (selected):** Maps the source-independent JSON
  tree to domain entities, persists them, and reuses the existing download
  serializers.
- **Rebuild legacy binary inputs:** Maps JSON back to ACDB/AWSP chunks and then
  runs the upload path. This adds a second conversion through legacy models and
  binary files.

### QWSP capability

- **Separate optional workspace package (selected):** The CLI dynamically loads
  `@arc/qwsp-codec` when available. It isolates QWSP crypto and lets AWSP-only
  installations run without the provider.
- **Module inside `acdb-convert`:** Simpler packaging, but the capability is
  not independently installable or reusable.
- **External plugin path:** Independently installable, but adds plugin path
  configuration and makes self-contained distribution harder.

### Reverse workspace format selection

- **Explicit internal format in the shared JSON operation (selected):** The
  parser maps `--json2qact` or `--json2arc` to a required `workspaceFormat`
  value. The shared reverse pipeline then uses that value, so provider presence
  cannot change the requested output.
- **Separate internal operation per selector:** Mirrors the CLI names in the
  internal operation union, but carries selector-specific branches through the
  shared reverse-conversion path.
- **Provider-dependent default with an override:** Preserves the old behavior,
  but leaves output format dependent on installation state and is incompatible
  with the explicit-selector requirement.

### Distribution

- **Self-contained folder per target (selected):** Includes the Node runtime,
  production dependencies, launcher, and target-specific native modules. It
  meets portability requirements without embedding native dependencies into a
  single executable.
- **Single executable per target (future alternative):** Could simplify the
  user experience, but is outside this release's scope and requires native
  dependencies to be embedded and verified.
- **Workspace package only:** Requires a repository install or separately
  installed Node dependencies and does not satisfy the distribution
  requirement.

#### Dependency link handling

- **Hoisted pnpm deployment plus a no-link guard (selected):** Keeps dependency
  placement with pnpm, avoids dereferencing cyclic links, and fails closed if
  links remain in staging.
- **Copy every link target into a second staging tree:** Preserves an isolated
  layout, but risks recursive duplication of dependency cycles and a larger
  bundle.
- **Repair links after staging is renamed:** Leaves links that may break when
  the bundle is copied or moved, so it does not meet the portability
  requirement.
