# JSON Tree Mapper: Low-Level Design

**Status:** Implementation reference

This document explains how `JsonTreeWriter` turns `DownloadEntities` into the
JSON tree files, which collections contribute to each file, and how reverse
conversion reads those files back into `DownloadEntities`. It describes the
current implementation; the JSON output requirements remain the normative
contract for paths, fields, and production/debug differences.

Related references:

- [ACDB converter design](./acdb-convert-design.md)
- [JSON output requirements](../requirements/json-output-format-requirements.md)
- [JSON tree guide](../json-tree-guide.md)
- Implementation: `packages/core/src/application/file-operations/json-tree/json-tree-mapper.ts`
- `DownloadEntities`: `packages/core/src/application/ports/persistence/query-services/bulk-read/bulk-read-query-service.ts`

## 1. Call flow

```mermaid
flowchart TD
    subgraph Forward[Binary files to JSON tree]
      F1[convertForward] --> F2[UploadFileCommand]
      F2 --> F3[readAllEntitiesForFile]
      F3 --> F4[JsonTreeWriter.write]
      F4 --> F5[Map of graph, calibration, and header JSON]
      F5 --> F6[Add original workspace JSON documents]
      F6 --> F7[Publish tree directory]
    end

    subgraph Reverse[JSON tree to binary files]
      R1[convertReverse] --> R2[JsonTreeReader.read]
      R2 --> R3[JsonTreeEntityBuilder.build]
      R3 --> R4[ACDB and AWSP serializers]
      R4 --> R5[Upload and download through existing file workflow]
      R5 --> R6[Publish ACDB and AWSP or QWSP]
    end
```

`JsonTreeWriter.write(entities, debug)` is a pure mapper. It receives the
already-read `DownloadEntities` object and returns `Map<string, string>` where
each key is a relative output path and each value is JSON text. It does not
open files, query persistence, or parse workspace JSON.

`convertForward` adds these three original AWSP archive entries to the map
after the mapper returns. Their contents are copied unchanged; they are not
emitted by `JsonTreeWriter`:

- `workspace/definitions.json`
- `workspace/configuration.json`
- `workspace/ui-metadata.json`

On reverse conversion, `JsonTreeReader.read()` enumerates and parses the JSON
tree, `JsonTreeEntityBuilder.build()` validates and maps graph/calibration JSON
into `DownloadEntities`, and the existing serializers create the intermediate
binary pair. The CLI then sends that pair through the existing upload/download
workflow before publishing the final pair. The three workspace JSON documents
are retained separately and passed through to the archive writer.

## 2. `DownloadEntities` collections used by the writer

`DownloadEntities` is the result of
`BulkReadQueryService.readAllEntitiesForFile()`. The mapper uses the following
collections:

| Collection | Writer use |
|---|---|
| `headerMetadata` | `acdb_header.json` version, OEM, and codec information. |
| `subgraphData` | Subgraph files, modules, properties, local links, and source data for cross-subgraph link routing. |
| `usecaseData` | Usecase files, graph key/value strings, subgraph memberships, and declared subgraph pairs. |
| `containerData` | Container files and their properties. |
| `calibrationData` | SPF calibration parameter values grouped by subgraph and module instance. |
| `vcpmCalibrationData` | Inline `vcpmConfig` objects in subgraph files. |
| `tagDefinitions`, `tagKeys`, `tagData`, `taggedModules` | Tag names, TKV values, and tag-only module files under SPF calibration. |
| `driverCalibrationData` | Driver calibration files and their CKV instances. |
| `keyDefinitions` | Resolve natural key/value IDs to readable names for GKV, CKV, TKV, and filtered subsystem keys. |
| `spfModuleDefinitions` | Resolve module names, ports, parameter schemas, and persistent parameters. |
| `driverModuleDefinitions` | Resolve driver names and parameter schemas. |
| `vcpmModuleDefinitions` | Resolve VCPM module and parameter schemas. |
| `spfPropertyDefinitions` | Name and decode SPF subgraph/container properties. |
| `driverPropertyDefinitions` | Name and decode driver subgraph properties. |
| `uiUsecases` | Usecase aliases and names. |
| `uiSubgraphs` | Readable subgraph names. |
| `uiModules` | Module aliases and CalView UI persistence values. |
| `uiSubsystems` | Subsystem files, child references, and filtered keys. |
| `uiDataLinks` | Mark data links as EC links when their UI metadata identifies them as such. |

Other `DownloadEntities` members are not read directly by `JsonTreeWriter`.
The workspace definitions/configuration/UI JSON documents are copied from the
archive by the CLI, so definition catalogs and raw workspace metadata are not
reconstructed by this mapper.

## 3. Emitted file to entity mapping

The table describes the primary source collection and supporting lookups for
each output. “Definition lookup” means the mapper joins an entity's natural ID
to a definition to obtain a readable name, parameter structure, or port name.

| Emitted path | Primary source | Supporting collections and mapping |
|---|---|---|
| `graphData/subgraphs/<subgraph-name>.json` | One item in `subgraphData` | `uiSubgraphs` supplies a readable name; absent names fall back to the subgraph ID. Its `modules` are joined to `spfModuleDefinitions` for module type names and port names, then to `uiModules` for aliases. `properties` are joined to SPF or driver property definitions and decoded. Local `dataLinks` and `controlLinks` are emitted here. Cross-subgraph links are routed to pair/inter-usecase files instead. Matching `vcpmCalibrationData` is joined to `vcpmModuleDefinitions` and `keyDefinitions` and emitted inline as `vcpmConfig`. |
| `graphData/usecases/<usecase-name>.json` | One item in `usecaseData` | `uiUsecases` supplies the alias when the usecase has no direct alias. Key/value natural IDs become the `GKV` string through `keyDefinitions`. Subgraph IDs use the names selected while emitting subgraphs. Declared subgraph pairs become descriptors with relative refs to pair files. |
| `graphData/containers/<container-id>.json` | One item in `containerData` | Each property is joined to `spfPropertyDefinitions` and decoded using the definition's element structure. The container's hex natural ID is its file stem and `name`. |
| `graphData/subsystems/<subsystem-name>.json` | One item in `uiSubsystems` | UI subsystem children become named subgraph/subsystem references using the names resolved for those entities. `filteredKeyIds` are resolved through `keyDefinitions`. The subsystem ID is included only in debug mode. |
| `SPFCalibration/<subgraph-name>/<module-name>.json` | `calibrationData`, grouped by subgraph and module instance | Module instances are resolved through the named subgraph/module map and `spfModuleDefinitions`. CKV key/value IDs use `keyDefinitions`; parameter IDs use the module parameter definition and payload structure. `tagDefinitions`, `tagKeys`, and `tagData` contribute named TKV groups; `taggedModules` can create a tag-only module file. Matching `uiModules.ckvs` contributes `calViewUIData`. Module and instance IDs are debug-only. |
| `driverCalibration/<driver-module-name>.json` | `driverCalibrationData`, grouped by driver module natural ID | `driverModuleDefinitions` supplies the module and parameter names and payload structures. Each CKV becomes an `instances[]` entry; its key/value IDs are resolved using `keyDefinitions`. |
| `graphData/subgraphPairs/<source>-PAIRD-<destination>.json` | Cross-subgraph links from `subgraphData` | `usecaseData` provides subgraph membership and declared directed pairs. Only links belonging to a declared same-usecase pair are routed here. Endpoints use subgraph/module/port names resolved from `subgraphData` and `spfModuleDefinitions`. Data and control links are kept in separate arrays. |
| `graphData/interUsecaseLinks.json` | Cross-subgraph links from `subgraphData` marked inter-usecase | Usecase memberships in `usecaseData` determine source and destination usecases. Endpoints include the resolved owning subgraph. The file is emitted even when both link arrays are empty. |
| `acdb_header.json` | `headerMetadata` | Emits OEM info, ACDB version fields, and codec IDs/versions. Numeric header fields are serialized as strings. |
| `graphData/configuration/autogen_config.json` | `spfModuleDefinitions` | Emitted only in `--debug` mode. Its `persistParamIds` are the hex IDs of parameters marked persistent in module definitions. It is generated metadata, not a copy of `configurationData`. |

The number of files in the first six rows depends on the input data. For
example, no driver calibration groups means no `driverCalibration` files; a
subgraph with no VCPM record has no `vcpmConfig` field. Empty optional folders
are not created.

## 4. `JsonTreeWriter.write()` phases

The writer runs these phases in order:

1. **Prepare ordered inputs and lookup maps.** It keeps collection order unless
   source encounter-order metadata is present, then uses that metadata.
   `keyDefinitions` are indexed by natural ID.
2. **Resolve readable subgraph and module names.** UI metadata supplies
   subgraph/module aliases. Module definitions supply fallback type names and
   data/control port names. Collision handling is scoped to the corresponding
   output folder or subgraph.
3. **Emit each subgraph.** Properties are joined to their definitions and
   decoded. Local data/control links are mapped to named endpoints. VCPM data
   is assembled inline. The result is written to
   `graphData/subgraphs/<name>.json`.
4. **Emit usecases.** Usecase aliases, GKV key/value names, ordered subgraph
   membership, and pair descriptors are assembled into one file per usecase.
5. **Emit containers and subsystems.** Container properties are decoded;
   subsystem child and filtered-key IDs are mapped to readable names.
6. **Emit SPF and driver calibration.** Calibration records are grouped by
   module, parameter payloads are decoded from the matching definitions, and
   tag/CalView data is added to SPF files.
7. **Route cross-subgraph links.** `routeCrossSubgraphLinks()` divides links
   between same-usecase subgraph-pair files and `interUsecaseLinks.json`.
   It checks that link owners and usecase memberships can be resolved.
8. **Emit the ACDB header and debug configuration.** The header is always
   written; `autogen_config.json` is conditional on debug mode.

## 5. Payload and key/value conversions

### Payload values

SPF property, driver property, SPF calibration, VCPM, and driver calibration
values are binary `payload` fields in `DownloadEntities`. The writer calls
`simplifyPayload(payload, structure, debug)` with the corresponding property,
parameter, or element structure. It parses the binary value, recursively maps
elements into JSON values, and rejects missing/malformed definitions and
duplicate element names. In debug mode encoded values can retain `hex` and
`valueName`; production output omits those optional details.

Reverse conversion performs the inverse in `encodePayload(value, structure,
label)`: it maps JSON values against the definition's elements, then calls the
existing parameter serializer. This is why a payload issue should be checked
against both the emitted property/parameter name and its matching definition
structure.

### Key/value strings

`keyValueText()` maps natural key/value IDs to readable `Key:Value` pairs using
`keyDefinitions`. It is used for GKV, CKV, and TKV output. During reverse
conversion, `keyValuesFromText()` resolves those names back to IDs. A name that
does not exist in the workspace definitions is a conversion error.

## 6. Reverse mapper stages

`JsonTreeEntityBuilder.build(input)` reads these inputs into output collections:

| JSON input | Builder destination / action |
|---|---|
| `workspace/definitions.json` | Key, tag, module, property, and parameter definitions used by all subsequent lookups. |
| `workspace/ui-metadata.json` | UI usecase/subgraph/module identity and subsystem metadata. |
| `graphData/subgraphs/*.json` | `subgraphData`, including module instances, properties, and local links. |
| `graphData/usecases/*.json` | `usecaseData`, including GKV IDs, subgraph memberships, and subgraph-pair declarations. |
| `graphData/containers/*.json` | `containerData` and encoded properties. |
| `graphData/subgraphPairs/*.json`, `graphData/interUsecaseLinks.json` | Cross-subgraph link records and their declared usecase ownership. |
| `SPFCalibration/**/*.json` | `calibrationData`, `tagData`, `taggedModules`, and CalView persistence records. |
| `driverCalibration/*.json` | `driverCalibrationData`. |
| `acdb_header.json` | `headerMetadata`. |
| `graphData/configuration/autogen_config.json` | Not consumed by the current `JsonTreeEntityBuilder`; reverse conversion reconstructs serialized configuration through the normal serializer workflow. |

The builder's high-level order is: validate required workspace documents;
register IDs already present in the tree; read subgraphs and match module
definitions/instances; read usecases, graph links, and containers; read SPF,
driver, and VCPM calibration; then construct `DownloadEntities`. Existing IDs
are registered from UI metadata and debug-only IDs in subgraph and calibration
files. The generated `autogen_config.json` is not consumed by this builder.
The smaller `read*` methods handle each domain area. The builder does not query
the database; newly needed IDs are requested from its
`NaturalIdGenerationPort`.

## 7. Debugging checkpoints

Function traces are emitted around mapper methods and collection callbacks.
Start at `write` for binary-to-tree conversion or `build` for tree-to-binary
conversion, then follow the nested method name in the per-run converter log.
Trace parameter/result summaries are bounded for large arrays and binary data.

| Symptom | Check these inputs and trace points |
|---|---|
| Unexpected file name or duplicate name | `uiSubgraphs`, `uiModules`, `uiUsecases`, `uiSubsystems`; `sanitizeName`, `uniqueName`, and the writer's naming loops. |
| Module or port not resolved | `subgraphData.modules`, `spfModuleDefinitions.portGroups` / `staticControlPorts`; writer module-definition lookup or builder `resolveModuleDefinitionId`. |
| Property missing or payload decode fails | Property entity natural ID, matching SPF/driver property definition, structure, then `simplifyPayload` / `elementValue`. |
| Local link absent or endpoint wrong | `subgraphData.dataLinks` / `controlLinks`, source/destination subgraph IDs, module instance IDs, port IDs, and module port definitions; inspect `endpoint`. |
| Pair/inter-usecase link absent or rejected | `isInterGraph`, usecase subgraph memberships, declared `subgraphPairs`, then `routeCrossSubgraphLinks` and its owner/membership checks. |
| Calibration file or value absent | `calibrationData` grouping IDs, matching module definition/parameter, CKV key/value definitions, and `writeSpfCalibration`. Check tag source collections separately for tag-only output. |
| Driver calibration missing | `driverCalibrationData.naturalId`, matching `driverModuleDefinitions`, CKV values, and parameter definitions in `writeDriverCalibration`. |
| Reverse conversion rejects a name/ID | The failing document path and label from `document`, `records`, `requiredString`, `naturalId`, `keyValuesFromText`, or the relevant `read*` method. |

When debugging one output file, first identify its row in section 3. Then
compare the listed source entity IDs and definition IDs with the trace inputs;
the JSON filename alone may be based on a UI alias while the entity is keyed by
natural IDs.
