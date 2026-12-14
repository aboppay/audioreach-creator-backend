# ACDB Converter JSON Output Format: Requirements

**Date:** 2026-10-07
**Status:** Approved — includes the AWSP-compatible workspace JSON document contract

## 1. Purpose and scope

### 1.1 Problem statement

The JSON tree is the product contract of the converter. Graph, calibration,
and other tree data must be generated from authoritative logical data. The
`workspace/` documents intentionally use the existing AWSP JSON entry format.

This document defines the output paths, JSON fields, types, relationships,
ordering, serialization, production/debug differences, and deliberate
omissions. It does not prescribe how an input source stores, names, links, or
parses graph and calibration data. The three workspace documents are the
exception: their contents must match the AWSP JSON files so they can be
preserved in and restored from a workspace archive.

The [JSON output format guide](../json-output-format.md) is the concise reader
reference. The [JSON tree guide](../json-tree-guide.md) provides navigation diagrams
and representative examples. This document is the normative requirements
baseline for an alternative producer.

### 1.2 Producer boundary

An alternative producer may read a database, API, binary format, generated
model, or any other source. It may emit JSON directly or build an internal
model first. The producer is conformant when its output satisfies this
document; it does not need to reproduce the current parser or internal IR.
Workspace documents must remain compatible with the existing AWSP JSON entry
schemas.

The producer must supply the logical information required by this contract:

- stable readable names and retained canonical IDs where required;
- module-instance-to-module-type ownership;
- subgraph membership and usecase membership;
- connection endpoints and connection order;
- resolved calibration, tag, driver, VCPM, property, and GUI values;
- module-definition and shared-parameter relationships; and
- the source encounter order used by every ordered output array.

### 1.3 Compatibility target

For the same logical graph and calibration input and selected output mode, two
conformant producers must emit equivalent structure and field presence. The
workspace documents use the AWSP JSON schemas and preserve the input archive's
content. When byte-for-byte compatibility is required, producers must also use
the same canonical names, array order, object-key insertion order, and
serializer settings.

## 2. Definitions

| Term | Definition |
|---|---|
| Output root | The directory containing `graphData/`, `SPFCalibration/`, `driverCalibration/`, `workspace/`, and `acdb_header.json`. |
| Production mode | The default output mode with selected traceability IDs and generated configuration omitted. |
| Debug mode | The opt-in output mode that retains the documented traceability IDs, payload encoding metadata, and generated configuration. |
| Readable name | The canonical, filesystem-safe name used for navigation, filenames, and cross-file joins. |
| Module type | A reusable module definition identified by `moduleId`. |
| Module instance | One occurrence of a module type in a subgraph, identified internally by its instance ID and emitted primarily by readable `name`. |
| Usecase | A scenario containing an ordered list of shared subgraph names and its graph key/value. |
| Subgraph | A reusable topology containing module instances, local wiring, properties, and optional inline VCPM configuration. |
| Subgraph pair | A directed pair of different subgraphs connected by one or more usecase-level data/control links within a usecase. |
| Inter-usecase link | A usecase-level link whose source or destination subgraph is not listed by the enclosing usecase. |
| Simplified payload | An ordered object tree containing scalar values, debug encoded-value objects, string arrays, nested objects, or arrays of nested objects. |
| Source encounter order | The stable order supplied by the alternative producer for logically ordered entities and records. It replaces any assumption about a particular source format. |

## 3. Output tree

### FR-TREE-01: Required output paths

Every conversion must produce the following paths, subject to the cardinality
and conditional rules in the table.

| Path | Cardinality | Required contents |
|---|---:|---|
| `graphData/usecases/<usecase>.json` | One per usecase | Usecase identity, subgraph names, and pair descriptors |
| `graphData/subgraphs/<subgraph>.json` | One per unique subgraph | Shared module topology and subgraph properties |
| `graphData/subgraphPairs/<src>-PAIRD-<dst>.json` | One per directed pair that has links | Same-usecase inter-subgraph link occurrences |
| `graphData/interUsecaseLinks.json` | Exactly one | Aggregate inter-usecase link occurrences; may contain empty arrays |
| `graphData/containers/<container>.json` | One per unique container | Container name and simplified properties |
| `graphData/subsystems/<subsystem>.json` | One per subsystem | Subsystem identity and children |
| `graphData/configuration/autogen_config.json` | Debug only | Global properties, persistent parameter IDs, and hardware-acceleration metadata |
| `SPFCalibration/<subgraph>/<module>.json` | One per calibration or CalView-owned module instance | CKV, tag, and optional CalView data |
| `driverCalibration/<module>.json` | One per driver module type with driver data | Driver KV instances and payloads |
| `workspace/definitions.json` | Exactly one | Existing AWSP definitions document |
| `workspace/configuration.json` | Exactly one | Existing AWSP configuration document |
| `workspace/ui-metadata.json` | Exactly one | Existing AWSP UI metadata document |
| `acdb_header.json` | Exactly one at output root | Header metadata only |

The `workspace/` subtree must contain exactly the three listed JSON files and
no other files or subdirectories.

The producer must not emit per-definition files, `_shared_params.json`, or
separate workspace key, property, GUI, ALSA, validation, or other configuration
files. These workspace contents are represented in the three AWSP-format JSON
documents above. It must also not emit standalone `global_properties.json`,
`HWAccelInfo.json`, `vcpmconfig.json`, or a second copy of any configuration
file.

### FR-TREE-02: Shared subgraphs

Each unique subgraph must be written exactly once under
`graphData/subgraphs/`. Usecases must refer to that shared body by readable
name, not by duplicating the body.

### FR-TREE-03: AWSP workspace JSON documents

The three `workspace/` JSON documents must use the same filenames, content
schemas, and meanings as the corresponding files in an AWSP workspace archive.
Forward conversion must copy each corresponding archive entry's bytes to the
matching tree path without converting, restructuring, or regenerating its JSON
content. Reverse conversion must use the bytes of each tree document as the
content of its corresponding AWSP archive entry; it must not rebuild these
documents from database entities or the graph-tree schema. Validation may
parse a document, but must not reserialize or otherwise change its bytes. No
split per-definition or per-configuration files are emitted.

### FR-TREE-04: Empty aggregate file

`graphData/interUsecaseLinks.json` must always be emitted, even when both
`dataLinks` and `ControlLinks` are empty arrays.

## 4. Output modes

### FR-MODE-01: Production is the default

The producer must select production mode when no explicit mode is supplied.
The mode may be selected through a CLI flag, API argument, or equivalent
configuration, but the resulting JSON contract must be identical.

### FR-MODE-02: Debug mode is explicit

Debug output must be opt-in. Repeated selection of debug mode must be
idempotent.

### FR-MODE-03: Mode-independent topology

Production and debug mode must use the same logical names, paths, filenames,
array order, connection routing, and structural relationships. Mode selection
may change only the fields and payload projection explicitly listed below.

### FR-MODE-04: Production identity reduction

Production must omit the following fields:

- subgraph `id`;
- subgraph module `moduleId`;
- hardware-acceleration `subgraphInfo[].id`;
- hardware-acceleration `modules[].iid`;
- hardware-acceleration `params[].id`;
- real module-instance calibration `moduleId`;
- real module-instance calibration `moduleInstanceId`;
- inline VCPM `moduleId`; and
- subsystem `id`.

Production must retain readable names, connection port values, driver-data
module IDs, module-definition IDs, container IDs, key/property IDs, and all
other fields not explicitly excluded.

### FR-MODE-05: Debug identity retention

Debug must retain the fields listed as debug-only in FR-MODE-04's inverse
contract:

- subgraph `id` and module `moduleId`;
- hardware-acceleration subgraph IDs, module instance IDs, and parameter IDs;
- real module-instance calibration `moduleId` and `moduleInstanceId`;
- inline VCPM `moduleId`; and
- subsystem `id`.

Debug must also emit `graphData/configuration/autogen_config.json`.

### FR-MODE-06: No mode-specific file paths

Production and debug must use identical paths and filenames. A producer may
choose a different default output directory for debug mode, but an explicitly
provided output directory must not be renamed.

## 5. Naming and identity

### FR-NAME-01: Sanitization

Readable names used in filenames must replace whitespace, commas, `/`, `\\`,
`:`, `*`, `?`, `"`, `<`, `>`, and `|` runs with `_`, collapse repeated
underscores, and trim leading/trailing underscores. The sanitized value must be
used consistently for the corresponding filename and JSON `name` field.

### FR-NAME-02: Module-instance names

For each subgraph and module type, the producer must assign generated names in
source encounter order:

- an alias, when present, is sanitized and emitted as the module name;
- without an alias, the generated name is `<ModuleTypeName>_<N>`;
- `N` starts at `1` for each module type in each subgraph;
- aliased instances consume a counter position; and
- connection topology and port values must not reorder same-type instances.

The same module-instance name must be used in subgraph module arrays,
calibration filenames, calibration `name`, connection endpoints, CalView
ownership, and hardware-acceleration names.

### FR-NAME-03: Subgraph names

The producer must use a sanitized non-empty subgraph name when available. If
the name is absent or sanitizes to empty, the subgraph's canonical ID must be
used. If a sanitized name collides within the subgraph namespace, the first
occurrence keeps the name and each later occurrence uses
`<subgraphId>_<name>`.

### FR-NAME-04: Usecase names

The producer must use a sanitized non-empty usecase alias when available.
Without an alias, it must use `Usecase_<N>`, where `N` is the one-based
encounter position of the usecase.

### FR-NAME-05: Container names

The container's canonical ID must be used directly as its readable name and
filename stem. A container referenced by multiple subgraphs must still produce
one file.

### FR-NAME-06: Name and ID retention

Canonical IDs must not be rewritten. They may be omitted only where the
production/debug rules explicitly require omission. Readable names are the
normal navigation keys; debug IDs provide optional traceability.

## 6. Graph data

### 6.1 Usecase files

### FR-USE-01: Usecase shape

Each `graphData/usecases/<name>.json` must contain these fields in this order:

```json
{
  "name": "<usecase name>",
  "subgraphs": ["<subgraph name>"],
  "GKV": "<graph key/value>",
  "subgraphPairs": [
    { "name": "<src>-PAIRD-<dst>", "src": "<src>", "dst": "<dst>" }
  ]
}
```

`subgraphs` must be a string array in source encounter order. Each string must
equal the corresponding shared subgraph filename stem.

### FR-USE-02: Usecase omissions

Usecase JSON must not contain `ref`, `createMethod`, `PL`, source-specific
subgraph metadata, or usecase-level `dataLinks`/`ControlLinks` arrays.

### FR-USE-03: Pair descriptors

`subgraphPairs` must be an array of unique directed descriptors in first-seen
order. Each descriptor must contain `name`, `src`, and `dst`, and `name` must
be `<source subgraph>-PAIRD-<destination subgraph>`. Reverse directions are
different pairs.

### 6.2 Subgraph files

### FR-SG-01: Subgraph shape

Each `graphData/subgraphs/<name>.json` must contain the following fields in this
order, with `id` present only in debug mode:

```json
{
  "name": "<subgraph name>",
  "id": "<debug-only subgraph id>",
  "modules": [],
  "dataLinks": [],
  "ControlLinks": [],
  "driverProperties": {},
  "spfProperties": {}
}
```

When VCPM configuration exists, `vcpmConfig` must be appended after
`spfProperties`.

### FR-SG-02: Module-instance shape

Each `modules[]` item must contain `name`. It may contain `containerId`,
`inPortCount`, and `outPortCount`. It contains `moduleId` only in debug mode.

```json
{
  "name": "Data_Logging_1",
  "moduleId": "0x0700101A",
  "containerId": "0xE0000002",
  "inPortCount": 2,
  "outPortCount": 1
}
```

`moduleInstanceId` must never be emitted in a subgraph module object.

### FR-SG-03: Subgraph properties

`driverProperties` and `spfProperties` must be ordered objects keyed by
property name. Each property value must be a `SimplifiedPayload` and must obey
the selected mode's payload projection.

### FR-SG-04: Subsystem-independent topology

Subgraph `dataLinks` and `ControlLinks` must preserve the supplied connection
order. Local endpoints use `{ module, port }`. An endpoint owned by another
subgraph must use `{ subgraph, module, port }`. Unknown endpoint instances use
`InvalidIId_<IId>` as the endpoint's module name while retaining applicable
scope and port fields.

### 6.3 Endpoint and link shapes

### FR-LINK-01: Endpoint shape

An endpoint must contain:

| Field | Type | Presence |
|---|---|---|
| `subgraph` | string | Optional; present for a foreign or aggregate endpoint |
| `module` | string | Required readable module name or `InvalidIId_<IId>` |
| `port` | string | Required raw port value |

### FR-LINK-02: Data-link shape

Data links must contain `src` and `dst` endpoints. Usecase-routed data links
may additionally contain `isECLink: boolean`.

### FR-LINK-03: Control-link shape

Control links must contain `src`, `dst`, and `properties`. `properties` is an
ordered object of simplified payloads and follows production/debug projection.

### 6.4 Subgraph-pair and aggregate files

### FR-PAIR-01: Same-usecase routing

A usecase-level link whose source and destination belong to two different
subgraphs both listed by the enclosing usecase must be routed to the directed
pair file for that usecase.

Pair files must be placed at
`graphData/subgraphPairs/<src>-PAIRD-<dst>.json` and contain:

```json
{
  "dataLinks": [
    {
      "usecase": "<usecase name>",
      "src": { "module": "<source module>", "port": "<source port>" },
      "dst": { "module": "<destination module>", "port": "<destination port>" },
      "isECLink": false
    }
  ],
  "ControlLinks": [
    {
      "usecase": "<usecase name>",
      "src": { "module": "<source module>", "port": "<source port>" },
      "dst": { "module": "<destination module>", "port": "<destination port>" },
      "properties": {}
    }
  ]
}
```

Pair endpoints must be local because the pair filename supplies both subgraph
names. Link occurrences from multiple usecases must be combined in one pair
file without deduplication. The `usecase` field preserves occurrence context.

### FR-PAIR-02: Inter-usecase routing

A usecase-level link whose source or destination subgraph is not listed by the
enclosing usecase must be routed to `graphData/interUsecaseLinks.json`.

Aggregate data links must have this shape:

```json
{
  "srcUsecase": "<source usecase>",
  "dstUsecase": "<destination usecase>",
  "src": { "subgraph": "<source subgraph>", "module": "<module>", "port": "<port>" },
  "dst": { "subgraph": "<destination subgraph>", "module": "<module>", "port": "<port>" },
  "isECLink": false
}
```

Aggregate control links have the same qualified endpoints and add
`properties`. Both arrays must preserve usecase order followed by source
encounter order.

### FR-PAIR-03: Local links

Connections owned by one subgraph remain in that subgraph's `dataLinks` or
`ControlLinks` representation. They must not be copied into a pair file or the
inter-usecase aggregate.

### FR-PAIR-04: Membership failures

If an aggregate link refers to a subgraph with no known usecase membership, the
producer must fail with a reference error rather than inventing a usecase name.

## 7. Calibration and runtime values

### 7.1 Module-instance calibration files

### FR-CAL-01: Calibration shape

An ordinary `SPFCalibration/<subgraph>/<module>.json` file must contain:

```json
{
  "name": "<module instance name>",
  "moduleId": "<debug-only module type id>",
  "moduleInstanceId": "<debug-only instance id>",
  "calibration": [
    { "ckv": "<CKV>", "params": {} }
  ],
  "tags": {},
  "calViewUIData": []
}
```

`moduleId` and `moduleInstanceId` are present only in debug mode. `calibration`
and `tags` are present for ordinary files even when their arrays/object are
empty. `calViewUIData` is optional.

### FR-CAL-02: Calibration ordering

`calibration[]` entries must preserve source encounter order. Each entry must
contain `ckv` and `params`.

### FR-CAL-03: Merged tags

Tags must be emitted as an object map keyed by readable tag name:

```json
"tags": {
  "device_hw_ep_rx": {
    "tkvs": [
      { "tkv": "Pause:Off", "params": {} }
    ]
  }
}
```

Each tag group must contain `tkvs`, even when it is empty. TKV records must
preserve source order and duplicates. `isVoiceTag`, nested module arrays,
`taggedModules`, and tag-group source IDs must not be emitted.

### FR-CAL-04: Tag fallback

When a tag has no readable definition name, its key must be
`tagid_<rawId>`. The fallback must be deterministic and collision-safe.

### 7.2 CalView UI data

### FR-CALVIEW-01: Module ownership

Each CalView record must be assigned by `instanceId` alone. A matching module
instance file must receive the records under `calViewUIData`.

### FR-CALVIEW-02: CalView shape and placement

`calViewUIData` must be an array of objects with `calIndices` and `value`:

```json
"calViewUIData": [
  { "calIndices": "[key_name: index_name]", "value": "<opaque value>" }
]
```

It must be the last field in a regular module-instance calibration file. Records
must preserve source order and duplicates. `calIndices` key/index IDs must be
resolved to readable names when available; unresolved components remain raw.
The same UI state may also remain in the preserved AWSP `ui-metadata.json`
document; that document is not rewritten to remove duplicate source content.

### FR-CALVIEW-03: UI-only files

When a module instance has CalView data but no calibration or tag data, the
producer must create its normal module-instance file containing `name`,
debug-only identity fields, and `calViewUIData`. Empty `calibration` and `tags`
fields must be omitted from that UI-only file.

### FR-CALVIEW-04: CalView failures

An unknown or ambiguous CalView `instanceId` must fail conversion with a
reference error.

### 7.3 Driver data

### FR-DRIVER-01: Driver file shape

Each driver data file must contain:

```json
{
  "module": "<driver module name>",
  "moduleId": "<driver module id>",
  "instances": [
    { "kv": "<KV>", "params": {} }
  ]
}
```

Driver `moduleId` is retained in both production and debug modes. Driver
instances preserve source encounter order.

## 8. Simplified payload requirements

### FR-PAYLOAD-01: Recursive payload value types

A `SimplifiedPayload` must be an ordered object whose values are one of:

| JSON type | Meaning |
|---|---|
| string | Scalar value |
| debug encoded-value object | `{ "value": string, "hex"?: string, "valueName"?: string }` |
| string array | Ordered array value |
| object | Nested struct payload |
| object array | Ordered array of struct payloads |

### FR-PAYLOAD-02: Debug encoded values

In debug mode, a scalar with encoded metadata must be emitted as an object
containing `value` and any present `hex` and/or `valueName` fields. No encoded
metadata may be silently discarded in debug mode.

### FR-PAYLOAD-03: Production encoded values

In production mode, an encoded value must collapse to its scalar `value`. The
`hex` and `valueName` fields must be omitted.

### FR-PAYLOAD-04: Recursive projection

Production projection must apply recursively inside nested structs and arrays
of structs. Plain scalars, string arrays, object structure, array order, and
duplicate array entries must remain unchanged.

### FR-PAYLOAD-05: Array values

String arrays must preserve element order and string representation. Empty
arrays must remain `[]`.

### FR-PAYLOAD-06: Payload omissions

`payloadId` and `dataType` must never appear in emitted simplified payloads.
All payload lookup and dereference work must be complete before serialization.

## 9. AWSP workspace definitions document

### FR-DEF-01: Existing AWSP definitions JSON

`workspace/definitions.json` must have the same JSON structure, block names,
entry schemas, and meanings as the existing AWSP archive's `definitions.json`.
Its top-level property arrays, in order, are `keys`, `tags`, `spfProperties`,
`driverProperties`, `spfModules`, `driverModules`, `vcpmModules`, `processors`,
and `containerTypes`. All nine arrays are present even when empty. Each entry
uses the corresponding AWSP definition serializer schema.

### FR-DEF-02: Single definitions document

Definition entries and catalogs remain together in `workspace/definitions.json`.
The producer must not split entries into per-module files, processor folders,
`keys.json`, `properties.json`, or `_shared_params.json`. Forward conversion
preserves the AWSP definitions document without restructuring it; reverse
conversion uses it as the AWSP archive's `definitions.json` entry.

## 10. Generated configuration

### FR-CONFIG-01: ACDB header

`acdb_header.json` must contain only `headerInfo`:

```json
{
  "headerInfo": {
    "oemInfo": "<string>",
    "acdbVersion": {
      "majorVersion": "<string>",
      "minorVersion": "<string>",
      "revision": "<string>",
      "cplInfo": "<string>"
    },
    "codecInfos": [
      { "id": "<string>", "majorVersion": "<string>", "minorVersion": "<string>" }
    ]
  }
}
```

`persistParamIds` must not appear in `acdb_header.json`.

### FR-CONFIG-02: Debug generated configuration

Debug `graphData/configuration/autogen_config.json` must contain:

```json
{
  "globalProperties": {},
  "persistParamIds": ["<id>"],
  "hwAccelInfo": {
    "subgraphInfo": []
  }
}
```

Production must not emit this file.

### FR-CONFIG-03: Hardware-acceleration shape

`hwAccelInfo.subgraphInfo[]` entries must contain `name`, `memType`, and
`modules[]`; debug additionally contains `id`. Each module contains `name`
and `params[]`; debug additionally contains `iid`. Each parameter contains
`name`; debug additionally contains `id`.

Unknown module instances must use `InvalidIId_<IId>` as their readable name.
Unknown subgraphs may retain their canonical raw ID as `name`. Unknown
parameters may retain their raw ID as `name`.

## 11. Subsystems, containers, and workspace configuration

### FR-MISC-01: Container files

Each container file must contain `name` and `properties`. The container's
subgraph ownership must not be emitted in the container body; ownership is
represented by module `containerId` values.

### FR-MISC-02: Subsystem files

Each subsystem file must contain `name` and `children`. It may contain
`filteredKeys`, and it contains `id` only in debug mode. Each child must be
`{ "name": string, "type": "SUBGRAPH" | "SUBSYSTEM" }`.

The following fields must never be serialized in a subsystem file:
`dataPorts`, `controlPorts`, `dataConnections`, `ctrlConnections`, and
`ssPort`. They are derivable from the emitted topology and children.

### FR-MISC-03: AWSP configuration and UI metadata documents

`workspace/configuration.json` and `workspace/ui-metadata.json` must use the
same JSON structures, entry schemas, and meanings as the corresponding files in
an AWSP archive. They contain the authoring-tool configuration, GUI state,
ALSA configuration, validation settings, and UI metadata according to those
AWSP schemas. No separate `gui_data.json`, `alsa_export.json`, or
`validation_config.json` files are emitted.

Forward conversion copies the contents of these AWSP JSON entries without
restructuring or translating them. Reverse conversion uses the two documents
as the corresponding AWSP archive entries without regenerating them from
database entities. Fields such as `payloadMap` and its IDs are valid when
required by the AWSP schema; graph/calibration payload rules do not remove or
rewrite them.

## 12. Ordering and serialization

### FR-DET-01: Object-key order

Tree-generated object keys must be written in the documented emitter order.
Identity fields must precede descriptive and payload fields. The workspace
documents are copied byte-for-byte and retain the AWSP entry content and
object-key order; generated-file formatting rules do not apply to them.
Producers requiring byte-level compatibility must not alphabetically sort
object keys.

### FR-DET-02: Array order

Arrays in graph and calibration documents must preserve source encounter order
and must never be alphabetically sorted. AWSP workspace document arrays retain
the ordering defined by their corresponding AWSP archive entries.

### FR-DET-03: Pair aggregation order

Pair descriptors must retain first-seen usecase order. Pair-file occurrences
must retain usecase order followed by source encounter order. Aggregate
inter-usecase arrays use the same ordering rule.

### FR-DET-04: Text serialization

Tree-generated JSON files must use two-space indentation, UTF-8 without a BOM,
LF line endings, insertion-order object keys, and exactly one trailing
newline. The three `workspace/` documents use the AWSP JSON entry content and
serialization as preserved from the workspace archive; they are exempt from
the tree-generated pretty-printing rule.

### FR-DET-05: Repeatability

Repeated production conversions of the same logical input must be byte
identical. Repeated debug conversions of the same logical input must also be
byte identical.

## 13. Validation and failure behavior

### FR-ERR-01: Required references

The producer must fail when a required payload, module definition, shared
parameter, container owner, usecase membership, or calibration/tag owner cannot
be resolved.

### FR-ERR-02: Orphan module data

Calibration or tag data referring to a module instance absent from its subgraph
must fail with an error identifying the subgraph and instance.

### FR-ERR-03: Ambiguous CalView ownership

CalView records whose instance ID identifies zero or multiple module instances
must fail with an error identifying the instance ID.

### FR-ERR-04: Invalid custom-module relationships

Custom metadata that identifies an unknown processor or module, or duplicates a
module relationship, must fail rather than create an unmatched output file.

### FR-ERR-05: Duplicate VCPM parameters

If one subgraph and CKV would contain the same VCPM parameter name more than
once, the producer must fail rather than silently overwrite a value.

### FR-ERR-06: Invalid endpoint placeholders

An unresolved endpoint in a connection or hardware-acceleration record must
not abort conversion solely because its instance ID is unknown. The producer
must emit `InvalidIId_<IId>` as the module name and preserve the port and any
available subgraph scope.

## 14. Invariants

**I1 — Workspace compatibility:** Graph and calibration paths and fields are
source-independent. The three `workspace/` documents intentionally use the
existing AWSP JSON entry format.

**I2 — Single subgraph ownership:** A unique subgraph has one shared JSON body;
all usecase references use its resolved name.

**I3 — Name consistency:** A resolved entity name is identical wherever that
entity is represented, including filenames, `name` fields, endpoint names,
calibration folders, pair descriptors, and cross-file joins.

**I4 — No unresolved graph lookups:** Graph and calibration documents contain
no `payloadId`, `dataType`, file `ref`, or shared-parameter lookup pointer.
The three AWSP-compatible workspace documents retain fields required by their
AWSP schemas.

**I5 — Complete link routing:** Every eligible usecase-level link appears
exactly once in its pair or aggregate destination, except same-subgraph links,
which remain local.

**I6 — Mode parity:** Production and debug contain the same logical entities,
relationships, values, paths, and ordering; only the documented identity and
payload projection differences are allowed.

**I7 — Determinism:** The same logical input and mode always produce the same
bytes.

**I8 — Deliberate omissions:** Omitted fields are absent by contract, not
because the alternative producer failed to obtain the source data.

## 15. Non-functional requirements

### NFR-01: Source-adapter neutrality

Graph and calibration output must be implementable without importing, parsing,
or naming a particular source format. The `workspace/` documents follow the
existing AWSP JSON entry schemas as specified in this contract.

### NFR-02: Human readability

The output must remain suitable for browsing and text diffing: readable names,
separate graph and calibration files, inlined payloads, stable ordering, and
no unnecessary pointer indirection. Workspace metadata stays in three
aggregate AWSP JSON documents for compatibility.

### NFR-03: Scale

The producer must support multi-megabyte logical inputs and thousands of
usecases/subgraphs without changing the output contract or requiring a single
monolithic JSON file.

### NFR-04: Cross-platform serialization

Output must be identical across supported host operating systems when the
logical input and mode are identical.

## 16. Explicit omissions and out of scope

This section lists exclusions from the emitted JSON tree contract. It does not
restrict consumers from accepting a conformant tree as input. This document
does not prescribe how a consumer maps graph and calibration data to ACDB
entities or guarantee byte-for-byte ACDB reconstruction. It does require the
workspace JSON documents to be used as AWSP archive entries during reverse
conversion.

The following are deliberately outside the emitted contract:

- the mechanics of converting graph and calibration documents back into ACDB;
- source-specific parse trees, checksums, allocation bookkeeping, and source
  element names;
- file `ref` fields and unresolved file references;
- `payloadId`, `dataType`, shared-parameter pointer IDs, and tag grouping IDs
  in graph and calibration documents;
- module-instance IDs in subgraph module objects;
- `createMethod`, `PL`, and per-usecase subgraph metadata;
- standalone custom-module, global-properties, hardware-acceleration, and
  VCPM configuration files;
- standalone `gui_data.json`, `alsa_export.json`, and `validation_config.json`
  files; their workspace contents remain in the AWSP-format documents; and
- subsystem ports, subsystem connections, and internal `ssPort` values.

The contract does not require a producer to expose an API, a CLI, a database
schema, or an internal intermediate representation. Those are implementation
choices as long as the resulting files satisfy these requirements.

## 17. Conformance checklist

An alternative producer is conformant only when all of the following are true:

- [ ] Production is the default and debug is explicitly selectable.
- [ ] Every required output path and conditional file rule is implemented.
- [ ] Usecases contain names and pair descriptors, without `ref`, `PL`, or
      `createMethod`.
- [ ] Subgraphs, pair files, aggregate links, containers, and subsystems use
      the exact field names and endpoint rules above.
- [ ] Module-instance names use source encounter order and are consistent across
      every output domain.
- [ ] Calibration, merged tags, driver data, and CalView ownership are correct.
- [ ] Production/debug identity and payload differences are exact.
- [ ] The workspace subtree contains only the three AWSP JSON documents, which
      pass through byte-for-byte and are not split into per-definition or
      per-configuration files.
- [ ] Header and generated configuration files use the required paths and
      fields.
- [ ] Arrays preserve encounter order and serializer output is deterministic.
- [ ] Fatal reference errors and `InvalidIId_<IId>` placeholders follow the
      stated rules.
- [ ] No deliberate omission is accidentally reintroduced.

## 18. Open questions

No output-contract questions are currently open. Graph and calibration source
discovery and ACDB persistence remain implementation choices; workspace
archive compatibility is specified above.
