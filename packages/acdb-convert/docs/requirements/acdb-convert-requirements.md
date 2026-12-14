# ACDB Converter CLI: Requirements

**Date:** 2026-12-11  
**Status:** Approved; selector update implemented

## 1. Context

### 1.1 Problem statement

Developers need a standalone command-line package named `acdb-convert` that
converts an ACDB database file and a workspace file into the documented,
browsable JSON tree, and converts a conformant JSON tree back into ACDB and
workspace files.

### 1.2 What this builds on

- The adjacent normative JSON tree contract and production/debug modes in
  [json-output-format-requirements.md](json-output-format-requirements.md).
- The existing ACDB and AWSP parsers, entity builders, persistence workflows,
  and serializers in `@arc/core`, `@arc/persistence`, and `@arc/fs`.
- The backend's configured application database. Each conversion uses a
  temporary project through the existing database-backed workflow.

QWSP and AWSP share the `AWSP` binary envelope and ZIP contents. QWSP encrypts
the ZIP payload; AWSP stores it without encryption. The converter must bridge
these representations around the existing core AWSP parser and serializer.
Forward conversion must accept either workspace representation. QWSP handling
is an optional capability isolated from the base CLI.

### 1.3 Decisions already made

- The package is separate from `@arc/api` and is named `acdb-convert`.
- JSON-to-binary conversion accepts any tree conforming to the documented JSON
  contract, including manually edited trees.
- Database-backed conversion uses a temporary project. The project is deleted
  after success and after handled failures.
- Existing parsers, builders, persistence workflows, filesystem adapters, and
  serializers should be reused or enhanced to avoid duplicate format logic.
- Forward conversion accepts both `.awsp` and `.qwsp`; QWSP transforms are an
  optional, separately loadable capability.
- AWSP and QWSP contain the same JSON archive entries. Converting between
  those workspace formats preserves the entries and adapts the wrapper and
  encryption state only.
- JSON-to-binary conversion uses explicit `--json2qact` and `--json2arc`
  selectors. `--json2qact` always selects `.qwsp` and requires the optional
  QWSP provider; `--json2arc` always selects `.awsp` and does not require it.
- The old `--json` and `--arc-format` flags are removed. The reverse workspace
  format is never selected automatically from provider availability.
- The CLI provides both top-level and operation-specific help; help reflects
  the detected QWSP provider availability.
- The CLI uses ARC's Pino-based structured logger, reports conversion success
  and failure to the console, and creates a timestamped log file for every
  process invocation. CLI logging uses console and file transports only; it
  does not write to SQLite.

## 2. Definitions

| Term | Definition |
|---|---|
| JSON tree | The directory and file structure defined by the JSON output contract. |
| Forward conversion | ACDB plus `.qwsp` or `.awsp` workspace inputs converted to a JSON tree. |
| Reverse conversion | A JSON tree converted to an `.acdb` and either `.awsp` or encrypted `.qwsp` workspace file. |
| AWSP representation | The existing workspace envelope and ZIP payload with `workspaceFileInfo.isEncrypted` false. |
| CLI run log | A new timestamp-named log file created for one CLI process invocation. |
| Temporary project | Project and related records created in the configured application database for one CLI invocation and deleted when that invocation completes or fails in a handled way. |

## 3. Functional Requirements

### 3.1 Package and CLI

#### FR-CLI-01: Standalone package

The repository must contain a separate Node.js workspace package named
`acdb-convert` that exposes an executable CLI for both conversion directions.

#### FR-CLI-02: Conversion directions

The CLI must infer the conversion direction from exactly one input selector:
`--qwsp <file.qwsp>` or `--awsp <file.awsp>` for forward conversion,
`--json2qact <tree-dir>` for reverse conversion to QWSP, or
`--json2arc <tree-dir>` for reverse conversion to AWSP. Forward conversion
must obtain its ACDB input path from the selected workspace header unless
`--acdb <file.acdb>` is explicitly supplied. Reverse conversion must produce
an `.acdb` and the workspace format named by its selector.

#### FR-CLI-03: Documented JSON output

Forward conversion must produce the paths, fields, names, ordering, omissions,
and serialization described by the JSON output contract. Production output is
the default; debug output is opt-in and must follow the documented debug
contract.

#### FR-CLI-04: Conformant JSON input

Reverse conversion must accept production and debug JSON trees conforming to
the JSON output contract, including trees edited after creation. It must reject
invalid trees with an error that identifies the invalid file or field when
available.

#### FR-CLI-10: IDs omitted from production JSON

Reverse conversion must preserve IDs present in the input tree. If production
JSON omits IDs required to build valid entities or binary files, the converter
must generate replacements using the existing ID-generation services. Such a
conversion preserves the input's defined values and relationships but does not
promise the original binary IDs or byte-for-byte round trips.

#### FR-CLI-05: QWSP input conversion

When given a `.qwsp` workspace file, the CLI must detect the optional QWSP
provider and delegate decryption of its ZIP payload. It must mark
`workspaceFileInfo.isEncrypted` false in the AWSP representation and pass that
representation to the existing AWSP parsing workflow without changing the ZIP
archive's JSON entries. The transformation must preserve the other workspace
header fields. The CLI must read `acdbFilePath`
from the QWSP header and resolve relative paths against the QWSP file's
directory. An explicit `--acdb` path takes precedence. If no explicit path is
supplied and the header path is missing or unavailable, the CLI must prompt
for an ACDB path when interactive input is available; otherwise it must fail
with guidance to provide `--acdb`.

#### FR-CLI-06: QWSP output conversion

When producing a `.qwsp` workspace file, the CLI must use the optional QWSP
provider to encrypt the ZIP payload from the AWSP archive writer output, mark
`workspaceFileInfo.isEncrypted` true, set `acdbFilePath` to the paired ACDB
output's relative filename (`audio_cal.acdb`), and preserve the remaining
workspace header fields. AWSP and QWSP contain the same JSON files; changing
between those workspace formats must not parse or rewrite the archive entries.
The result must be compatible with the QWSP packer behavior described in
`context/qwspConverter.md`.

#### FR-CLI-18: Workspace archive JSON format

Reverse conversion must produce workspace ZIP contents using the existing
AWSP archive writer and the AWSP entry format. It must use the input tree's
`workspace/definitions.json`, `workspace/configuration.json`, and
`workspace/ui-metadata.json` bytes as the contents of the correspondingly
named archive entries. These entries must retain their existing AWSP schemas
and meanings; they must not be regenerated from database entities or replaced
with the JSON tree's directory layout. The core JSON-tree mapper converts
graph and calibration documents into the existing serializer model. The
converter sends the staged ACDB/workspace pair through the existing upload
and download workflows using a temporary project. This keeps final outputs on
the backend's database-backed file path. The AWSP writer receives the three
workspace documents as raw bytes. For QWSP output, decrypting the ZIP payload
must recover the same three workspace entry
byte sequences. The QWSP provider may transform the ZIP payload and the outer
encryption flag, but must not parse or rewrite the JSON archive entries.

### 3.2 Existing backend integration

#### FR-DB-01: Use configured database workflow

Each conversion must use the existing backend database configuration and
database-backed file workflows. The CLI must not implement parallel ACDB,
AWSP, or persistence logic where an existing core or infrastructure component
can be reused or enhanced.

#### FR-DB-02: Temporary data cleanup

Each conversion must create its working project as temporary data and remove
that project and its associated records after successful output generation or
after a handled conversion failure. Cleanup failure must be reported and must
cause a non-zero exit status.

#### FR-DB-03: Shared per-user database location

The CLI must use the same OS-specific per-user application database path as the
API. It must not create a second database alongside the distributable or
require a separate database-path setting.

### 3.3 Errors and outputs

#### FR-CLI-07: Invalid invocation and conversion failures

Missing or invalid inputs, unsupported/corrupt binary files, invalid JSON
trees, database configuration or persistence errors, and serialization errors
must produce a useful diagnostic and a non-zero process exit status. A
successful conversion must return a zero process exit status.

#### FR-CLI-08: Output destination

Each conversion must allow the caller to choose its output destination with
`--output-dir`. Without it, forward conversion must create
`<acdb-stem>_json` or `<acdb-stem>_json_debug` beside the ACDB input. Reverse
conversion must create a `<tree-stem>` output directory under the input tree's
parent (or under `--output-dir` when supplied), then write
`audio_cal.acdb` and `workspacefile.<workspace-format>` inside it, where
`<workspace-format>` is `qwsp` for `--json2qact` and `awsp` for `--json2arc`.
A trailing `_json` or `_json_debug` is removed from the input tree directory
name to derive `<tree-stem>`.
Forward conversion must fail if its output directory already exists. Reverse
conversion must fail if either target file exists unless `--force` is supplied;
`--force` replaces only those two files. The target folder may already exist;
unrelated files in it must remain untouched. If the input tree directory has no
`_json` or `_json_debug` suffix, its name is used as `<tree-stem>`, so the
outputs may be added to the input tree directory.

#### FR-CLI-09: Deterministic JSON files

Repeated forward conversions of the same logical inputs and selected mode must
produce byte-identical generated JSON files, using the line endings, encoding,
indentation, key order, and trailing newline defined in the JSON contract. The
three `workspace/` documents are copied byte-for-byte from the source archive
and are exempt from generated-file formatting rules.

#### FR-CLI-11: Input-option inference

Unless help is requested, the CLI must reject invocations that supply more
than one or none of `--qwsp`, `--awsp`, `--json2qact`, and `--json2arc`.
`--debug` is valid only with either forward workspace option; `--force` is
valid only with `--json2qact` or `--json2arc`. The removed `--json` and
`--arc-format` options must be rejected as unknown options.

#### FR-CLI-12: AWSP input conversion

The CLI must accept `.awsp` input through `--awsp` and pass it directly to the
existing AWSP parsing workflow without applying QWSP decryption. It must read
`acdbFilePath` from the AWSP header, resolve relative paths against the AWSP
file's directory, and let an explicit `--acdb` path take precedence. If no
usable ACDB path is available, it must prompt when standard input is
interactive; otherwise it must fail with guidance to provide `--acdb`.

#### FR-CLI-13: Optional QWSP capability

QWSP payload encryption and decryption must be isolated from the base
`acdb-convert` CLI behind a separately loadable module or library. Before a
conversion that requires QWSP transformation, the CLI must detect whether that
provider is available and delegate the transformation to it. If the provider
is unavailable, an explicit `.qwsp` input and `--json2qact` reverse conversion
must fail with a diagnostic; AWSP forward conversion and `--json2arc` reverse
conversion must remain usable.

#### FR-CLI-14: Explicit reverse workspace format selection

`--json2qact` must always create `.qwsp` output, and is available only when the
compatible QWSP provider described in FR-CLI-13 is available. If the provider
is missing, the CLI must fail with a useful diagnostic that recommends
`--json2arc` for AWSP output. `--json2arc` must always create `.awsp` output and
must remain available without the QWSP provider. AWSP output must use the
existing AWSP archive writer, pass through the three workspace JSON entry byte
sequences unchanged, and retain `workspaceFileInfo.isEncrypted` as false. QWSP
output must use the provider described in FR-CLI-13.

#### FR-CLI-15: CLI help

`acdb-convert --help` must display clear usage for every conversion operation
and describe each option's purpose and valid use. The command
`acdb-convert --help <command>` must display usage and applicable options for
the named help topic. The supported help topics are `qwsp`, `awsp`, and
`json`; the `json` topic must describe both reverse selectors. Help mode must
not require a conversion input and must exit without starting conversion or
database work. Help must describe the `--qwsp` option and its provider
requirement, and accurately report whether the optional QWSP provider is
available. It must explain that `--json2qact` always selects QWSP and requires
the provider, while `--json2arc` always selects AWSP without it. Help must not
document the removed `--json` or `--arc-format` options.

#### FR-CLI-16: Console result logging

The CLI must use the existing ARC Pino-based structured logging infrastructure.
Every conversion command must report a success record to console output after
all outputs have been published. Every conversion failure and invalid
invocation must report a failure record and useful diagnostic to console and
return a non-zero status. Log fields and level mapping must follow the backend
logger conventions. Each log record must include `msg`, `action`, `component`,
`tag`, `timestamp`, and `description`; error records must also include the
`Error` object. Console output must include info and higher levels, while the
per-run file retains trace and higher levels, matching ARC logger routing. The
CLI must not use the ARC SQLite logging transport.

#### FR-CLI-17: Per-invocation log file

Every CLI process invocation must create a new log file named
`acdb-convert-log-<mmddyy-HHmmss>.log`, using the local time when the process
starts. Each file belongs to one invocation and must not append to or reuse a
previous invocation's file.

### 3.4 Distributable folder integrity

#### FR-DIST-01: Link-free published bundle

For each supported target, `package:folder` must publish a bundle containing no
symbolic links, junctions, or other filesystem reparse points.

#### FR-DIST-02: Materialized production dependencies

The bundle must include the content reached through dependency links so it can
be copied or moved without relying on the workspace, pnpm store, or temporary
staging paths.

#### FR-DIST-03: Self-contained runtime folder

The bundle must retain the existing CLI launcher, Node.js runtime, production
dependencies, and target-specific native modules. It must run without a
repository checkout, pnpm installation, or separately installed Node.js.

#### FR-DIST-04: Fail closed before publication

If the packager cannot materialize a dependency link or finds a filesystem
reparse point in staging, it must report a useful error and must not publish a
partial bundle.

## 4. Invariants

**I1 — Single format implementation:** Binary parsing and serialization rules
must come from existing core/infrastructure code or targeted enhancements to
it. The QWSP adapter must decrypt/encrypt the workspace payload and leave AWSP
content parsing and serialization to the existing core workflow. The QWSP
transformation is provided only through the optional QWSP module or library.

**I2 — Temporary persistence:** Data written to the configured database for a
conversion must be scoped to its temporary project and cleaned up after the
invocation completes, including handled failures.

**I3 — Contract consistency:** JSON paths and content emitted by the CLI must
remain conformant with the referenced JSON output contract.

**I4:** Every published folder bundle is free of symbolic links and reparse
points, and contains no path dependency on temporary staging locations.

## 5. Non-functional Requirements

**NFR-CLI-01:** The package must follow the repository's Node.js, pnpm,
TypeScript ESM, and workspace conventions.

**NFR-CLI-02:** The command-line package must not add NestJS dependencies to
`@arc/core` or move file-format logic across the established package
boundaries.

**NFR-CLI-03:** JSON output must be deterministic across supported host
operating systems as required by the JSON output contract.

**NFR-CLI-04:** The CLI must be distributable as a self-contained folder bundle
for each supported target: Windows x64 and arm64, macOS x64 and arm64, and Linux
x64 and arm64 using glibc. Each bundle must include its Node.js runtime,
production dependency closure, launcher, and target-specific native modules.
Build and smoke check each target on its matching native runner. The bundle
must run without a repository checkout, pnpm installation, or separately
installed Node.js. The CLI must use the same OS-specific per-user database
location as the API; the database file remains outside the bundle and must be
available when a conversion runs.

**NFR-CLI-05:** No fixed packaging-time or artifact-size target is specified;
the packager may use additional staging space to produce a portable bundle.

## 6. Out of Scope

- REST endpoints for conversion.
- A QWSP parser or serializer that duplicates AWSP content parsing or
  serialization.
- Changes to the JSON tree's field meanings or layout beyond clarifying that
  contract-conformant trees are also accepted for reverse conversion.
- Keeping the temporary conversion project available after a command exits.
- Producing a single-file executable.
- Changing supported targets, dependency versions, or the repository-wide pnpm
  layout.

## 7. Open Questions

**OQ-1 (resolved):** Use the optional `@arc/qwsp-codec` workspace package and
load it dynamically. Full distributable artifacts include the package;
AWSP-only workspace installations may omit it. See the provider boundary and
distribution decisions in [acdb-convert-design.md](../design/acdb-convert-design.md).

**OQ-2 (resolved):** Use the existing Pino ConsoleTransport and FileTransport
without the SQLite logging transport, so help and invalid invocations do not
need a logging database.

**OQ-3 (resolved):** Store per-invocation log files in
`logs/acdb-convert` under the same per-user application-data directory as
`database.db`, derived from the API's `getDatabasePath('database.db')` helper.
Create a unique per-run subdirectory and keep the required timestamped
basename unchanged to avoid collisions between simultaneous invocations.
