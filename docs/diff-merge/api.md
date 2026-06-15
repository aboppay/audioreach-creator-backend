<!--
Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
SPDX-License-Identifier: BSD-3-Clause
-->

# ACDB Diff/Merge — API

**Date:** 2026-11-29
**Status:** Draft for review
**Requirements / design:** [requirements.md](requirements.md) · [design.md](design.md)

All paths are under `/arc-api/v1/projects`. All endpoints require the JWT bearer token, like every other non-public controller. Responses use the standard `ApiResult` envelope (`{ "success": true, "data": … }`). For brevity, the examples below show only `data`. Hex natural ids are strings (`"0xA2000000"`). System ids are numbers.

---

## 1. Catalogue

| # | Method & path | Session | New? | Purpose |
|---|---|---|---|---|
| 1 | `POST /offline/upload-files` | – | existing | Upload Base / Reference / Target (each = .acdb + .awsp). Parses `customizations` from the .awsp. |
| 2 | `GET /:projectId/customizations` | none | new | List customization marks (natural anchor + resolved system id) |
| 3 | `PUT /:projectId/customizations` | none | new | Bulk upsert marks |
| 4 | `DELETE /:projectId/customizations` | none | new | Bulk delete marks |
| 5 | `POST /:projectId/start-session` | – | existing | `{mode: "DIFF_MERGE"}` on Target |
| 6 | `POST /:projectId/diff-merge/compare` | none | new | Compare only (2-way / 3-way). No writes. |
| 7 | `POST /:projectId/diff-merge/apply` | DIFF_MERGE, clean | new | Run 2-way / 3-way, write DIFF_TOOL edit_actions |
| 8 | `POST /:projectId/diff-merge/create-patch` | none | new | `:projectId` = Base; returns `.arcpatch` |
| 9 | `POST /:projectId/diff-merge/inspect-patch` | none | new | Validate a patch and preview it on `:projectId` |
| 10 | `POST /:projectId/diff-merge/apply-patch` | DIFF_MERGE, clean | new | Apply a patch onto Target |
| 11 | `GET /:projectId/diff-merge/changes` | DIFF_MERGE | new | Hierarchical change summary |
| 12 | `GET /:projectId/diff-merge/conflicts` | DIFF_MERGE | new | Unresolved conflicts / warnings (recomputed) |
| 13 | `POST /:projectId/diff-merge/stage` | DIFF_MERGE | new | Stage by changeIds / groups / aggregates with dependency closure |
| 14 | `POST /:projectId/diff-merge/unstage` | DIFF_MERGE | new | Unstage, with reverse-dependency closure |
| 15 | `POST /:projectId/apply-fix` | DIFF_MERGE | existing | Resolve a conflict (`commandType: "ResolveDiffConflictCommand"`) |
| 16 | Designer write APIs | DIFF_MERGE | existing | Manual edits during the merge (MANUAL, STAGED) |
| 17 | Entity GETs with `?includeDiff=true` | any | existing (REQ-VD) | Per-entity before/after for the canvas |
| 18 | `POST /:projectId/commit-changes` | DIFF_MERGE | existing | Apply STAGED rows to Target |
| 19 | `POST /:projectId/discard-changes` | DIFF_MERGE | existing | Drop all pending rows |
| 20 | `POST /:projectId/end-session` | DIFF_MERGE | existing | End the session; UNSTAGED rows are discarded |
| 21 | `GET /:projectId/download-files` | – | existing | Merged .acdb + .awsp (customizations included) |

### 1.1 Error codes

| HTTP | code | When |
|---|---|---|
| 400 | `INVALID_REQUEST` | schema validation failed |
| 400 | `PATCH_INVALID` | bad gzip/JSON, unknown `format`, blob hash mismatch |
| 400 | `PATCH_VERSION_UNSUPPORTED` | major `formatVersion` or `matcherVersion` not supported |
| 404 | `PROJECT_NOT_FOUND` | reference / base project id unknown |
| 409 | `NO_ACTIVE_SESSION` / `WRONG_SESSION_MODE` | apply without a DIFF_MERGE session |
| 409 | `SESSION_NOT_CLEAN` | the session already has edit_actions (D10) |
| 409 | `DIFF_ALREADY_APPLIED` | a diff was already applied to this session (REQ-TM-06) |
| 409 | `STALE_FIX` | fix preconditions no longer hold |
| 403 | `FIX_SIGNATURE_INVALID` | fix descriptor tampered with |
| 422 | `ATOMIC_GROUP_PARTIAL` | stage/unstage selected only part of an atomic group |
| 422 | `CUSTOMIZATION_ANCHOR_INVALID` | anchor does not have the fields required for its `entityType` |

### 1.2 Sync vs async
`compare`, `apply`, `create-patch` and `apply-patch` run synchronously in v1. With ~1500 usecases the target is under 60 s. If measurements exceed the HTTP timeout, the same endpoints get `?async=true`, which returns `202 {jobId}`, plus `GET /:projectId/diff-merge/jobs/:jobId`. The request and response bodies stay the same.

---

## 2. Schemas

### 2.1 Shared types
```ts
type Mode = "TWO_WAY" | "THREE_WAY";
type ChangeStatus = "STAGED" | "UNSTAGED";
type HexId = string;                        // "0xA2000000"
type Gkv = [HexId, HexId][];                // sorted (key_id, value_id) pairs

type CustomizationAnchor =                  // natural ids only
  | { gkv: Gkv }                                            // UseCase
  | { subgraphId: HexId }                                   // Subgraph
  | { instanceId: HexId }                                   // SpfModule
  | { containerId: HexId }                                  // Container
  | { subsystemId: HexId }                                  // Subsystem
  | { instanceId: HexId; kv: Gkv }                          // Ckv (kv [] = default CKV)
  | { instanceId: HexId; tagId: HexId; kv?: Gkv }           // Tkv / ModuleTagIdMap
  | { src: [HexId, number]; dst: [HexId, number] }          // DataLink (instance id, port id)
  | { a: [HexId, HexId]; b: [HexId, HexId] }                // ControlLink
  | { mid: HexId; proc: number };                           // SpfModuleDefinition

interface Issue {                            // IssueFact rendered by IssueRenderer
  issueId: string;
  code: string;                              // see design.md §8.1
  severity: "ERROR" | "WARNING" | "INFO";
  message: string;
  deltaItemId?: string;
  entities: { side: "BASE" | "REFERENCE" | "TARGET"; entityType: string; systemId?: number; label: string }[];
  context?: Record<string, unknown>;         // base/ref/target value hashes, candidates, …
  fixOptions: FixOption[];
}
interface FixOption {
  id: string; kind: string; label: string;
  commandType: "ResolveDiffConflictCommand";
  commandPayload: FixDescriptor;             // opaque to the client; see design.md §8.3
  requiredClientInputs: { name: string; type: "systemId" | "string" | "deltaItemId"; candidates?: unknown[] }[];
}

interface ChangeNode {
  nodeId: string;
  entityType: string; label: string; systemId?: number;
  operation: "CREATE" | "UPDATE" | "DELETE" | "REPLACE" | "NONE";
  status: "STAGED" | "UNSTAGED" | "MIXED";
  source: "DIFF_TOOL" | "MANUAL";
  changeIds: number[]; rollupChangeIds: number[];
  linkedEntityGroupId?: string; selectable: "CHANGE" | "GROUP" | "READ_ONLY";
  requires: number[];                        // change ids this node depends on
  fields?: { fieldName: string; oldValue: unknown; newValue: unknown }[];   // payload → {len, hash}
  issueIds: string[];
  children: ChangeNode[];
}

interface DiffStats {
  deltaItems: number; emittedRows: number; changeUnits: number;
  alreadyApplied: number; protected: number; conflicts: number; warnings: number; infos: number;
  matching: { usecasesMatched: number; usecasesAdded: number; usecasesRemoved: number;
              subgraphsMatched: number; lowConfidence: number; ambiguous: number };
  durationMs: number;
}
```

### 2.2 Endpoint bodies

| Endpoint | Request | Response `data` |
|---|---|---|
| `GET customizations` | `?entityType=` (optional) | `{ items: CustomizationDto[] }` |
| `PUT customizations` | `{ items: { entityType, anchor, scope, note? }[] }` | `{ items: CustomizationDto[] }`; `CustomizationDto = {id, entityType, anchor, scope, note, resolvedSystemId: number \| null, label}` |
| `DELETE customizations` | `{ ids: number[] }` | `{ deleted: number }` |
| `compare` | `{ mode, referenceProjectId, baseProjectId?, depth?: "USECASE"\|"SUBGRAPH"\|"FULL", includeMatching?: boolean }` | `{ stats, deltaTree: DeltaNode[], issues: Issue[], matching?: MatchingReport }` |
| `apply` | `{ mode, referenceProjectId, baseProjectId?, changeStatus?: ChangeStatus = "UNSTAGED" }` | `{ stats, changeSummary: {nodes: ChangeNode[]}, issues: Issue[] }` |
| `create-patch` | `{ referenceProjectId, description?, selection?: { include?: string[], exclude?: string[] } }` | `application/gzip` file, `Content-Disposition: attachment; filename="<name>.arcpatch"` |
| `inspect-patch` | multipart `file` | `{ patch: PatchHeader, stats, deltaTree, issues }` |
| `apply-patch` | multipart `file`, `changeStatus?` | same as `apply` |
| `changes` | `?status=STAGED\|UNSTAGED`, `?entityType=`, `?depth=` | `{ changeSummary: {nodes}, totals: {staged, unstaged, manual} }` |
| `conflicts` | `?severity=` | `{ issues: Issue[] }` |
| `stage` / `unstage` | `{ by: "changeIds"\|"linkedEntityGroupIds"\|"aggregateIds", ids: (number\|string)[] }` | `{ affectedChangeIds: number[], expandedByDependency: {changeId, reason}[], changeSummary }` |
| `apply-fix` | `{ commandType: "ResolveDiffConflictCommand", commandPayload: FixDescriptor & { clientInputs? } }` | `{ writtenChangeIds: number[], changeStatus: "STAGED", resolvedIssueIds: string[] }` |

`DeltaNode` has the same shape as `ChangeNode`, except that it has `deltaItemId` instead of change ids and no status. A compare does not write rows.

Selection ids for `create-patch` are `deltaItemId`s taken from a previous `compare` response on the same Base/Ref (`di:…`). A usecase-level or subgraph-level id selects the whole subtree. The selection is closed over dependencies, and the response header `X-Arc-Patch-Expanded: <n>` reports how many items were added by that closure.

---

## 3. End-to-end example — Two-way

**Scenario:** the customer file (T) should take vendor release v2.1 (R), while keeping an OEM EQ subgraph and one tuned gain.

```http
POST /arc-api/v1/projects/offline/upload-files        (multipart acdbFile, workspaceFile)   → data.projectId = "T"
POST /arc-api/v1/projects/offline/upload-files        (vendor v2.1)                         → data.projectId = "R"
```

**Mark customizations** (skip this step if the .awsp already has them):
```http
PUT /arc-api/v1/projects/T/customizations
{
  "items": [
    { "entityType": "Subgraph", "anchor": { "subgraphId": "0xB0000012" }, "scope": "SUBTREE", "note": "OEM EQ chain" },
    { "entityType": "Ckv", "anchor": { "instanceId": "0x4005", "kv": [["0xA5000000", "0xA5000001"]] }, "scope": "ENTITY", "note": "tuned gain" }
  ]
}
```
```json
{ "items": [
  { "id": 41, "entityType": "Subgraph", "anchor": { "subgraphId": "0xB0000012" }, "scope": "SUBTREE",
    "note": "OEM EQ chain", "resolvedSystemId": 50331651, "label": "OEM_EQ (0xB0000012)" },
  { "id": 43, "entityType": "Ckv", "anchor": { "instanceId": "0x4005", "kv": [["0xA5000000", "0xA5000001"]] }, "scope": "ENTITY",
    "note": "tuned gain", "resolvedSystemId": 67108867, "label": "Vol_Ctrl (0x4005) @ {VOLUME=STEP_1}" } ] }
```

**Optional preview** (no session needed):
```http
POST /arc-api/v1/projects/T/diff-merge/compare
{ "mode": "TWO_WAY", "referenceProjectId": "R", "depth": "SUBGRAPH" }
```
```json
{ "stats": { "deltaItems": 96, "protected": 7, "conflicts": 0, "warnings": 3, "...": "..." },
  "deltaTree": [
    { "deltaItemId": "di:uc:a1f0", "entityType": "UseCase", "label": "{DEVICE=SPEAKER, STREAM=PLAYBACK}", "operation": "UPDATE",
      "children": [ { "deltaItemId": "di:sg:77c2", "entityType": "Subgraph", "label": "Playback_Stream (0xB0000001)", "operation": "UPDATE", "children": [] } ] } ],
  "issues": [ "…" ] }
```

**Start the session and apply:**
```http
POST /arc-api/v1/projects/T/start-session
{ "mode": "DIFF_MERGE" }
```
```json
{ "projectId": "T", "sessionMode": "DIFF_MERGE", "summary": "Session started" }
```
```http
POST /arc-api/v1/projects/T/diff-merge/apply
{ "mode": "TWO_WAY", "referenceProjectId": "R", "changeStatus": "UNSTAGED" }
```
```json
{
  "stats": { "deltaItems": 96, "emittedRows": 412, "changeUnits": 88, "alreadyApplied": 0, "protected": 7,
             "conflicts": 0, "warnings": 3, "infos": 9,
             "matching": { "usecasesMatched": 1480, "usecasesAdded": 4, "usecasesRemoved": 1, "subgraphsMatched": 2210, "lowConfidence": 2, "ambiguous": 0 },
             "durationMs": 21430 },
  "changeSummary": { "nodes": [
    { "nodeId": "n1", "entityType": "UseCase", "label": "{DEVICE=SPEAKER, STREAM=PLAYBACK}", "systemId": 1234,
      "operation": "UPDATE", "status": "UNSTAGED", "source": "DIFF_TOOL", "changeIds": [], "rollupChangeIds": [901, 902, 903, 910, 911],
      "selectable": "READ_ONLY", "requires": [], "issueIds": [],
      "children": [
        { "nodeId": "n2", "entityType": "Subgraph", "label": "Playback_Stream (0xB0000001)", "systemId": 5003,
          "operation": "UPDATE", "status": "UNSTAGED", "rollupChangeIds": [901, 902, 903, 910, 911], "selectable": "READ_ONLY",
          "children": [
            { "nodeId": "n3", "entityType": "SpfModule", "label": "MFC (0x4020)", "operation": "CREATE", "status": "UNSTAGED",
              "changeIds": [901, 902], "linkedEntityGroupId": "dm:7:5f1c09", "selectable": "GROUP", "requires": [] },
            { "nodeId": "n4", "entityType": "DataLink", "label": "WR_EP:1 → MFC:2", "operation": "CREATE", "status": "UNSTAGED",
              "changeIds": [910, 911], "linkedEntityGroupId": "dm:7:aa31e2", "selectable": "GROUP", "requires": [901] },
            { "nodeId": "n5", "entityType": "CkvParameterPayload", "label": "GAIN (0x08001007) @ {VOLUME=STEP_3}",
              "operation": "UPDATE", "status": "UNSTAGED", "changeIds": [903], "selectable": "CHANGE",
              "fields": [ { "fieldName": "payload", "oldValue": { "len": 8, "hash": "xxh64:1a2b3c4d" }, "newValue": { "len": 8, "hash": "xxh64:9c8d7e6f" } } ] }
          ] } ] },
    { "nodeId": "n9", "entityType": "UseCase", "label": "{DEVICE=BT_A2DP, STREAM=LEGACY}", "systemId": 1311,
      "operation": "DELETE", "status": "UNSTAGED", "changeIds": [960, 961, 962, 963], "linkedEntityGroupId": "dm:7:-u3", "selectable": "GROUP" }
  ] },
  "issues": [
    { "issueId": "i-1", "code": "PROTECTED", "severity": "INFO",
      "message": "Delete of module 'EQ_OEM (0x4011)' skipped: subgraph 'OEM_EQ (0xB0000012)' is customized (SUBTREE)",
      "entities": [ { "side": "TARGET", "entityType": "SpfModule", "systemId": 8812, "label": "EQ_OEM (0x4011)" } ],
      "fixOptions": [
        { "id": "f-1", "kind": "OVERRIDE_PROTECTION", "label": "Delete anyway", "commandType": "ResolveDiffConflictCommand",
          "commandPayload": { "v": 1, "sessionId": 7, "conflictCode": "PROTECTED", "optionKind": "OVERRIDE_PROTECTION",
                              "items": [ { "op": "DELETE", "table": "SpfModule", "targetSystemId": 8812, "aggregateId": 8812 } ],
                              "preconditions": [ { "table": "SpfModule", "systemId": 8812, "fieldPath": "$", "valueHash": "xxh64:0b11" } ],
                              "sig": "hmac-sha256:5d0e…" },
          "requiredClientInputs": [] },
        { "id": "f-2", "kind": "KEEP", "label": "Keep (dismiss)", "commandType": "ResolveDiffConflictCommand", "commandPayload": { "…": "…" }, "requiredClientInputs": [] } ] },
    { "issueId": "i-2", "code": "SHARED_SUBGRAPH_SCOPE", "severity": "WARNING",
      "message": "Changes to 'Device_Spkr (0xB0000020)' also affect 6 usecases outside the delta, e.g. {DEVICE=SPEAKER, STREAM=VOICE}",
      "fixOptions": [] },
    { "issueId": "i-3", "code": "NATURAL_ID_REASSIGNED", "severity": "INFO",
      "message": "New subgraph 'Voice_Tx_AEC' gets id 0xB0000044 (0xB0000031 is used in Target)", "fixOptions": [] }
  ]
}
```

**Stage:**
```http
POST /arc-api/v1/projects/T/diff-merge/stage
{ "by": "changeIds", "ids": [903] }
```
```json
{ "affectedChangeIds": [903], "expandedByDependency": [], "changeSummary": { "…": "…" } }
```
```http
POST /arc-api/v1/projects/T/diff-merge/stage
{ "by": "linkedEntityGroupIds", "ids": ["dm:7:aa31e2"] }          # the new link; it requires the new module
```
```json
{ "affectedChangeIds": [901, 902, 910, 911],
  "expandedByDependency": [ { "changeId": 901, "reason": "DataLink CREATE requires SpfModule CREATE 'MFC (0x4020)'" },
                            { "changeId": 902, "reason": "atomic group dm:7:5f1c09" } ],
  "changeSummary": { "…": "…" } }
```
```http
POST /arc-api/v1/projects/T/diff-merge/stage
{ "by": "changeIds", "ids": [960] }                                 # only part of a usecase-delete group
```
```json
422 { "code": "ATOMIC_GROUP_PARTIAL", "message": "Select whole group", "groups": ["dm:7:-u3"] }
```
```http
POST /arc-api/v1/projects/T/diff-merge/unstage
{ "by": "changeIds", "ids": [901] }                                  # unstaging the module also unstages its link
```
```json
{ "affectedChangeIds": [901, 902, 910, 911],
  "expandedByDependency": [ { "changeId": 910, "reason": "DataLink CREATE depends on SpfModule CREATE" } ] }
```

**Commit and finish:**
```http
POST /arc-api/v1/projects/T/commit-changes          {}
POST /arc-api/v1/projects/T/end-session             → UNSTAGED rows discarded
GET  /arc-api/v1/projects/T/download-files          → multipart acdbFile + workspaceFile (.awsp has "customizations")
```

---

## 4. End-to-end example — Three-way

**Scenario:** vendor v2.0 (B) changed to v2.1 (R). Bring the vendor changes into the customer file (T), which was derived from v2.0.

```http
POST /arc-api/v1/projects/T/start-session      { "mode": "DIFF_MERGE" }
POST /arc-api/v1/projects/T/diff-merge/apply
{ "mode": "THREE_WAY", "baseProjectId": "B", "referenceProjectId": "R", "changeStatus": "UNSTAGED" }
```
```json
{
  "stats": { "deltaItems": 276, "emittedRows": 230, "alreadyApplied": 41, "protected": 3, "conflicts": 5, "warnings": 2, "...": "..." },
  "changeSummary": { "nodes": [ "…" ] },
  "issues": [
    { "issueId": "i-10", "code": "BOTH_CHANGED", "severity": "ERROR",
      "message": "GAIN (0x08001007) of 'Vol_Ctrl (0x4003)' @ {VOLUME=STEP_3} was changed in both Reference and Target",
      "entities": [ { "side": "BASE", "entityType": "CkvParameterPayload", "label": "…" },
                    { "side": "REFERENCE", "entityType": "CkvParameterPayload", "label": "…" },
                    { "side": "TARGET", "entityType": "CkvParameterPayload", "systemId": 4410, "label": "…" } ],
      "context": { "base": { "len": 8, "hash": "xxh64:11aa" }, "reference": { "len": 8, "hash": "xxh64:22bb" }, "target": { "len": 8, "hash": "xxh64:33cc" } },
      "fixOptions": [
        { "id": "f-7", "kind": "TAKE_REFERENCE", "label": "Use Reference value", "commandType": "ResolveDiffConflictCommand",
          "commandPayload": { "v": 1, "sessionId": 8, "conflictCode": "BOTH_CHANGED", "optionKind": "TAKE_REFERENCE", "deltaItemId": "di:9f31",
                              "items": [ { "op": "UPDATE", "table": "CkvParameterPayload", "targetSystemId": 4410, "aggregateId": 8800,
                                           "fieldPath": "payload", "valueRef": "blob:xxh64:22bb" } ],
                              "preconditions": [ { "table": "CkvParameterPayload", "systemId": 4410, "fieldPath": "payload", "valueHash": "xxh64:33cc" } ],
                              "sig": "hmac-sha256:91c2…" },
          "requiredClientInputs": [] },
        { "id": "f-8", "kind": "KEEP_TARGET", "label": "Keep Target value", "commandType": "ResolveDiffConflictCommand", "commandPayload": { "…": "…" }, "requiredClientInputs": [] } ] },
    { "issueId": "i-11", "code": "ANCHOR_NOT_FOUND", "severity": "ERROR",
      "message": "Reference adds module 'AEC (0x07001001)' to 'Voice_Tx', which has no counterpart in Target usecase {DEVICE=HANDSET, STREAM=VOICE}",
      "fixOptions": [
        { "id": "f-11", "kind": "CHOOSE_TARGET", "label": "Add to a Target subgraph…", "commandType": "ResolveDiffConflictCommand", "commandPayload": { "…": "…" },
          "requiredClientInputs": [ { "name": "targetSubgraphSystemId", "type": "systemId",
                                      "candidates": [ { "systemId": 5021, "label": "Voice_Tx_HS (0xB0000040)", "score": 0.62 } ] } ] },
        { "id": "f-12", "kind": "CREATE_PARENT_FROM_REF", "label": "Create subgraph 'Voice_Tx' from Reference", "…": "…" },
        { "id": "f-13", "kind": "SKIP", "label": "Skip", "…": "…" } ] },
    { "issueId": "i-12", "code": "DEFINITION_MISSING", "severity": "ERROR",
      "message": "Module definition AEC (0x07001001, proc 1) is not in Target",
      "fixOptions": [ { "id": "f-14", "kind": "IMPORT_DEFINITION", "label": "Import definition from Reference", "…": "…" },
                      { "id": "f-15", "kind": "SKIP", "…": "…" } ] }
  ]
}
```

**Resolve conflicts** (the client posts the chosen option's `commandType` and `commandPayload` unchanged, adding `clientInputs` where required):
```http
POST /arc-api/v1/projects/T/apply-fix
{ "commandType": "ResolveDiffConflictCommand", "commandPayload": { "v": 1, "sessionId": 8, "conflictCode": "BOTH_CHANGED", "optionKind": "TAKE_REFERENCE", "…": "…", "sig": "hmac-sha256:91c2…" } }
```
```json
{ "writtenChangeIds": [1201], "changeStatus": "STAGED", "resolvedIssueIds": ["i-10"] }
```
```http
POST /arc-api/v1/projects/T/apply-fix
{ "commandType": "ResolveDiffConflictCommand",
  "commandPayload": { "…f-11 payload…": "…", "clientInputs": { "targetSubgraphSystemId": 5021 } } }
```
```json
{ "writtenChangeIds": [1210, 1211, 1212, 1213], "changeStatus": "STAGED", "resolvedIssueIds": ["i-11"] }
```

A fix whose preconditions no longer hold (for example, the user edited the value manually in between):
```json
409 { "code": "STALE_FIX", "message": "Target changed since the fix was offered",
      "slot": { "table": "CkvParameterPayload", "systemId": 4410, "fieldPath": "payload" } }
```
```http
GET /arc-api/v1/projects/T/diff-merge/conflicts          → { "issues": [ …remaining, with fresh descriptors… ] }
```

Then stage, commit, end the session and download, as in §3.

---

## 5. Stage / unstage reference

| Request | Effect |
|---|---|
| `{by: "changeIds", ids: [903]}` | One UPDATE slot. |
| `{by: "changeIds", ids: [960]}` where 960 is in a group | 422 `ATOMIC_GROUP_PARTIAL` |
| `{by: "linkedEntityGroupIds", ids: ["dm:7:5f1c09"]}` | All rows of the group, plus their dependencies |
| `{by: "aggregateIds", ids: [5003]}` | All pending rows with `aggregateId = 5003`, plus whole groups they touch, plus dependencies |
| unstage of a CREATE that others depend on | Also unstages the dependents (reported in `expandedByDependency`) |
| MANUAL rows | Never changed by these endpoints; MANUAL rows are always STAGED |

The existing `stage-usecases` / `unstage-usecases` endpoints keep working. They map to `{by: "aggregateIds"}` on the usecase aggregates.

---

## 6. End-to-end example — Create, inspect and apply a patch

```http
POST /arc-api/v1/projects/B/diff-merge/compare
{ "mode": "THREE_WAY", "baseProjectId": "B", "referenceProjectId": "R", "depth": "SUBGRAPH" }     # optional: pick items
```
For the patch case `compare` with `mode THREE_WAY` and `:projectId = baseProjectId` returns the pure B→R delta.

```http
POST /arc-api/v1/projects/B/diff-merge/create-patch
{ "referenceProjectId": "R", "description": "Vendor v2.0 → v2.1 playback fixes",
  "selection": { "include": ["di:uc:a1f0", "di:sg:77c2"], "exclude": ["di:9f31"] } }
```
```
200  Content-Type: application/gzip
     Content-Disposition: attachment; filename="v2.0-to-v2.1.arcpatch"
     X-Arc-Patch-Changes: 118
     X-Arc-Patch-Expanded: 6
```

**Inspect it against any target:**
```http
POST /arc-api/v1/projects/T2/diff-merge/inspect-patch        (multipart: file=v2.0-to-v2.1.arcpatch)
```
```json
{ "patch": { "format": "arc-acdb-patch", "formatVersion": "1.0", "matcherVersion": "1.0.0", "description": "Vendor v2.0 → v2.1 playback fixes",
             "source": { "base": { "fileName": "v2.0.acdb" }, "reference": { "fileName": "v2.1.acdb" } }, "changes": 118, "blobs": 64 },
  "stats": { "deltaItems": 118, "alreadyApplied": 10, "conflicts": 4, "protected": 0, "...": "..." },
  "deltaTree": [ "…" ],
  "issues": [ "…same codes as 3-way…" ] }
```

**Apply it:**
```http
POST /arc-api/v1/projects/T2/start-session          { "mode": "DIFF_MERGE" }
POST /arc-api/v1/projects/T2/diff-merge/apply-patch  (multipart: file=…, changeStatus=UNSTAGED)
→ same response shape as /diff-merge/apply
POST /arc-api/v1/projects/T2/diff-merge/apply-patch  (again)
→ 409 { "code": "DIFF_ALREADY_APPLIED" }
```

---

## 7. Customization API reference

```http
GET /arc-api/v1/projects/T/customizations?entityType=Subgraph
→ { "items": [ { "id": 41, "entityType": "Subgraph", "anchor": { "subgraphId": "0xB0000012" }, "scope": "SUBTREE",
                 "note": "OEM EQ chain", "resolvedSystemId": 50331651, "label": "OEM_EQ (0xB0000012)" } ] }

PUT /arc-api/v1/projects/T/customizations
{ "items": [ { "entityType": "SpfModule", "anchor": { "instanceId": "0x4002" }, "scope": "CALIBRATION", "note": "keep all CKVs" },
             { "entityType": "DataLink", "anchor": { "src": ["0x4001", 1], "dst": ["0x4002", 2] }, "scope": "ENTITY" },
             { "entityType": "UseCase", "anchor": { "gkv": [["0xA2000000","0xA2000001"],["0xA3000000","0xA3000002"]] }, "scope": "SUBTREE" },
             { "entityType": "SpfModuleDefinition", "anchor": { "mid": "0x10013D02", "proc": 1 }, "scope": "ENTITY" } ] }
→ { "items": [ …, { "id": 46, "...": "...", "resolvedSystemId": null, "label": "unresolved" } ] }   # stored even if not resolvable yet

DELETE /arc-api/v1/projects/T/customizations
{ "ids": [45, 46] }
→ { "deleted": 2 }
```

- Upsert identity is `(entityType, canonical anchor, scope)`. Re-sending a mark updates its `note`.
- Marks may be edited with or without a session. They are not undoable edits.
- Marks are included in `download-files`. They are not affected by `discard-changes`.

---

## 8. Compare-only reference

```http
POST /arc-api/v1/projects/T/diff-merge/compare
{ "mode": "THREE_WAY", "baseProjectId": "B", "referenceProjectId": "R", "depth": "FULL", "includeMatching": true }
```
```json
{ "stats": { "…": "…" },
  "deltaTree": [ "…" ],
  "issues": [ "…fixOptions are omitted (no session)…" ],
  "matching": {
    "usecases": { "matched": 1480, "refOnly": [ { "gkv": [["0xA2000000","0xA2000003"]], "label": "{DEVICE=HEADSET, STREAM=VOIP}" } ], "targetOnly": [ "…" ] },
    "subgraphs": [ { "base": { "label": "Playback_Stream (0xB0000001)" }, "target": [ { "systemId": 5003, "label": "Playback_Stream (0xB0000001)", "score": 0.98, "votes": 212 } ] },
                   { "base": { "label": "Device_Spkr (0xB0000020)" },
                     "target": [ { "systemId": 5011, "score": 0.91, "votes": 40 }, { "systemId": 5013, "score": 0.88, "votes": 12, "image": "FANOUT" } ] } ] } }
```
