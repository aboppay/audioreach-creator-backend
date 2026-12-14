# ACDB JSON Tree Guide

This document describes the standalone Human Readable Format (HRF) tree emitted
by `acdb-convert`. It is intended for two audiences:

- people browsing or diffing converted ACDB data; and
- engineers who need the file-level and field-level output contract.

The design rationale is in the
[ACDB Converter design](design/acdb-convert-design.md).
The normative, source-independent output contract is in
[json-output-format-requirements.md](requirements/json-output-format-requirements.md).
Requirement IDs and the merged calibration-tag contract are defined in the
[JSON output requirements](requirements/json-output-format-requirements.md)
and the [ACDB Converter design](design/acdb-convert-design.md).

### Output modes

The converter emits **production format by default**. Pass `--debug` to retain
the ID-rich debug format and include `moduleInstanceId` in real module-instance
calibration files. Debug mode also emits the generated configuration aggregate
described below; production omits it.

| Shape | Production (default) | Debug (`--debug`) |
|---|---|---|
| Usecase `subgraphs` | Objects with `name` and relative `ref` | Objects with `name` and relative `ref` |
| Subgraph | no `id`; module entries have no `moduleId` | Current `id` and module `moduleId` retained |
| Generated configuration | not emitted | `autogen_config.json` with global properties, persistent parameter IDs, and HW-acceleration data |
| Real calibration module | `name`, `calibration`, `tags` | Adds `moduleId`, `moduleInstanceId` |
| Tag group | `tkvs` | Same shape; TKV payloads retain debug metadata |
| Inline VCPM configuration | `calibration` and `tags` only | Adds `moduleId` to inline `vcpmConfig` |
| Subsystem | no `id` | Current `id` retained |

The top-level module-instance calibration field is `name` in both modes. Inline
VCPM configuration has no redundant `name` or `moduleInstanceId`. Examples in sections below
show the complete/debug shape where identity fields are useful; apply the table
above when reading production output.

## 1. Mental model

The output has four root data domains:

| Domain | Use it to answer |
|---|---|
| `graphData/` | What scenarios exist, how modules are wired, and generated ACDB metadata |
| `SPFCalibration/` | Which values are tuned for each module instance and key/value context |
| `driverCalibration/` | Which driver-module key/value instances and parameter values were supplied |
| `workspace/` | What module types, parameters, properties, keys, GUI state, and validation metadata exist |

The domains intentionally use shared readable names and, in debug mode,
preserved source IDs so a reader can move from a scenario to its module values
and then to the module type definition. Production deliberately removes the
module-instance and selected module-type IDs, so direct ID lookup is available
only when reading debug output.

```mermaid
flowchart LR
    U["graphData/<br/>scenarios + topology"]
    C["SPFCalibration/<br/>instance values"]
    D["driverCalibration/<br/>driver type values"]
    W["workspace/<br/>type catalog + metadata"]
    U -->|module name + debug moduleId| C
    D -->|driver module type + moduleId| W
    U -->|debug moduleId lookup| W
    C -->|debug moduleId lookup| W
```

## 2. Complete output tree

`<output-root>` is the explicit CLI output path, or the default sibling path
`<input-parent>_json` in production and `<input-parent>_json_debug` in debug
mode. An explicit output path is never renamed.

```mermaid
flowchart TD
    ROOT["<output-root>/"]

    ROOT --> GD["graphData/"]
    GD --> UC["usecases/&lt;name&gt;.json<br/>one per usecase"]
    GD --> SG["subgraphs/<br/><subgraph>.json<br/>one per unique subgraph"]
    GD --> PAIR["subgraphPairs/<br/><src>-PAIRD-<dst>.json<br/>directed pair details"]
    GD --> IUL["interUsecaseLinks.json<br/>always emitted"]
    GD --> CO["containers/<br/><containerId>.json"]
    GD --> SS["subsystems/<br/><subsystem>.json"]
    GD --> AUTO["configuration/"]
    AUTO --> AG["autogen_config.json<br/>(debug only)"]
    ROOT --> HDR["acdb_header.json"]

    ROOT --> CAL["SPFCalibration/"]
    CAL --> CSG["<subgraph>/<module>.json<br/>one per calibrated or CalView-owned module instance"]
    ROOT --> DD["driverCalibration/<br/><module>.json"]

    ROOT --> WS["workspace/"]
    WS --> DEF["definitions.json"]
    WS --> WCFG["configuration.json"]
    WS --> WUI["ui-metadata.json"]
    UC -.->|"subgraphPairs[].name"| PAIR
```

### 2.1 Path inventory

| Path | Cardinality | Contents |
|---|---:|---|
| `graphData/usecases/<name>.json` | one per usecase | Usecase attributes, subgraph names, and directed pair descriptors |
| `graphData/subgraphs/<name>.json` | one per unique subgraph | Module instances, connections, and subgraph properties |
| `graphData/subgraphPairs/<src>-PAIRD-<dst>.json` | one per directed pair with links | Same-usecase inter-subgraph data/control links |
| `graphData/interUsecaseLinks.json` | always one file | Inter-usecase data/control links, possibly empty |
| `graphData/containers/<id>.json` | one per container ID | Container identity and simplified properties |
| `graphData/subsystems/<name>.json` | one per subsystem | Nested children and optional debug identity |
| `SPFCalibration/<subgraph>/<module>.json` | one per calibrated or CalView-owned module instance | Merged CKV calibration, TKV tag values, and optional CalView data |
| `driverCalibration/<module>.json` | one per driver module type with data | Driver key/value instances |
| `workspace/definitions.json` | one file | AWSP definition blocks and catalogs |
| `workspace/configuration.json` | one file | AWSP workspace configuration |
| `workspace/ui-metadata.json` | one file | AWSP UI metadata |
| `acdb_header.json` | one file at output root | ACDB header (`headerInfo` only) |
| `graphData/configuration/autogen_config.json` | debug only | Global properties, `persistParamIds`, and normalized HW-acceleration data |

The `workspace/` subtree contains only these three files, each copied from the
corresponding AWSP archive entry without changing its JSON content:
`definitions.json`, `configuration.json`, and `ui-metadata.json`. No
per-definition, shared-parameter, key, property, GUI, ALSA, validation, or
other workspace files are emitted.
## 3. Cross-file relationships

Subgraphs are written once and referenced by many usecases. Calibration folders
reuse the same readable subgraph name. In debug output, `moduleId` identifies
the module type; the per-subgraph `modules[].name` identifies the module
instance. Production retains the readable names but omits those module IDs, so
the definitions catalog is the authoritative type catalog rather than a direct
ID join.

```mermaid
flowchart LR
    UC["graphData/usecases/2_DeviceRX_Speaker.json"]
    SG["graphData/subgraphs/0xB0000002_Speaker.json"]
    CAL["SPFCalibration/0xB0000002_Speaker/Data_Logging_1.json"]
    DEF["workspace/definitions.json -> spfModules[]"]

    UC -->|"subgraphs[] name"| SG
    SG -->|"modules[].name = Data_Logging_1"| CAL
    SG -->|"modules[].moduleId"| DEF
    CAL -->|"moduleId"| DEF
```

Usecase JSON stores only readable subgraph names in `subgraphs[]`. The source
SGKV pairing value is not emitted in the usecase JSON.

The emitted names are the single navigation convention across the tree. A
subgraph's resolved name is used as its filename, its `name` field, every
usecase `subgraphs[]` entry, and the matching calibration folder.

## 4. Common conventions

### 4.1 Names and IDs

- `name` values are readable, deterministic names derived from source aliases,
  tags, attributes, module definitions, or entity IDs. Subgraphs with an empty
  name use their own ID; later subgraph name collisions use `<id>_<name>`.
- Filenames use the sanitized form of the readable name.
- Hex IDs remain verbatim wherever the output shape retains them. IDs are for
  traceability; names are for navigation.
- Module instance names are scoped per subgraph and per module type. Module
  arrays and generated occurrence numbers preserve source order. Aliases retain
  their readable names but consume their occurrence position.
- Subgraph names are shared by `graphData/subgraphs/<name>.json` and
  `SPFCalibration/<name>/`.
- Containers use their hex ID as their name. Custom-module metadata is merged
  into the matching SPF definition; it does not create a standalone output
  file. The SPF definition's own display/name/ID naming rule remains
  authoritative.
- SPF processor folders use the readable `PROC` name and fall back to the hex
  processor ID.

### 4.2 Ordering and serialization

- Object keys use fixed emitter insertion order, with identity fields first.
- Arrays preserve source document order; nothing is alphabetically sorted.
- Files use two-space indentation, LF line endings, UTF-8 without a BOM, and a
  trailing newline.
- The same input file set produces byte-identical output.

### 4.3 Simplified payloads

Payloads from `DataPool.xml` are resolved before emission. The output contains
values, not `payloadId` pointers.

```mermaid
flowchart LR
    REF["Cal/Tag/Driver parameter<br/>payloadId reference"]
    POOL["DataPool.xml<br/>payloadId -> CONFIG_* tree"]
    VALUE["Inlined SimplifiedPayload"]
    REF -->|lookup| POOL
    POOL -->|recursive simplification| VALUE
```

`SimplifiedPayload` is an ordered object whose values may be:

| JSON form | Meaning |
|---|---|
| string | A scalar `CONFIG_ELEMENT` value |
| debug encoded value object | `{ "value", "hex"?, "valueName"? }` with encoded metadata |
| production encoded value | Scalar `value`; `hex` and `valueName` are omitted |
| string array | A `CONFIG_ELEMENT_ARRAY`; bracketed source values are split and trimmed |
| object | A nested `CONFIG_STRUCT` |
| object array | A `CONFIG_STRUCT_ARRAY` or `ARRAY_ITEM` sequence |

Only present metadata fields are emitted. `dataType` is dropped.

Debug JSON payload example:

```json
{
  "gain": { "value": "0dB", "hex": "0x2000", "valueName": "ZERO_DB" },
  "enabled": "0x00000001",
  "channels": ["front", "rear"],
  "limits": {
    "min": "0dB",
    "max": "12dB"
  },
  "points": [
    { "frequency": "100", "gain": "0dB" },
    { "frequency": "1000", "gain": "3dB" }
  ]
}
```

Production payload example:

```json
{
  "gain": "0dB",
  "enabled": "0x00000001",
  "channels": ["front", "rear"],
  "limits": { "min": "0dB", "max": "12dB" },
  "points": [{ "frequency": "100", "gain": "0dB" }]
}
```

`valueName` is retained only in debug encoded-value objects and is omitted
when production collapses the element.

## 5. `graphData/`

`graphData/` describes scenarios and topology. Usecase and subgraph lists are
placed first in their respective objects to keep the most useful navigation
data at the top.

### 5.1 Usecase file

`graphData/usecases/<name>.json` has the following shape:

| Field | Type | Description |
|---|---|---|
| `name` | string | Readable usecase name and file stem |
| `subgraphs` | `{ name: string, ref: string }[]` | Shared readable subgraph names and relative file refs in source order |
| `GKV` | string | Usecase graph key/value |
| `subgraphPairs` | `SubgraphPairDescriptor[]` | Unique directed same-usecase pairs in first-seen order |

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

Each entry in `subgraphs[]` contains the shared subgraph's readable name and a
relative `ref` to `graphData/subgraphs/<name>.json`. Each `subgraphPairs[]`
entry similarly contains a relative `ref` to its pair file.

### 5.2 Subgraph file

`graphData/subgraphs/<name>.json`:

| Field | Type | Description |
|---|---|---|
| `name` | string | Readable subgraph name |
| `id` | string, debug-only | Subgraph hex ID; omitted in production |
| `modules` | `ModuleInstance[]` | Module instances in source order |
| `dataLinks` | `Connection[]` | Data wiring; endpoints are normally local |
| `ControlLinks` | `CtrlConnection[]` | Control wiring and connection properties |
| `driverProperties` | `Properties` | Simplified driver property values |
| `spfProperties` | `Properties` | Simplified SPF property values |
| `vcpmConfig` | object, optional | Inline `{ calibration, tags }`; debug also includes `moduleId` |

`ModuleInstance`:

| Field | Type | Description |
|---|---|---|
| `name` | string | Readable instance name |
| `ref` | string, optional | Relative path to `../../SPFCalibration/<subgraph>/<module>.json`; present only when that module-instance JSON is emitted |
| `moduleId` | string, debug-only | Hex module type ID; omitted in production |
| `heapId` | string, optional | Module heap metadata, preserved verbatim and emitted in both modes when present |
| `containerId` | string, optional | Owning container hex ID |
| `inPortCount` | number, optional | Maximum input ports |
| `outPortCount` | number, optional | Maximum output ports |

The mutable module instance ID (`IId`/`moduleInstanceId`) is deliberately
omitted from this readable module object. The module type ID (`MId`) is retained
only in debug output and is omitted in production. `ref` is independent of the
output mode but is omitted when no corresponding module-instance JSON is
emitted. `heapId` is independent of the output mode and is omitted only when
the source module has no heap value.

### 5.3 Connections and endpoints

```mermaid
flowchart TD
    E{"Is the endpoint's module local to the object being emitted?"}
    E -->|"yes"| LOCAL["{ module, port }"]
    E -->|"no"| FOREIGN["{ subgraph, module, port }"]
    E -->|"unknown IId"| INVALID["module: InvalidIId_<IId><br/>preserve port and scope fields"]
```

`Endpoint`:

| Field | Type | Presence |
|---|---|---|
| `subgraph` | string, optional | Present for foreign or cross-subgraph endpoints |
| `module` | string | Readable module name, or `InvalidIId_<IId>` for a known malformed endpoint |
| `port` | string | Raw port ID, preserved verbatim |

`Connection` contains `src: Endpoint` and `dst: Endpoint`.

`CtrlConnection` adds `properties: Properties`.

Pair-file and aggregate data links may additionally contain optional
`isECLink: boolean`. Subgraph-level connections can qualify a foreign module
even when the source connection does not carry an explicit subgraph ID; the
global instance-ID index supplies the owner.

### 5.4 Subgraph-pair files and inter-usecase links

The usecase file does not contain `dataLinks` or `ControlLinks`. Instead,
`subgraphPairs[]` identifies directed pair files under
`graphData/subgraphPairs/`:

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

The pair filename is `<source subgraph>-PAIRD-<destination subgraph>.json`.
The pair file begins with `src` and `dst`, the readable source and destination
subgraph names encoded by that filename and by the usecase pair descriptor.
Endpoints are local because the filename supplies both subgraph names. The
file is shared by every usecase containing the directed pair, and link
occurrences from different usecases are retained in usecase order followed by
source order. The enclosing usecase is used for routing but is not included in
pair-link JSON. Reverse direction has a different pair file.

`graphData/interUsecaseLinks.json` is always emitted, including when both
arrays are empty. It contains connections for which the source or destination
subgraph is not listed by the enclosing usecase:

```json
{
  "dataLinks": [
    {
      "srcSubgraph": "Speaker",
      "dstSubgraph": "Mic",
      "src": { "module": "Splitter_1", "port": "0x01" },
      "dst": { "module": "Gain_1", "port": "0x02" },
      "isECLink": false
    }
  ],
  "ControlLinks": []
}
```

Aggregate records include top-level `srcSubgraph` and `dstSubgraph` fields.
Their nested `src` and `dst` endpoints contain only `module` and `port`.
Usecase names are intentionally omitted from aggregate records. Control-link
records use the same endpoint shape and retain `properties`, which follow the
production/debug payload rules. Same-subgraph links remain only in
`graphData/subgraphs/<name>.json`.

### 5.5 Containers and subsystems

`Properties` is an object keyed by property name with `SimplifiedPayload`
values. Tagged-module membership is not stored in the shared subgraph file;
it is merged with TKV data in each module's calibration JSON under `tags`.
The following is a single tag-group fragment:

```json
{
  "voiceTag": {
    "tkvs": [
      {
        "tkv": "Voice:Speaker",
        "params": { "PARAM_ID_MODULE_ENABLE": { "enable": "0x00000001" } }
      }
    ]
  }
}
```

Container:

```json
{
  "name": "0xE0000002",
  "properties": {
    "Container Type": { "version": "0x00000001" }
  }
}
```

| Field | Type | Description |
|---|---|---|
| `name` | string | Container hex ID, used as filename |
| `properties` | `SimplifiedPayload` | Container properties |

Subsystem:

| Field | Type | Description |
|---|---|---|
| `name` | string | Source `Name`, used as filename |
| `id` | string, debug-only | Subsystem hex ID; omitted in production |
| `filteredKeys` | string, optional | Source filtered-key metadata |
| `children` | `SubsystemChild[]` | Subgraph or nested subsystem references |

```json
{
  "name": "StreamRx_PCM_ULL",
  "id": "0xF0100001",
  "children": [
    { "name": "0xB0000002_Speaker", "type": "SUBGRAPH" },
    { "name": "NestedSubsystem", "type": "SUBSYSTEM" }
  ]
}
```

Subsystem ports and links are retained internally for derivation, but are not
serialized because they can be reconstructed from the emitted subsystem
children and referenced subgraph/module information. The internal subsystem
link records include `ssPort`; that field is intentionally absent from the
JSON for the same reason.

## 6. `SPFCalibration/`

Calibration is organized by readable module instance, not by raw XML lookup
IDs. CKV and TKV data for the same `(subgraph, IId)` are merged into one file.

### 6.1 Module-instance calibration

`SPFCalibration/<subgraph>/<module>.json`:

| Field | Type | Description |
|---|---|---|
| `name` | string | Readable module instance name |
| `moduleId` | string, debug-only | Hex module type ID |
| `moduleInstanceId` | string, debug-only | Source module instance ID for real module-instance calibration files |
| `calibration` | `CalibrationEntry[]` | CKV-scoped values in source order |
| `tags` | object | Tag groups keyed by readable tag name; regular files always emit `{}` when none |
| `calViewUIData` | `CalViewUIData[]`, optional | Auxiliary CalView records owned by this module instance; emitted last in both modes |

```json
{
  "name": "Data_Logging_1",
  "moduleId": "0x0700101A",
  "calibration": [
    {
      "ckv": "",
      "params": {
        "PARAM_ID_GAIN": {
          "gain": { "value": "0dB", "hex": "0x2000", "valueName": "ZERO_DB" }
        }
      }
    }
  ],
  "tags": {
    "device_hw_ep_rx": {
      "tkvs": [
        {
          "tkv": "Voice:Speaker",
          "params": { "PARAM_ID_MODULE_ENABLE": { "enable": "0x00000001" } }
        }
      ]
    }
  },
  "calViewUIData": [
    { "calIndices": "[voice_vocoder_class: voc_cal_key_amr]", "value": "0100" }
  }
}
```

Production JSON uses the same calibration structure, but collapses the encoded
payload value:

```json
{
  "name": "Data_Logging_1",
  "calibration": [
    {
      "ckv": "",
      "params": { "PARAM_ID_GAIN": { "gain": "0dB" } }
    }
  ],
  "tags": {},
  "calViewUIData": [
    { "calIndices": "[voice_vocoder_class: voc_cal_key_amr]", "value": "0100" }
  ]
}
```

`CalibrationEntry` is `{ ckv: string, params: SimplifiedPayload }`.
`TagEntry` is `{ tkv: string, params: SimplifiedPayload }` and is nested in a
tag group as an element of `tkvs[]`.

`tags` is keyed by the readable tag name resolved from
`Definitions.xml` (`Mod_Tags/Tag@Id` → `Tag@name`). If no definition matches,
the key is `tagid_<rawId>` so the source ID remains traceable. Each value
contains a `tkvs` array. Voice-tag classification is derived from definitions
and retained internally, but is not serialized. Membership-only groups retain
an empty `tkvs` array; a TKV with no matching membership still creates a group.
The containing module-instance file identifies the module,
so the former nested `modules` array and top-level `taggedModules` field are not
emitted. Regular untagged calibration files emit `tags: {}`.

The output contains no `payloadId`, `dataType`, or module instance `IId`.

### 6.1.1 CalView UI persistence

When the source contains CalView records for a module instance, the same
`SPFCalibration/<subgraph>/<module>.json` file contains:

```json
"calViewUIData": [
  {
    "calIndices": "[voice_vocoder_class: voc_cal_key_amr]",
    "value": "0100"
  }
]
```

`CalViewUIData` is `{ calIndices: string, value: string }`. Records are matched
by `instanceId` alone, preserve source order and duplicates, and are emitted
unchanged in production and debug output. Key and index IDs inside bracketed
pairs are replaced with names from `workspace/definitions.json -> keys[]` when
available; unresolved IDs remain raw. The value is an opaque verbatim string.

If no existing CKV/TKV data belongs to the matched module instance, the
converter creates a UI-only module-instance file containing its readable name,
mode-appropriate debug identity fields, and `calViewUIData`. Empty calibration
sections are omitted from that UI-only file. Unknown or ambiguous `instanceId`
references fail conversion with a descriptive reference error.

### 6.2 Subgraph VCPM configuration (inline in `graphData`)

When a subgraph contains `GraphInfo.xml` `VCPMConfig`, the converter places the
resolved object directly in `graphData/subgraphs/<subgraph>.json`:

```json
{
  "moduleId": "0x00000004",
  "calibration": [
    {
      "ckv": "Device:Speaker",
      "params": {
        "VCPM_PARAM_ID_CLK_CTRL": {
          "kpps_scale_factor": "0x00000001"
        }
      }
    }
  ],
  "tags": {}
}
```

Each distinct CKV is emitted once in first-seen order. If multiple source
entries have the same CKV, their parameter objects are combined into that CKV
entry. A CKV record may contain multiple parameters; all parameters remain in
source order. Repeating a parameter name within one CKV is a conversion error.
Payload references are resolved through `DataPool.xml`; `payloadId` is not
emitted.
Debug includes `moduleId`; production omits it. No `vcpmConfig` field is emitted
when `VCPMConfig` is absent, and no standalone VCPM calibration file exists.

### 6.3 Driver data

`driverCalibration/<module>.json`:

| Field | Type | Description |
|---|---|---|
| `module` | string | Driver module type name |
| `moduleId` | string | Driver module type ID |
| `instances` | `DriverInstance[]` | Driver KV values in source order |

`DriverInstance` is `{ kv: string, params: SimplifiedPayload }`.

```json
{
  "module": "GSL_MULTI_DSP_FWK_DATA_MID",
  "moduleId": "0x00002005",
  "instances": [
    { "kv": "DeviceRX:Speaker", "params": { "mode": "default" } }
  ]
}
```

### 6.4 Hardware-acceleration information

`graphData/configuration/autogen_config.json` is emitted only in debug mode. Its
`hwAccelInfo` member contains the complete normalized `MiscData.xml/HwAccelInfo`
hierarchy. It is not a calibration file and is not grouped under
`SPFCalibration/` or `driverCalibration/`.

```json
{
  "hwAccelInfo": {
    "subgraphInfo": [
      {
        "id": "0xB0000009",
        "name": "Speaker",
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

The hierarchy has the following fields:

| Field | Type | Description |
|---|---|---|
| `hwAccelInfo.subgraphInfo` | `HwAccelSubgraph[]` | Hardware-acceleration entries in source order |
| `hwAccelInfo.subgraphInfo[].id` | string | Raw subgraph ID retained in debug output |
| `hwAccelInfo.subgraphInfo[].name` | string | Canonical subgraph name shared with usecase and subgraph JSON |
| `hwAccelInfo.subgraphInfo[].memType` | string | Raw memory-type value |
| `hwAccelInfo.subgraphInfo[].modules` | `HwAccelModule[]` | Hardware-accelerated module entries |
| `modules[].iid` | string | Raw module instance ID retained in debug output |
| `modules[].name` | string | Canonical module instance name shared with subgraph/calibration JSON |
| `modules[].params` | `HwAccelParam[]` | Hardware-acceleration parameters |
| `params[].id` | string | Raw parameter ID retained in debug output |
| `params[].name` | string | Resolved parameter name from the module definition |

Subgraph names are resolved from GraphInfo and are identical to the names in
`graphData/subgraphs/<name>.json`, every name in usecase `subgraphs[]`,
and the matching `SPFCalibration/<name>/` folder. Module names use the same
registry as subgraph module lists, calibration files, connections, and this
file. Parameter names are resolved from the matching module definition in
`workspace/definitions.json` after shared parameters have been merged. Raw `id`
and `iid` values are retained in debug output; production keeps the resolved
names but omits those selected identity fields. A dangling module instance uses
`InvalidIId_<iid>` as its name; an unknown subgraph falls back to its raw ID,
and an unresolved parameter name falls back to its raw ID.

## 7. AWSP workspace JSON documents

The `workspace/` directory contains the same three JSON documents stored inside an AWSP archive:

- `definitions.json` contains the AWSP definition blocks `keys`, `tags`, `spfProperties`, `driverProperties`, `spfModules`, `driverModules`, `vcpmModules`, `processors`, and `containerTypes`.
- `configuration.json` uses the existing AWSP workspace configuration schema.
- `ui-metadata.json` uses the existing AWSP UI metadata schema.

Forward conversion preserves these documents without restructuring them. Reverse conversion uses them as the AWSP archive entries. Their content remains in these documents instead of being split into per-module, catalog, or configuration files. AWSP and QWSP use the same JSON entries; QWSP only encrypts the ZIP payload and changes the workspace header flag.
## 8. Generated configuration files

### 8.1 ACDB header and generated debug configuration

`acdb_header.json` at the output root:

```json
{
  "headerInfo": {
    "oemInfo": "example",
    "acdbVersion": {
      "majorVersion": "1",
      "minorVersion": "0",
      "revision": "0",
      "cplInfo": "0"
    },
    "codecInfos": [
      { "id": "1", "majorVersion": "0", "minorVersion": "0" }
    ]
  }
}
```

`headerInfo` contains the complete `ACDBHeaderInfo` subtree: `oemInfo`, the
four `ACDBVersion` attributes, and the ordered `codecInfos` array. Persistent
parameter IDs are not emitted in this file.

In debug mode, `graphData/configuration/autogen_config.json` contains the
generated configuration omitted from production:

```json
{
  "globalProperties": { "OffloadParam": "160" },
  "persistParamIds": ["0x08000001", "0x08000002"],
  "hwAccelInfo": { "subgraphInfo": [] }
}
```

`globalProperties` is the simplified `GlobalProperties` payload, and
`hwAccelInfo` is the normalized hardware-acceleration tree described in
[§6.4](#64-hardware-acceleration-information). Production emits neither
`autogen_config.json` nor the former standalone `global_properties.json` or
`HWAccelInfo.json` files. These generated configuration files are separate
from the AWSP workspace documents under `workspace/`.

### 8.2 Workspace archive documents

`workspace/definitions.json`, `workspace/configuration.json`, and
`workspace/ui-metadata.json` are direct copies of the corresponding AWSP JSON
archive entries. Their JSON content is not converted to the graph-tree schema.
The UI metadata document may contain CalView state that also appears beside
the owning module instance in `SPFCalibration/`; preserving the AWSP document
does not rewrite or remove that state.
## 9. Reading and tracing the tree

| Starting point | Next location | Why |
|---|---|---|
| Usecase file | each `subgraphs[].ref` or `subgraphPairs[].ref` | Find the shared topology or pair body |
| Subgraph module | `modules[].ref`, plus debug-only `moduleId` | Find instance values and type definition |
| Calibration module | `SPFCalibration/<subgraph>/` | Find CKV and TKV values for the same instance |
| `moduleId` | `workspace/definitions.json` | Find ports, parameters, structs, and metadata for the type |
| `GKV`, `SGKV`, `CKV`, or `TKV` | `workspace/definitions.json -> keys[]` | Decode key vocabulary and valid indices |
| Hex ID | Original XML files | Trace back to the source element |

```mermaid
sequenceDiagram
    participant Reader
    participant Usecase as graphData/usecases/<name>.json
    participant Subgraph as graphData/subgraphs/<name>.json
    participant Cal as SPFCalibration/<subgraph>/<module>.json
    participant Definition as workspace/definitions.json

    Reader->>Usecase: Choose a scenario
    Usecase-->>Reader: Follow each subgraphs[].ref to the shared subgraph file
    Reader->>Subgraph: Read module name and follow modules[].ref when present
    Subgraph-->>Reader: Open matching module-instance file
    Reader->>Cal: Read CKV/TKV values
    Cal-->>Reader: Read CKV/TKV values
    Reader->>Definition: Open matching definition (moduleId in debug)
    Definition-->>Reader: Read ports and parameter schema
```

## 10. Deliberate omissions and exceptions

- `payloadId` and other DataPool lookup references are resolved and inlined.
- `dataType` attributes are omitted from simplified payloads.
- Checksums and `AutoGeneratedIDs`/`XML2ACDB` bookkeeping are omitted.
- Module instance `IId` is omitted from readable subgraph and calibration
  objects, as specified by the mutable-ID readability exception.
- `TagInstance` grouping IDs are not emitted.
- `GraphInfo.xml` `SupportedKVList` is optional and is not emitted.
- Legacy `GraphInfo.xml` `SwitchList` and `SwitchID` elements are ignored and
  do not produce output files or fields.
- `CustomModulesInfo.xml` is not emitted as a standalone custom-module tree;
  its selected metadata is merged into the matching SPF definition instead.
- QWSP opaque blobs remain hex; they are not decoded.
- A dangling connection or hardware-acceleration module instance uses
  `InvalidIId_<IId>` instead of aborting, while the port and applicable scope
  fields are preserved.
- Missing DataPool payloads, required definitions, or orphan calibration/tag
  module instances remain fatal conversion errors.

The converter is a one-way XML-to-JSON transformation. This guide does not
define reverse conversion or JSON-to-XML round-tripping.
