<!--
Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
SPDX-License-Identifier: BSD-3-Clause
-->

# ACDB Diff/Merge — DB Schema Changes and Examples

**Date:** 2026-11-29
**Status:** Draft for review
**Related:** [design.md](design.md) · `packages/infrastructure/persistence/src/persistence-typeorm-sqllite/entity-schema/`

## Summary of changes

| Change | Kind |
|---|---|
| `entity_customizations` | new table (file metadata, round-trips through .awsp) |
| `session_diff_applications` | new table (one row per DIFF_MERGE session that had a diff applied) |
| `idx_edit_actions_session_source_table` | new index on `edit_actions` |
| `ui-metadata.json` → `customizations[]` | new AWSP section |
| `ENTITY_NAMES` / fixed-order executor | add `TagKeyDefLink`, `Configuration`, `ArcDbFile` coverage |
| Existing entity tables | **no changes** (no `isReadonly` columns, no diff columns) |

Following the repo convention, schema changes regenerate the single `initial-create` migration.

---

## 1. `entity_customizations` (new)

Schema file: `entity-schema/usecase-data/entity-customization.schema.ts`. It follows the `entity_reviewed_at` pattern, but the key is a **natural key**, not a system id.

```sql
CREATE TABLE entity_customizations (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  file_system_id  INTEGER      NOT NULL REFERENCES files(system_id) ON DELETE CASCADE,
  entity_type     VARCHAR(40)  NOT NULL,   -- UseCase | Subgraph | SpfModule | Container | Subsystem | Ckv | Tkv
                                           -- | ModuleTagIdMap | DataLink | ControlLink | SpfModuleDefinition | KeyDefinition | TagDefinition
  natural_key     TEXT         NOT NULL,   -- canonical JSON of the anchor (sorted keys, sorted kv pairs, hex strings)
  scope           VARCHAR(12)  NOT NULL,   -- ENTITY | SUBTREE | CALIBRATION
  note            TEXT         NULL,
  created_at      VARCHAR(100) NOT NULL,
  updated_at      VARCHAR(100) NOT NULL
);
CREATE UNIQUE INDEX uk_entity_customizations ON entity_customizations (file_system_id, entity_type, natural_key, scope);
CREATE INDEX idx_entity_customizations_file ON entity_customizations (file_system_id);
```

```ts
export interface EntityCustomizationRow {
  id: number;
  fileSystemId: number;
  entityType: CustomizationEntityType;     // exported from @arc/core
  naturalKey: string;
  scope: 'ENTITY' | 'SUBTREE' | 'CALIBRATION';
  note: string | null;
  createdAt: string;
  updatedAt: string;
  file?: ArcDbFileRow;
}
```

### 1.1 Example rows (Target file `file_system_id = 3`)

| id | file_system_id | entity_type | natural_key | scope | note |
|---|---|---|---|---|---|
| 41 | 3 | Subgraph | `{"subgraphId":"0xB0000012"}` | SUBTREE | OEM EQ chain |
| 42 | 3 | SpfModule | `{"instanceId":"0x4011"}` | ENTITY | OEM limiter |
| 43 | 3 | Ckv | `{"instanceId":"0x4005","kv":[["0xA5000000","0xA5000001"]]}` | ENTITY | tuned gain |
| 44 | 3 | UseCase | `{"gkv":[["0xA2000000","0xA2000001"],["0xA3000000","0xA3000002"]]}` | SUBTREE | customer-only usecase |
| 45 | 3 | SpfModule | `{"instanceId":"0x4002"}` | CALIBRATION | keep all CKVs |
| 46 | 3 | DataLink | `{"dst":["0x4002",2],"src":["0x4001",1]}` | ENTITY | |
| 47 | 3 | SpfModuleDefinition | `{"mid":"0x10013D02","proc":1}` | ENTITY | OEM module |
| 48 | 3 | Container | `{"containerId":"0xE0000007"}` | ENTITY | |
| 49 | 3 | Tkv | `{"instanceId":"0x4001","kv":[["0xA6000000","0x1"]],"tagId":"0xC0000004"}` | ENTITY | |

Notes:
- `natural_key` is canonical: object keys sorted (`dst` before `src`), kv pairs sorted by key id, ids as upper-case hex strings. This makes the unique index meaningful.
- A row is valid even if its anchor does not resolve in the current file. It is reported as `CUSTOMIZATION_ORPHAN` and kept.
- Rows are written directly by `UpsertCustomizationsCommand` / `DeleteCustomizationsCommand`, not through edit_actions.

### 1.2 AWSP representation (`ui-metadata.json`)

The new top-level section is parsed on upload and serialized on download (`packages/core/src/application/file-operations/shared/awsp-serializers/v1/ui-metadata/`).

```json
{
  "usecases": [ "…existing…" ],
  "modules": [ "…existing…" ],
  "customizations": [
    { "entityType": "Subgraph",  "anchor": { "subgraphId": "0xB0000012" }, "scope": "SUBTREE", "note": "OEM EQ chain" },
    { "entityType": "SpfModule", "anchor": { "instanceId": "0x4011" },     "scope": "ENTITY" },
    { "entityType": "Ckv",       "anchor": { "instanceId": "0x4005", "kv": [["0xA5000000","0xA5000001"]] }, "scope": "ENTITY", "note": "tuned gain" },
    { "entityType": "UseCase",   "anchor": { "gkv": [["0xA2000000","0xA2000001"],["0xA3000000","0xA3000002"]] }, "scope": "SUBTREE" },
    { "entityType": "DataLink",  "anchor": { "src": ["0x4001", 1], "dst": ["0x4002", 2] }, "scope": "ENTITY" },
    { "entityType": "SpfModuleDefinition", "anchor": { "mid": "0x10013D02", "proc": 1 }, "scope": "ENTITY" }
  ]
}
```

A missing section means no marks. That keeps old .awsp files compatible.

---

## 2. `session_diff_applications` (new)

Schema file: `entity-schema/edit-session/session-diff-application.schema.ts`.

```sql
CREATE TABLE session_diff_applications (
  session_id             INTEGER      PRIMARY KEY REFERENCES project_sessions(session_id) ON DELETE CASCADE,
  mode                   VARCHAR(12)  NOT NULL,   -- TWO_WAY | THREE_WAY | PATCH
  reference_file_id      INTEGER      NULL,       -- files.system_id of Ref  (TWO_WAY, THREE_WAY)
  base_file_id           INTEGER      NULL,       -- files.system_id of Base (THREE_WAY)
  patch_sha256           VARCHAR(64)  NULL,       -- PATCH
  patch_format_version   VARCHAR(10)  NULL,       -- PATCH
  patch_blob             BLOB         NULL,       -- PATCH: stored so conflicts and fixes can be recomputed
  matcher_version        VARCHAR(20)  NOT NULL,
  default_change_status  VARCHAR(10)  NOT NULL,   -- STAGED | UNSTAGED
  stats_json             TEXT         NULL,       -- DiffStats + resolutions[] (KEEP/SKIP decisions)
  applied_at             VARCHAR(100) NOT NULL
);
```

Purpose:
- **REQ-TM-06 guard:** if a row exists, the session already had a diff applied, so `apply` / `apply-patch` returns 409 `DIFF_ALREADY_APPLIED`.
- **Inputs for recompute:** `GET diff-merge/conflicts` and fix handlers use these inputs.
- **Audit:** which inputs produced the DIFF_TOOL rows.

The row is deleted with its session (CASCADE).

### 2.1 Example rows

| session_id | mode | reference_file_id | base_file_id | patch_sha256 | matcher_version | default_change_status | stats_json (abridged) |
|---|---|---|---|---|---|---|---|
| 7 | TWO_WAY | 5 | NULL | NULL | 1.0.0 | UNSTAGED | `{"deltaItems":96,"protected":7,"resolutions":[]}` |
| 8 | THREE_WAY | 5 | 4 | NULL | 1.0.0 | UNSTAGED | `{"deltaItems":276,"conflicts":5,"resolutions":[{"deltaItemId":"di:77aa","optionKind":"KEEP_TARGET"}]}` |
| 9 | PATCH | NULL | NULL | `9f2c…e1` | 1.0.0 | UNSTAGED | `{"deltaItems":118,"conflicts":4,"resolutions":[]}` |

---

## 3. `edit_actions` index

```sql
CREATE INDEX idx_edit_actions_session_source_table ON edit_actions (session_id, source, target_table);
```

The change summary, the group expansion and the clean-session check (`SELECT 1 FROM edit_actions WHERE session_id = ? LIMIT 1`) use this index.

No new columns are added to `edit_actions`:

| Column | Diff usage |
|---|---|
| `source` | `DIFF_TOOL` for diff and fix rows; `MANUAL` for manual edits |
| `change_status` | `UNSTAGED` by default; `STAGED` for fixes, manual edits and when `changeStatus = STAGED` is requested |
| `linked_entity_group_id` | `dm:<sessionId>:<hash(anchorPath)>` for atomic groups |
| `aggregate_id` | the owning aggregate, following the existing repo conventions (module → module id, usecase membership → usecase id, link → link id) |

---

## 4. `edit_actions` examples for every case

Context:
- Target file `file_system_id = 3`, DIFF_MERGE session `7`.
- System ids are Target ids; new ones are pre-reserved through `IdGenerationPort`.
- `newValue` is the JSON after-state, as written by `PendingChangeWriter` (`writeCreate` payload, `writeDelta` delta, `{}` for deletes).
- Unless stated otherwise, `source = DIFF_TOOL` and `change_status = UNSTAGED`.

Column order in the tables below: `change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | linked_entity_group_id`.

### 4.1 Add usecase
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2001 | 9100 | UseCase | 9100 | CREATE | `$` | `{"alias":"Headset VoIP","aliasId":12,"type":"LINKED","orderedKeys":"[\"0xA2000000\",\"0xA3000000\"]","fileSystemId":3}` | dm:7:u9 |
| 2002 | 9100 | UsecaseGkvValues | 9101 | CREATE | `$` | `{"usecaseSystemId":9100,"valueDefSystemId":311}` | dm:7:u9 |
| 2003 | 9100 | UsecaseGkvValues | 9102 | CREATE | `$` | `{"usecaseSystemId":9100,"valueDefSystemId":342}` | dm:7:u9 |
| 2004 | 9100 | UseCaseSubgraph | 9104 | CREATE | `$` | `{"usecaseSystemId":9100,"subgraphSystemId":5003}` | dm:7:u9 |
| 2005 | 9100 | UseCaseSubgraph | 9105 | CREATE | `$` | `{"usecaseSystemId":9100,"subgraphSystemId":9200}` | dm:7:u9 |
| 2006 | 9100 | UseCaseSubgraphPair | 9106 | CREATE | `$` | `{"usecaseSystemId":9100,"sourceSubgraphSystemId":5003,"destSubgraphSystemId":9200}` | dm:7:u9 |
| 2007 | 9100 | UseCaseCategoryJoin | 9107 | CREATE | `$` | `{"usecaseSystemId":9100,"categorySystemId":120}` | dm:7:u9 |

Dependency: rows 2005 and 2006 require the Subgraph CREATE 9200 (§4.6).

### 4.2 Remove usecase
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2010 | 1311 | UseCase | 1311 | DELETE | `$` | `{}` | dm:7:-u3 |
| 2011 | 1311 | UsecaseGkvValues | 1312 | DELETE | `$` | `{}` | dm:7:-u3 |
| 2012 | 1311 | UseCaseSubgraph | 1320 | DELETE | `$` | `{}` | dm:7:-u3 |
| 2013 | 1311 | UseCaseSubgraphPair | 1330 | DELETE | `$` | `{}` | dm:7:-u3 |

In 2-way mode (D11) these rows are always UNSTAGED.

### 4.3 Update usecase fields (independent slots)
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2015 | 1234 | UseCase | 1234 | UPDATE | alias | `{"alias":"Speaker"}` | NULL |
| 2016 | 1234 | UseCase | 1234 | UPDATE | type | `{"type":"ISLAND"}` | NULL |
| 2017 | 1234 | UseCase | 1234 | UPDATE | orderedKeys | `{"orderedKeys":"[\"0xA2000000\",\"0xA3000000\"]"}` | NULL |

### 4.4 Usecase membership switch (1:N / N:1 case)
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2020 | 1234 | UseCaseSubgraph | 777 | DELETE | `$` | `{}` | dm:7:ms-1234-s5 |
| 2021 | 1234 | UseCaseSubgraph | 9120 | CREATE | `$` | `{"usecaseSystemId":1234,"subgraphSystemId":5011}` | dm:7:ms-1234-s5 |
| 2022 | 1234 | UseCaseSubgraphPair | 778 | DELETE | `$` | `{}` | dm:7:ms-1234-s5 |
| 2023 | 1234 | UseCaseSubgraphPair | 9121 | CREATE | `$` | `{"usecaseSystemId":1234,"sourceSubgraphSystemId":5003,"destSubgraphSystemId":5011}` | dm:7:ms-1234-s5 |

### 4.5 Add / remove subgraph pair only
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2025 | 1234 | UseCaseSubgraphPair | 9125 | CREATE | `$` | `{"usecaseSystemId":1234,"sourceSubgraphSystemId":5003,"destSubgraphSystemId":5011}` | NULL |
| 2026 | 1234 | UseCaseSubgraphPair | 779 | DELETE | `$` | `{}` | NULL |

### 4.6 Add subgraph — Reference natural id is free (D12)
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2030 | 9200 | Subgraph | 9200 | CREATE | `$` | `{"subgraphId":2952790065,"name":"Voice_Tx_AEC","isImported":false,"fileSystemId":3}` | dm:7:s7 |
| 2031 | 9200 | SubgraphPropertyData | 9201 | CREATE | `$` | `{"subgraphSystemId":9200,"propertyDefSystemId":610,"payload":"<bytes>"}` | dm:7:s7 |
| 2032 | 9200 | Sgkv | 9202 | CREATE | `$` | `{"subgraphSystemId":9200}` | dm:7:s7 |
| 2033 | 9200 | SgkvValues | 9203 | CREATE | `$` | `{"sgkvSystemId":9202,"valueDefSystemId":355}` | dm:7:s7 |

`subgraphId` 2952790065 = `0xB0000031`, the same id as in Reference.

### 4.7 Add subgraph — id collides
Same rows as §4.6, but `{"subgraphId":2952790084, …}` (`0xB0000044`, allocated by `NaturalIdRegistry`). The response also contains an info issue `NATURAL_ID_REASSIGNED {from:"0xB0000031", to:"0xB0000044"}`.

### 4.8 Delete subgraph
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2035 | 5040 | Subgraph | 5040 | DELETE | `$` | `{}` | dm:7:-s4 |
| 2036 | 5040 | SubgraphPropertyData | 641 | DELETE | `$` | `{}` | dm:7:-s4 |
| 2037 | 8850 | SpfModule | 8850 | DELETE | `$` | `{}` | dm:7:-m50 |
| 2038 | 8850 | Node | 8850 | DELETE | `$` | `{}` | dm:7:-m50 |
| 2039 | 7300 | DataLink | 7300 | DELETE | `$` | `{}` | dm:7:-l7300 |

The subgraph delete requires the module and link deletes (dependency closure).

### 4.9 Subgraph rename / property payload
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2040 | 5003 | Subgraph | 5003 | UPDATE | name | `{"name":"Playback_Stream_v2"}` | NULL |
| 2041 | 5003 | SubgraphPropertyData | 640 | UPDATE | payload | `{"payload":"<bytes>"}` | NULL |

### 4.10 Add module
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2050 | 9300 | Node | 9300 | CREATE | `$` | `{"type":"module","fileSystemId":3}` | dm:7:m20 |
| 2051 | 9300 | SpfModule | 9300 | CREATE | `$` | `{"instanceId":16416,"alias":"MFC","subgraphSystemId":5003,"containerSystemId":6001,"definitionSystemId":7700,"heapId":null}` | dm:7:m20 |
| 2052 | 9300 | DataPort | 9301 | CREATE | `$` | `{"nodeSystemId":9300,"dataPortId":1,"portIoType":"OUTPUT","isStatic":true}` | dm:7:m20 |
| 2053 | 9300 | DataPort | 9302 | CREATE | `$` | `{"nodeSystemId":9300,"dataPortId":2,"portIoType":"INPUT","isStatic":true}` | dm:7:m20 |
| 2054 | 9300 | ControlPort | 9303 | CREATE | `$` | `{"nodeSystemId":9300,"controlPortId":1}` | dm:7:m20 |
| 2055 | 9300 | SpfModulePropertiesData | 9304 | CREATE | `$` | `{"spfModuleSystemId":9300,"propertyDefSystemId":7711,"payload":"<bytes>"}` | dm:7:m20 |
| 2056 | 9300 | Ckv | 9305 | CREATE | `$` | `{"spfModuleSystemId":9300,"uiPersistence":null}` | dm:7:m20 |
| 2057 | 9300 | CkvParameterPayload | 9306 | CREATE | `$` | `{"ckvSystemId":9305,"parameterSystemId":7712,"payload":"<bytes>"}` | dm:7:m20 |

`instanceId` 16416 = `0x4020` (the Reference id, free in Target per D12). The default CKV (empty kv set) is part of the module group.

### 4.11 Delete module
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2060 | 8802 | SpfModule | 8802 | DELETE | `$` | `{}` | dm:7:-m2 |
| 2061 | 8802 | Node | 8802 | DELETE | `$` | `{}` | dm:7:-m2 |
| 2062 | 8802 | DataPort | 8803 | DELETE | `$` | `{}` | dm:7:-m2 |
| 2063 | 7101 | DataLink | 7101 | DELETE | `$` | `{}` | dm:7:-l7101 |
| 2064 | 7101 | SubsystemDataLink | 7102 | DELETE | `$` | `{}` | dm:7:-l7101 |

Staging 2060 expands to group `dm:7:-m2` plus the link group `dm:7:-l7101` (DELETE requires referrer DELETEs).

### 4.12 Replace module (definition changed at the same position)
All delete rows of §4.11 and all create rows of §4.10 share **one** group `dm:7:rep-m3`. Link rows re-pointing to the new ports are in the same group.

### 4.13 Module alias / container / heap
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2065 | 8801 | SpfModule | 8801 | UPDATE | alias | `{"alias":"WR_EP"}` | NULL |
| 2066 | 8802 | SpfModule | 8802 | UPDATE | containerSystemId | `{"containerSystemId":6002}` | NULL |
| 2067 | 8802 | SpfModule | 8802 | UPDATE | heapId | `{"heapId":2}` | NULL |

### 4.14 Add data link
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2070 | 9400 | DataLink | 9400 | CREATE | `$` | `{"sourceNodeSystemId":8801,"destinationNodeSystemId":9300,"sourcePortSystemId":8811,"destinationPortSystemId":9302,"linkType":"NORMAL","sourceSubgraphSystemId":5003,"destSubgraphSystemId":5003,"fileSystemId":3}` | dm:7:l9400 |
| 2071 | 9400 | SubsystemDataLink | 9401 | CREATE | `$` | `{"dataLinkSystemId":9400,"subsystemSystemId":6500}` | dm:7:l9400 |

Requires `dm:7:m20` (§4.10). The subsystem link row is recomputed from subsystem membership.

### 4.15 Delete data link / control link
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2075 | 7101 | DataLink | 7101 | DELETE | `$` | `{}` | dm:7:-l7101 |
| 2076 | 7101 | SubsystemDataLink | 7102 | DELETE | `$` | `{}` | dm:7:-l7101 |
| 2077 | 7201 | ControlLink | 7201 | DELETE | `$` | `{}` | dm:7:-cl7201 |
| 2078 | 7201 | SubsystemControlLink | 7202 | DELETE | `$` | `{}` | dm:7:-cl7201 |

### 4.16 Control link add / intents / link field update
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2080 | 9410 | ControlLink | 9410 | CREATE | `$` | `{"peerNodeASystemId":8801,"peerNodeBSystemId":8804,"nodeAPortSystemId":8812,"nodeBPortSystemId":8815,"heapId":0,"linkType":"NORMAL","fileSystemId":3}` | dm:7:cl9410 |
| 2081 | 9410 | Intent | 9411 | CREATE | `$` | `{"controlLinkSystemId":9410,"intentDefSystemId":7801}` | dm:7:cl9410 |
| 2082 | 7200 | Intent | 7205 | DELETE | `$` | `{}` | NULL |
| 2083 | 7300 | DataLink | 7300 | UPDATE | linkType | `{"linkType":"EC"}` | NULL |

### 4.17 Container add / property
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2085 | 9500 | Container | 9500 | CREATE | `$` | `{"containerId":3758096393,"fileSystemId":3}` | dm:7:c9 |
| 2086 | 9500 | ContainerPropertyData | 9501 | CREATE | `$` | `{"containerSystemId":9500,"propertyDefSystemId":620,"payload":"<bytes>"}` | dm:7:c9 |
| 2087 | 6001 | ContainerPropertyData | 630 | UPDATE | payload | `{"payload":"<bytes>"}` | NULL |

### 4.18 Subsystem add / update
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2088 | 9510 | Node | 9510 | CREATE | `$` | `{"type":"subsystem","fileSystemId":3}` | dm:7:ss2 |
| 2089 | 9510 | Subsystem | 9510 | CREATE | `$` | `{"subsystemId":4026531842,"name":"ADSP","parentSystemId":null}` | dm:7:ss2 |
| 2090 | 9510 | SubsystemFilteredKey | 9511 | CREATE | `$` | `{"subsystemSystemId":9510,"keyDefSystemId":300}` | dm:7:ss2 |
| 2091 | 6500 | Subsystem | 6500 | UPDATE | name | `{"name":"MDSP_v2"}` | NULL |

### 4.19 Add / delete CKV
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2092 | 8802 | Ckv | 9520 | CREATE | `$` | `{"spfModuleSystemId":8802,"uiPersistence":null}` | dm:7:ckv-8802-a3 |
| 2093 | 8802 | CkvValues | 9521 | CREATE | `$` | `{"ckvSystemId":9520,"valueDefSystemId":322}` | dm:7:ckv-8802-a3 |
| 2094 | 8802 | CkvParameterPayload | 9522 | CREATE | `$` | `{"ckvSystemId":9520,"parameterSystemId":7712,"payload":"<bytes>"}` | dm:7:ckv-8802-a3 |
| 2095 | 8802 | Ckv | 4400 | DELETE | `$` | `{}` | dm:7:-ckv-4400 |
| 2096 | 8802 | CkvValues | 4401 | DELETE | `$` | `{}` | dm:7:-ckv-4400 |
| 2097 | 8802 | CkvParameterPayload | 4402 | DELETE | `$` | `{}` | dm:7:-ckv-4400 |

### 4.20 Update CKV payload / uiPersistence
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2098 | 8802 | CkvParameterPayload | 4410 | UPDATE | payload | `{"payload":"<bytes>"}` | NULL |
| 2099 | 8802 | Ckv | 4405 | UPDATE | uiPersistence | `{"uiPersistence":"<json>"}` | NULL |

### 4.21 Tag / TKV
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2100 | 8801 | ModuleTagIdMap | 9530 | CREATE | `$` | `{"spfModuleSystemId":8801,"tagDefinitionSystemId":780}` | dm:7:tag-8801-c4 |
| 2101 | 8801 | Tkv | 9531 | CREATE | `$` | `{"moduleTagSystemId":9530}` | dm:7:tag-8801-c4 |
| 2102 | 8801 | TkvValues | 9532 | CREATE | `$` | `{"tkvSystemId":9531,"valueDefSystemId":360}` | dm:7:tag-8801-c4 |
| 2103 | 8801 | TkvParameterPayload | 9533 | CREATE | `$` | `{"tkvSystemId":9531,"parameterSystemId":7720,"payload":"<bytes>"}` | dm:7:tag-8801-c4 |
| 2104 | 8801 | TkvParameterPayload | 4500 | UPDATE | payload | `{"payload":"<bytes>"}` | NULL |

### 4.22 VCPM
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2105 | 5003 | VcpmInstance | 9540 | CREATE | `$` | `{"subgraphSystemId":5003,"vcpmDefinitionSystemId":7900}` | dm:7:vcpm-5003-4a |
| 2106 | 5003 | VcpmCkv | 9541 | CREATE | `$` | `{"vcpmInstanceSystemId":9540}` | dm:7:vcpm-5003-4a |
| 2107 | 5003 | VcpmParameterPayload | 9542 | CREATE | `$` | `{"vcpmCkvSystemId":9541,"parameterSystemId":7910,"payload":"<bytes>"}` | dm:7:vcpm-5003-4a |
| 2108 | 5003 | VcpmParameterPayload | 4600 | UPDATE | payload | `{"payload":"<bytes>"}` | NULL |

### 4.23 Driver module / DKV
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2110 | 9550 | DriverModule | 9550 | CREATE | `$` | `{"definitionSystemId":7950,"fileSystemId":3}` | dm:7:drv-10001 |
| 2111 | 9550 | Dkv | 9551 | CREATE | `$` | `{"driverModuleSystemId":9550}` | dm:7:drv-10001 |
| 2112 | 9550 | DkvParameterPayload | 9552 | CREATE | `$` | `{"dkvSystemId":9551,"parameterSystemId":7951,"payload":"<bytes>"}` | dm:7:drv-10001 |
| 2113 | 6600 | DkvParameterPayload | 4700 | UPDATE | payload | `{"payload":"<bytes>"}` | NULL |

### 4.24 Import module definition
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2120 | 7700 | SpfModuleDefinition | 7700 | CREATE | `$` | `{"moduleDefinitionId":117444609,"name":"AEC","displayName":"Echo Canceller","fileSystemId":3}` | dm:7:def-07001001-1 |
| 2121 | 7700 | ModuleDefinitionProcessorLink | 7701 | CREATE | `$` | `{"moduleDefinitionSystemId":7700,"processorSystemId":90}` | dm:7:def-07001001-1 |
| 2122 | 7700 | SpfModuleParameterDefinition | 7712 | CREATE | `$` | `{"moduleDefinitionSystemId":7700,"parameterId":134221825,"name":"ENABLE","maxSize":4,"elementsStructure":"<json>"}` | dm:7:def-07001001-1 |
| 2123 | 7700 | DataPortDefinition | 7713 | CREATE | `$` | `{"moduleDefinitionSystemId":7700,"portId":1,"ioType":"OUTPUT"}` | dm:7:def-07001001-1 |
| 2124 | 7700 | StaticControlPortDefinition | 7714 | CREATE | `$` | `{"moduleDefinitionSystemId":7700,"portId":1}` | dm:7:def-07001001-1 |
| 2125 | 7700 | ModuleAttribute | 7715 | CREATE | `$` | `{"moduleDefinitionSystemId":7700,"name":"…","value":"…"}` | dm:7:def-07001001-1 |
| 2126 | 7700 | ModuleDefinitionContainerTypeLink | 7716 | CREATE | `$` | `{"moduleDefinitionSystemId":7700,"containerTypeSystemId":95}` | dm:7:def-07001001-1 |

Every module CREATE that uses this definition `requires` the group.

### 4.25 Update definition
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2130 | 7600 | SpfModuleDefinition | 7600 | UPDATE | displayName | `{"displayName":"Shared-mem Writer"}` | NULL |
| 2131 | 7600 | SpfModuleParameterDefinition | 7650 | UPDATE | elementsStructure | `{"elementsStructure":"<json>"}` | NULL |

Payload UPDATEs on parameter 7650 require row 2131 (dependency closure).

### 4.26 Key / value / tag definitions
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2135 | 300 | ValueDefinition | 9560 | CREATE | `$` | `{"valueId":3,"keysSystemId":300,"name":"VOL_STEP_3"}` | NULL |
| 2136 | 9570 | KeyDefinition | 9570 | CREATE | `$` | `{"keyId":2818572288,"name":"NEW_KEY","isCalibrationKey":true,"fileSystemId":3}` | dm:7:key-a8 |
| 2137 | 9570 | ValueDefinition | 9571 | CREATE | `$` | `{"valueId":1,"keysSystemId":9570,"name":"ON"}` | dm:7:key-a8 |
| 2138 | 9580 | TagDefinition | 9580 | CREATE | `$` | `{"tagId":3221225481,"name":"TAG_X","fileSystemId":3}` | dm:7:tag-c9 |
| 2139 | 9580 | TagKeyDefLink | 9581 | CREATE | `$` | `{"tagDefinitionSystemId":9580,"keyDefSystemId":340}` | dm:7:tag-c9 |

### 4.27 Module property data
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2140 | 8801 | SpfModulePropertiesData | 4800 | UPDATE | payload | `{"payload":"<bytes>"}` | NULL |

### 4.28 File level
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | group |
|---|---|---|---|---|---|---|---|
| 2145 | 3 | ArcDbFile | 3 | UPDATE | uiSwitchesJson | `{"uiSwitchesJson":"<json>"}` | NULL |
| 2146 | 10 | Configuration | 10 | UPDATE | `<column>` | `{"<column>":"…"}` | NULL |
| 2147 | 7600 | ModuleManagerData | 7690 | UPDATE | `<column>` | `{"<column>":"…"}` | NULL |

### 4.29 2-way delete of a Target-only entity (D11)
This is any DELETE above (for example §4.2 or §4.11), always with `change_status = UNSTAGED`. It needs `changeStatus` on `WriteDeleteSpec`; see design.md §11 P2.

### 4.30 Conflict resolved through apply-fix (TAKE_REFERENCE)
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | source | change_status |
|---|---|---|---|---|---|---|---|---|
| 2201 | 8802 | CkvParameterPayload | 4410 | UPDATE | payload | `{"payload":"<Ref bytes>"}` | DIFF_TOOL | **STAGED** |

KEEP_TARGET writes no row; the decision is recorded in `session_diff_applications.stats_json.resolutions[]`.

### 4.31 Protected item overridden (OVERRIDE_PROTECTION)
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | source | change_status |
|---|---|---|---|---|---|---|---|---|
| 2205 | 8812 | SpfModule | 8812 | DELETE | `$` | `{}` | DIFF_TOOL | STAGED |

The rest of the module delete group follows (Node, ports, links).

### 4.32 Manual edit during the merge
| change_id | aggregate_id | target_table | target_system_id | operation | field_path | new_value | source | change_status |
|---|---|---|---|---|---|---|---|---|
| 2210 | 8801 | SpfModule | 8801 | UPDATE | alias | `{"alias":"WR_EP_OEM"}` | MANUAL | STAGED |

A manual edit of a slot that a DIFF_TOOL row already holds replaces that slot. It keeps the existing status (REQ-TM-03) and becomes `MANUAL`.

---

## 5. Executor coverage additions

`fixed-order-executor.ts` must handle these tables, which have no apply step today:

| Table | Order position | Notes |
|---|---|---|
| TagKeyDefLink | after TagDefinition and KeyDefinition | CREATE/DELETE |
| Configuration | first (file level) | UPDATE of allow-listed columns |
| ArcDbFile | first (file level) | UPDATE of allow-listed fields only (`uiSwitchesJson`, version info) |

`EntityReviewedAt` and `entity_customizations` are not applied through the executor; they are file metadata written directly.
