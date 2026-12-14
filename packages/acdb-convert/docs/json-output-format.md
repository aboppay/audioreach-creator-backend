# JSON Output Format Guide

A field-by-field guide to the JSON tree this converter produces — for someone
**browsing or diffing the output**, not writing the converter. It describes
only the emitted paths, fields, types, relationships, and serialization rules.

The normative JSON output contract is in
[json-output-format-requirements.md](requirements/json-output-format-requirements.md).

---

## 1. The top-level output layout

Every conversion uses one output directory with up to four root data folders
and the ACDB header file at the root. Empty optional categories are not created:

```mermaid
flowchart TD
    ROOT["&lt;output_dir&gt;/"]
    ROOT --> GD["graphData/<br/><i>scenarios, subgraphs, containers,<br/>subsystems, and generated metadata</i>"]
    ROOT --> CAL["SPFCalibration/<br/><i>the actual tuned parameter values,<br/>per module instance, per KV combination</i>"]
    ROOT --> DCal["driverCalibration/<br/><i>driver-module KV instances<br/>and parameter values</i>"]
    ROOT --> WS["workspace/<br/><i>AWSP definitions, configuration,<br/>and UI metadata JSON documents</i>"]
    ROOT --> HDR["acdb_header.json<br/><i>ACDB header metadata</i>"]
```

A quick way to think about it: **`graphData/`** is the wiring diagram plus generated metadata, **`SPFCalibration/`** is the values plugged into that wiring for module instances, **`driverCalibration/`** holds driver-module key/value data, and **`workspace/`** contains the three JSON documents used inside an AWSP workspace archive: definitions, configuration, and UI metadata.

## Output modes

The converter emits **production format by default**. Pass `--debug` to retain
the ID-rich debug format and include `moduleInstanceId` in real module-instance
calibration files. Debug mode also emits the generated configuration aggregate;
production omits it.

When no output directory is supplied, production writes beside the input
parent as `<input-parent>_json`; debug writes to `<input-parent>_json_debug`.
An explicitly supplied output directory is unchanged in either mode.

| Shape | Production (default) | Debug (`--debug`) |
|---|---|---|
| Usecase `subgraphs` | Objects with `name` and relative `ref` | Objects with `name` and relative `ref` |
| Subgraph | no `id`; module entries have no `moduleId` | Current `id` and module `moduleId` retained |
| Generated configuration | not emitted | `autogen_config.json` with global properties, persistent parameter IDs, and HW-acceleration data |
| Real calibration module | `name`, `calibration`, `tags` | Adds `moduleId`, `moduleInstanceId` |
| Tag group | `tkvs` | Same shape; TKV payloads retain debug metadata |
| Inline VCPM configuration | `vcpmConfig` contains `calibration` and `tags`; no `moduleId` | Adds `moduleId` to the inline `vcpmConfig` object |
| Driver calibration | `module`, `moduleId`, and `instances`; payloads use production values | Same shape; payloads retain debug metadata |
| Subsystem | no `id` | Current `id` retained |

The top-level module-instance calibration field is `name` in both modes. Inline
VCPM configuration has no redundant `name` or `moduleInstanceId` field.

The field descriptions and examples below show the complete/debug shape when
they include the identity fields listed in the table; production output applies
the corresponding omissions while retaining the same readable names and tree
layout.

---

## 2. Names, IDs, and filenames

Readable names are deterministic navigation keys. They are used consistently
for JSON `name` fields, filenames, subgraph folders, and cross-file links.
Hexadecimal IDs are retained only where the output contract calls for them;
they provide traceability but are not required for normal navigation.

- Names are sanitized for filesystem use: spaces, commas, and path
  separators become `_`.
- A missing readable name uses the documented entity-specific fallback.
- A name collision is resolved within the relevant output folder.
- Debug output retains the selected identity fields shown in the mode table;
  production keeps the readable names and omits those selected fields.

The same resolved name is reused wherever an entity is referenced. For
example, a subgraph name is shared by its JSON filename, its `name` field,
the usecase subgraph entry, and its calibration folder.

```mermaid
flowchart TD
    A["Is a readable name available?"]
    A -->|yes| B["Sanitize the name"]
    A -->|no, subgraph| C["Use the subgraph ID"]
    A -->|no, other entity| D["Use the entity fallback"]
    B --> E{"Does the name collide in its output scope?"}
    E -->|no| F["Use the name"]
    E -->|subgraph| G["Prefix the colliding subgraph ID"]
    E -->|other entity| H["Append a numeric or ID suffix"]
```

---
## 3. Entity naming rules

This section defines the output names and filename stems for each entity.
The examples describe output values directly; they do not depend on the
layout or vocabulary of the input data.

### 3.1 Module instances (`graphData/subgraphs/<subgraph>.json` → `modules[].name`)

A module instance name is either its readable alias or a generated name
based on the module type:

- An available alias is sanitized and used verbatim.
- Without an alias, the name is `<ModuleTypeName>_<N>`.
- The counter is scoped per subgraph and per module type and restarts at
  each subgraph boundary.
- Generated occurrence numbers follow module declaration encounter order;
  connection order and connection topology do not reorder same-type instances.
- Aliased instances still consume their position number.
- The mutable instance ID is never part of the readable module object.

```mermaid
flowchart LR
    subgraph SG["one subgraph"]
        direction TB
        M1["Data Logging, position 1"] --> N1["Data_Logging_1"]
        M2["Data Logging, position 2, alias MyLogger"] --> N2["MyLogger"]
        M3["Data Logging, position 3"] --> N3["Data_Logging_3"]
        M4["Splitter, position 1"] --> N4["Splitter_1"]
    end
```

| Position or rule | Result |
|---|---|
| First unaliased `Data Logging` instance | `Data_Logging_1` |
| Second `Data Logging` instance with alias `MyLogger` | `MyLogger` |
| Third unaliased `Data Logging` instance | `Data_Logging_3` |
| Same module type in the next subgraph | Counter restarts at `_1` |

The position examples above use source encounter order. The same rule applies
to duplicate module instances regardless of their connections.

### 3.2 Subgraphs (`graphData/subgraphs/<name>.json`)

- A non-empty readable name is sanitized and used as the filename stem.
- An absent or empty name falls back to the subgraph's hexadecimal ID.
- If a sanitized name collides, the first occurrence keeps the bare name;
  each later occurrence becomes `<subgraphId>_<name>`.

| Naming condition | Result |
|---|---|
| Readable name `0xB0000002_Speaker` | `0xB0000002_Speaker` |
| Readable name containing commas or spaces | Separators become `_` |
| No readable name, ID `0xB0000009` | `0xB0000009` |
| Later collision for `Speaker` with ID `0xB0000020` | `0xB0000020_Speaker` |

The resolved name is used as the subgraph filename, the subgraph `name`,
each usecase `subgraphs[]` name, and the matching calibration folder.

### 3.3 Containers (`graphData/containers/<name>.json`)

A container uses its hexadecimal ID directly as both its filename stem and
`name`. Containers are emitted once in the flat `graphData/containers/`
directory, even when multiple subgraphs use the same container.

Ownership is represented by the module instance's optional `containerId`;
it is not duplicated in the container JSON body.

| Container identity | Result |
|---|---|
| ID `0xE0000002` | `graphData/containers/0xE0000002.json` |

### 3.4 Usecase filenames (`graphData/usecases/<name>.json`)

- An available alias is sanitized and used as the filename stem.
- Without an alias, the fallback is `Usecase_<N>`, where `N` is the
  usecase's position in the output sequence.
- A filename collision is resolved within the usecase folder.

| Position or rule | Result |
|---|---|
| Alias `2_DeviceRX_Speaker` | `2_DeviceRX_Speaker.json` |
| Second usecase without an alias | `Usecase_2.json` |

### 3.5 Subsystems (`graphData/subsystems/<name>.json`)

A subsystem's readable name is sanitized and used as both its filename stem
and its `name` field. Nested subsystem children reuse the target subsystem's
resolved name. The subsystem ID is debug-only and does not affect naming.

Port and link collections are not serialized. The derived internal link
records include `ssPort`, but that field is not part of the output format.

| Naming condition | Result |
|---|---|
| Name `StreamRx_PCM_ULL` | `graphData/subsystems/StreamRx_PCM_ULL.json` |
| Name `Voice UI, Stream RX` | `graphData/subsystems/Voice_UI_Stream_RX.json` |

### 3.6 AWSP workspace JSON documents

`workspace/definitions.json`, `workspace/configuration.json`, and
`workspace/ui-metadata.json` are byte-for-byte copies of the corresponding
AWSP archive entries. These documents keep AWSP's schemas and meanings.
Module definitions, catalogs, GUI state, and workspace configuration remain
in those three documents instead of being split into additional files.

---
## 4. `graphData/` — scenarios, subgraphs, and their wiring

```mermaid
flowchart TD
    GD["graphData/"]
    GD --> UC["usecases/&lt;name&gt;.json<br/>one per usecase"]
    GD --> SGF["subgraphs/*.json<br/>one per UNIQUE subgraph<br/>(shared across usecases)"]
    GD --> SPF["subgraphPairs/*.json<br/>one per directed pair"]
    GD --> IUL["interUsecaseLinks.json<br/>always emitted"]
    GD --> CTF["containers/*.json"]
    GD --> SSF["subsystems/*.json"]
    GD --> CFG["configuration/autogen_config.json<br/>(debug only)"]
    UC -.->|"subgraphs[].ref points to"| SGF
    UC -.->|"subgraphPairs[].ref points to"| SPF
    SSF -.->|"children[] of type SUBGRAPH point into"| SGF
    SSF -.->|"children[] of type SUBSYSTEM point to another"| SSF
```

### 4.1 A usecase file — `graphData/usecases/<usecase name>.json`

A usecase is one "scenario" (e.g. *"speaker playback"*, *"BT SCO call"*) —
identified by its `GKV` (Graph Key/Value string) — that wires together one or
more subgraphs.

```json
{
  "name": "2_DeviceRX_Speaker",
  "subgraphs": [
    { "name": "0xB0000002_Speaker", "ref": "../subgraphs/0xB0000002_Speaker.json" }
  ],
  "GKV": "DeviceRX:Speaker",
  "subgraphPairs": [
    {
      "name": "Speaker-PAIRD-Amp",
      "src": "Speaker",
      "dst": "Amp",
      "ref": "../subgraphPairs/Speaker-PAIRD-Amp.json"
    }
  ]
}
```

| Field | Meaning |
|---|---|
| `subgraphs[]` | Objects containing the readable subgraph `name` and a relative `ref` to its shared body under `graphData/subgraphs/`, in source order. |
| `GKV` | This usecase's own Graph Key/Value string. |
| `subgraphPairs[]` | Directed same-usecase descriptors with `name`, `src`, `dst`, and a relative `ref` to `graphData/subgraphPairs/<name>.json`. |

```mermaid
flowchart LR
    U["graphData/usecases/2_DeviceRX_Speaker.json<br/>subgraphs[].ref"]
    S["graphData/subgraphs/0xB0000002_Speaker.json<br/>the subgraph's actual modules & wiring"]
    U -->|"subgraphs[].ref"| S
```

**Why the shared subgraph, not an inline copy:** many usecases reference the
same subgraph (e.g. `0xB0000002_Speaker` might be used by a dozen different
usecases). Usecase files store the readable subgraph name and relative file
reference; the subgraph's actual content —
modules, connections, properties — is written exactly once, under
`graphData/subgraphs/`.

### 4.2 A subgraph file — `graphData/subgraphs/<subgraph name>.json`

```json
{
  "name": "0xB0000002_Speaker",
  "id": "0xB0000002",
  "modules": [
    {
      "name": "Data_Logging_1",
      "ref": "../../SPFCalibration/0xB0000002_Speaker/Data_Logging_1.json",
      "moduleId": "0x0700101A",
      "heapId": "0x00000001"
    }
  ],
  "dataLinks": [],
  "ControlLinks": [],
  "driverProperties": {},
  "spfProperties": {},
  "vcpmConfig": {
    "moduleId": "0x00000004",
    "calibration": [
      {
        "ckv": "",
        "params": {
          "VCPM_PARAM_ID_CLK_CTRL": {
            "kpps_scale_factor": "0x00000001"
          }
        }
      }
    ],
    "tags": {}
  }
}
```

| Field | Meaning |
|---|---|
| `modules[]` | Module instances in this subgraph. `name` is the per-subgraph, per-module-type readable name (`<ModuleName>_<N>` unless aliased); `ref`, when present, points to the corresponding `SPFCalibration/<subgraph>/<module>.json` relative to this subgraph file; `moduleId` (`MId`) is the hex module-**type** ID — look this up in `workspace/definitions.json` to see what the module actually does. Optional `inPortCount` and `outPortCount` report the module's maximum input and output port counts. |
| `modules[].heapId` | string, optional | Preserved module heap metadata. It appears in both production and debug output when present and is omitted when absent. |
| `dataLinks` / `ControlLinks` | Wiring associated with this subgraph. Local endpoints use `module`+`port`; an endpoint owned by another subgraph also includes `subgraph`. |
| `driverProperties` / `spfProperties` | Subgraph-level configuration, keyed by property name, values already decoded into plain JSON. |
| `vcpmConfig` | Optional inline VCPM object. Debug contains `moduleId`, `calibration`, and `tags`; production contains `calibration` and `tags`. |

The `moduleId` column applies only to debug output; production keeps the
readable module name and omits the module-type ID. Inline VCPM configuration
uses the same payload projection as calibration files: debug can retain encoded
value metadata, while production keeps the value.

### 4.3 Endpoint naming rule — local vs. foreign

Connection endpoints follow one consistent rule everywhere in `graphData/`:

```mermaid
flowchart TD
    E{"Is the target module<br/>in the SAME subgraph<br/>as this connection?"}
    E -->|yes — local| L["{ module, port }<br/>no subgraph field"]
    E -->|no — aggregate inter-usecase| F["{ srcSubgraph/dstSubgraph,<br/>src/dst: { module, port } }"]
```

Pair-file endpoints are local (`{module, port}`) because the pair filename
identifies both subgraphs. A subgraph file normally has local endpoints, but it
can qualify a foreign endpoint as `{subgraph, module, port}`. Aggregate
inter-usecase links carry endpoint ownership in top-level `srcSubgraph` and
`dstSubgraph` fields; their nested `src` and `dst` objects contain only
`module` and `port`. Subsystem endpoint and port collections are retained
internally for derivation but are not serialized.
Internal subsystem link records carry `ssPort`, which is intentionally omitted
from JSON along with those derived collections.

### 4.4 Subgraph-pair files and inter-usecase links

Same-usecase links between different subgraphs are grouped by directed pair.
The pair name is `<source subgraph>-PAIRD-<destination subgraph>`, and reverse
directions produce separate files. Pair files aggregate occurrences across
usecases without deduplicating them:

```json
{
  "src": "Speaker",
  "dst": "Gain",
  "dataLinks": [
    {
      "src": { "module": "Splitter_1", "port": "0x01" },
      "dst": { "module": "Gain_1", "port": "0x02" },
      "isECLink": false
    }
  ],
  "ControlLinks": []
}
```

`graphData/interUsecaseLinks.json` is always emitted. It contains links whose
source or destination subgraph is not listed by the enclosing usecase:

```json
{
  "dataLinks": [
    {
      "srcSubgraph": "Speaker",
      "dstSubgraph": "Mic",
      "src": { "module": "Source", "port": "0x01" },
      "dst": { "module": "Capture", "port": "0x02" },
      "isECLink": false
    }
  ],
  "ControlLinks": [
    {
      "srcSubgraph": "Speaker",
      "dstSubgraph": "Mic",
      "src": { "module": "Source", "port": "0x80000001" },
      "dst": { "module": "Capture", "port": "0xC0000002" },
      "properties": {}
    }
  ]
}
```

Pair descriptors are unique per usecase and retain first-seen order. Pair and
aggregate link occurrences retain usecase order followed by source order;
usecase membership is used for routing but is not serialized in either file.
Same-subgraph connections remain only in the owning subgraph JSON. Production
and debug use the same paths and connection structure; control-link payloads
follow the normal mode projection.

### 4.5 Containers

```json
// graphData/containers/0xE0000002.json
{ "name": "0xE0000002", "properties": { "Container Type": { "version": "0x00000001" } } }
```
Containers use their hexadecimal ID as the `name` and filename. Ownership is
represented by a module instance's optional `containerId` and is not duplicated
in the container JSON body.

### 4.6 Subsystems

```json
// graphData/subsystems/StreamRx_PCM_ULL.json
{
  "name": "StreamRx_PCM_ULL",
  "id": "0xF0100001",
  "children": [{ "name": "0xB0000002_Speaker", "type": "SUBGRAPH" }]
}
```
A subsystem groups subgraphs (and sometimes *other subsystems* —
`children[].type` is `"SUBGRAPH"` or `"SUBSYSTEM"`) under a hardware-routing
boundary. Port and link arrays are intentionally omitted because they can be
derived from the emitted children and referenced subgraph/module information.

---

## 5. `SPFCalibration/` — tuned parameter values

```mermaid
flowchart TD
    CAL["SPFCalibration/"]
    CAL --> CS["&lt;subgraph name&gt;/<br/>&lt;module instance name&gt;.json<br/>— one folder per subgraph, matching graphData/subgraphs/"]
    ROOT --> DD["driverCalibration/*.json<br/>— one per driver module TYPE (no subgraph)"]
```

The folder name under `SPFCalibration/` is **the same sanitized subgraph name**
used under `graphData/subgraphs/` — that's the cross-link between the two
trees; there's no separate ID field pointing back.

### 5.1 A module-instance calibration file

Debug JSON example:

```json
// SPFCalibration/0xB0000002_Speaker/Data_Logging_1.json
{
  "name": "Data_Logging_1",
  "moduleId": "0x0700101A",
  "moduleInstanceId": "0x00004017",
  "calibration": [
    { "ckv": "", "params": { "PARAM_ID_GAIN": { "gain": { "value": "0dB", "hex": "0x2000", "valueName": "ZERO_DB" } } } }
  ],
  "tags": {
    "device_hw_ep_rx": {
      "tkvs": [
        {
          "tkv": "Pause:Off",
          "params": { "PARAM_ID_SOFT_PAUSE_RESUME": { "enable": "0x00000001" } }
        }
      ]
    }
  },
  "calViewUIData": [
    { "calIndices": "[voice_vocoder_class: voc_cal_key_amr]", "value": "0100" }
  ]
}
```

In production JSON, the same encoded payload is collapsed to its scalar value:

```json
{
  "name": "Data_Logging_1",
  "calibration": [
    { "ckv": "", "params": { "PARAM_ID_GAIN": { "gain": "0dB" } } }
  ],
  "tags": {
    "device_hw_ep_rx": {
      "tkvs": [
        {
          "tkv": "Pause:Off",
          "params": { "PARAM_ID_SOFT_PAUSE_RESUME": { "enable": "0x00000001" } }
        }
      ]
    }
  },
  "calViewUIData": [
    { "calIndices": "[voice_vocoder_class: voc_cal_key_amr]", "value": "0100" }
  ]
}
```

| Field | Meaning |
|---|---|
| `calibration[]` | One entry per **CKV** (Calibration Key/Value combination) this module instance has tuned values for. `params` is the fully decoded parameter payload — no lookup IDs left in the output. |
| `tags` | Object keyed by readable tag name. Each value has a `tkvs[]` array of `{ tkv, params }` records. Voice-tag classification is derived from definitions and is not serialized. Membership-only groups use `tkvs: []`; unknown IDs use `tagid_<rawId>`. |
| `tags.<tag>.tkvs[]` | TKV-scoped values associated with the tag group. Emitted order and duplicates are preserved. |
| `calViewUIData` | Optional array of CalView records owned by this module instance. It is emitted last because it is auxiliary UI data; each item has `calIndices` and an opaque `value`, and it is present in both modes. |

`calViewUIData` is associated with a module instance by `instanceId` alone;
no second module-type key is required. Records preserve emitted order and
duplicates. Bracketed `calIndices` pairs use readable key/index names when
available; unresolved components retain their raw IDs. The `value` is opaque,
verbatim, and is not decoded or collapsed in production mode.

If CalView data exists for a module instance that has no CKV or TKV
calibration, the converter still creates the normal module-instance file. A
UI-only file contains `name`, debug identity fields when applicable, and
`calViewUIData`; empty `calibration` and `tags` sections are omitted.

```mermaid
flowchart LR
    CAL["calibration entry"]
    TAG["tag/TKV entry"]
    PAYLOAD[("resolved payload value")]
    CAL --> M["SPFCalibration/0xB0000002_Speaker/Data_Logging_1.json"]
    TAG --> M
    PAYLOAD -.->|"inlined in params"| M
```

### 5.2 Inline subgraph VCPM configuration

```json
// graphData/subgraphs/0xB0000002_Speaker.json
{
  "moduleId": "0x00000004",
  "calibration": [
    {
      "ckv": "",
      "params": {
        "VCPM_PARAM_ID_CLK_CTRL": {
          "kpps_scale_factor": "0x00000001",
          "bus_bw_scale_factor": "0x00000001"
        }
      }
    }
  ],
  "tags": {}
}
```

VCPM configuration belongs to a subgraph rather than a module instance. When
present, the complete resolved object is placed in that subgraph's `vcpmConfig`
field; no standalone VCPM calibration file is emitted. Each distinct CKV
appears once in emitted order; repeated entries for that CKV contribute
parameters to the same object. A single CKV record may itself contain multiple
parameters, and all of them are retained in source order. A repeated parameter
name within one CKV is an error. Resolved parameter values are inlined and no
`payloadId` is emitted.
The debug object includes `moduleId`; production omits it. When VCPM
configuration is absent, `vcpmConfig` is omitted.

A payload value can appear as:
- a bare scalar in both modes: `"gain": "0dB"`
- a debug encoded-value object: `{ "value": "0dB", "hex": "0x2000", "valueName": "ZERO_DB" }`
- a production encoded value: `"gain": "0dB"` (the `hex` and `valueName` are omitted)
- an array (for `CONFIG_ELEMENT_ARRAY`): `["0x080010C2"]`
- a nested object (for `CONFIG_STRUCT`), or an array of nested objects (for
  `CONFIG_STRUCT_ARRAY`) — same recursive shape, just structured data instead
  of a scalar.

### 5.3 Driver data

```json
// driverCalibration/GSL_MULTI_DSP_FWK_DATA_MID.json
{ "module": "GSL_MULTI_DSP_FWK_DATA_MID", "moduleId": "0x00002005", "instances": [ { "kv": "...", "params": {} } ] }
```
Driver data is grouped by module **type** (`moduleId`), not by subgraph — a
driver module isn't tied to one subgraph the way calibration data is.

### 5.4 Hardware-acceleration metadata

Hardware-acceleration metadata is included under `hwAccelInfo` in the
debug-only `graphData/configuration/autogen_config.json`. The emitted hierarchy
contains the following readable names and debug identity fields:

```json
{
  "hwAccelInfo": {
    "subgraphInfo": [
      {
        "id": "0xB0000009",
        "name": "0xB0000009",
        "memType": "3",
        "modules": [
          {
            "iid": "0x0000404A",
            "name": "Data_Logging_1",
            "params": [{ "id": "0x080013BC", "name": "HW_ACCEL_PARAM" }]
          }
        ]
      }
    ]
  }
}
```

The readable names in this object are the same canonical names used elsewhere:
`hwAccelInfo.subgraphInfo[].name` matches `graphData/subgraphs/<name>.json`, every usecase
`subgraphs[]` name, and the corresponding calibration folder;
`modules[].name` matches the module name in the subgraph and calibration JSON;
and `params[].name` comes from the resolved parameter definition in
`workspace/definitions.json`. Raw `id` and `iid` values remain beside the names.
If a module instance cannot be resolved, its name is `InvalidIId_<iid>`; an
unresolved parameter keeps its raw ID as the name.

### 5.5 Generated usecase configuration

The ACDB header is emitted at the output root as `acdb_header.json`:

- `acdb_header.json` contains `ACDBHeaderInfo` grouped under `headerInfo`,
  including its `ACDBVersion` and `CodecInfo` children. It does not contain
  `persistParamIds`.
- In debug mode only, `graphData/configuration/autogen_config.json` contains `globalProperties`,
  `persistParamIds`, and the normalized `hwAccelInfo` hierarchy described above.
- Production emits neither `autogen_config.json` nor the former standalone
  `global_properties.json` and `HWAccelInfo.json` files.

The ACDB header and debug configuration are separate from the three preserved
AWSP workspace JSON documents under `workspace/`.

---

## 6. `workspace/` - AWSP workspace JSON documents

The `workspace/` directory contains the three JSON files stored inside an AWSP workspace archive:

- `definitions.json` contains the AWSP definition blocks: `keys`, `tags`, `spfProperties`, `driverProperties`, `spfModules`, `driverModules`, `vcpmModules`, `processors`, and `containerTypes`.
- `configuration.json` contains workspace configuration in the existing AWSP JSON schema.
- `ui-metadata.json` contains UI metadata in the existing AWSP JSON schema.

These files keep the AWSP entry names, structures, and meanings. Forward
conversion copies the three JSON entries from the workspace archive into these
paths byte-for-byte. Reverse conversion supplies these files as the
corresponding archive entries, also byte-for-byte. The workspace subtree
contains no additional files. AWSP and QWSP use the same JSON entries;
adapting between them changes only ZIP-payload encryption and the workspace
header flag.

---
## 7. Cross-reference cheat sheet

| You have... | ...and want to find | Go to |
|---|---|---|
| A usecase name | Its subgraphs | `graphData/usecases/<name>.json` -> names in `subgraphs[]` |
| A subgraph name | Its modules and wiring | `graphData/subgraphs/<name>.json` |
| A subgraph name | Its tuned parameter values | `SPFCalibration/<name>/` |
| A module type ID | Its AWSP definition | `workspace/definitions.json` -> `spfModules`, `driverModules`, or `vcpmModules` |
| A `GKV`, `SGKV`, `CKV`, or `TKV` string | Its key name and values | `workspace/definitions.json` -> `keys[]` |
| A retained hex ID | The corresponding readable name | Use the ID only in modes that retain it; otherwise navigate by readable names |

The workspace JSON documents preserve the corresponding AWSP archive entries and can be repacked into a workspace file without restructuring their JSON content.

---
## 8. What's deliberately *not* in the output

- **Checksums** (on subgraphs, usecases, etc.) — recomputed by tooling, not
  meaningful to a human reader.
- **Allocation bookkeeping** — internal last-used-ID, maximum-ID, and
  timestamp metadata is not part of the JSON output.
- **Optional support metadata** — not emitted.
- **Legacy switch metadata** — not emitted.
- **Standalone custom-module files** are not produced; workspace definitions remain in the AWSP JSON document.
- **Simplified-payload metadata** — `dataType` is omitted; debug-only encoded
  objects retain `value`, optional `hex`, and optional `valueName`, while
  production collapses them to the scalar `value`.
- **Mutable and selected identity fields** — module-instance `IId`, production
  module IDs, production subgraph/subsystem IDs, and production
  hardware-acceleration IDs are omitted by design. Debug output retains the
  documented traceability fields.
- **Tag grouping IDs** — used to associate TKV data, then omitted from the
  merged `tags` object.
- **Raw lookup IDs** in graph and calibration data (`payloadId`, `Unique_Data_Guid`, shared-pool references) are resolved and inlined during conversion. The preserved AWSP workspace documents may contain IDs required by their schemas, such as UI payload-map IDs.
