<!--
Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
SPDX-License-Identifier: BSD-3-Clause
-->

# ACDB Diff/Merge — Design

**Date:** 2026-11-29
**Status:** Draft for review
**Supersedes:** `docs/diff-merge-design.md` (May 2026)
**Requirements:** [requirements.md](requirements.md) (REQ-DM-*, decisions D1–D13)
**Companions:** [api.md](api.md) · [patch-file-format.md](patch-file-format.md) · [db-schema.md](db-schema.md)
**Framework:** `docs/edit-crud/overall-design.md` (sessions, edit_actions, overlay, commit), `docs/edit-crud/design/change-selection-dependencies-design.md`

---

## 1. Overview

### 1.1 Why a new design

The May 2026 design matched entities across files with `valueSystemIds` and `definitionSystemId`. System ids are **file-local**: `system_id = seq · 2²³ + fileSystemId` (`packages/infrastructure/persistence/src/id-generation/composite-id.ts`), and definitions are duplicated per file. The same GKV value or module definition therefore has a different system id in every file, so the old matcher cannot find correspondences. This design matches **only by natural ids and structure** (REQ-DM-10). It also builds on the edit-session framework (`edit_actions`, overlay, fixed-order commit) that has matured since May.

### 1.2 One engine, three entry points

```
            ┌───────────┐   ┌─────────┐   ┌───────────────┐   ┌─────────────────┐   ┌──────────┐   ┌────────────┐   ┌─────────┐
 inputs ──► │ Snapshot  │──►│  Match  │──►│ SemanticDelta │──►│ Project onto    │──►│ Classify │──►│ DiffStager │──►│ Summary │
            │ (B, R, T) │   │ (B↔R)   │   │ natural anchors│  │ Target (B↔T)    │   │ slots    │   │ edit_actions│  │ + issues│
            └───────────┘   └─────────┘   └───────────────┘   └─────────────────┘   └──────────┘   └────────────┘   └─────────┘
```

| Mode | Base | Delta from | Projection context |
|---|---|---|---|
| 2-way | Target itself (`B := T`) | match(T, R) | identity (anchors already resolve in T) |
| 3-way | Base file | match(B, R) | `FullSnapshotContext`: match(B, T) |
| Create patch | Base file | match(B, R) | not run; delta + base excerpt are serialized |
| Apply patch | excerpt in patch | read from patch | `ExcerptContext`: match(excerpt, T) |

Both projection contexts implement one interface, `AnchorContext`:

```ts
interface AnchorContext {
  resolveUsecase(gkv: CanonicalGkv): TargetRef | null;
  resolveSubgraph(baseSgRef: string, viaUsecase?: CanonicalGkv): TargetImage[];   // 0..n images
  resolveModule(baseModuleRef: string, inSubgraph: TargetRef): TargetRef | null;
  resolveContainer(baseContainerRef: string): TargetRef | null;
  resolveSubsystem(baseSubsystemRef: string): TargetRef | null;
  baseValue(anchor: Anchor, field: string): ValueHash | null;                      // for 3-way slot rules
}
```

Invariant, enforced by property tests: `threeWay(B, R, T) ≡ applyPatch(createPatch(B, R), T)` (REQ-DM-07).

### 1.3 Layers (hexagonal, CQRS)

| Layer | New pieces |
|---|---|
| `packages/core/src/domain/diff-merge/` | `CanonicalGkv`, `Anchor`, `DeltaItem`, `ConflictCode`, slot rules, matcher algorithms. Pure: no I/O and no framework imports. |
| `packages/core/src/application/diff-merge/` | Commands `ApplyDiffCommand`, `ApplyPatchCommand`, `ResolveDiffConflictCommand`, `StageDiffChangesCommand`, `UnstageDiffChangesCommand`, `UpsertCustomizationsCommand`, `DeleteCustomizationsCommand`. Queries `CompareFilesQuery`, `CreatePatchQuery`, `InspectPatchQuery`, `GetDiffChangesQuery`, `GetDiffConflictsQuery`, `GetCustomizationsQuery`. Services `DiffEngine`, `DiffStager`, `PatchCodec`, `CustomizationResolver`. Ports `DiffSnapshotQueryService`, `CustomizationRepository`, `DiffApplicationRepository`. |
| `packages/infrastructure/persistence` | TypeORM implementations of the three ports; schemas `entity_customizations`, `session_diff_applications` ([db-schema.md](db-schema.md)). |
| `packages/api` | `DiffMergeController`, `CustomizationController`, DTOs (Zod schema + mapper in the core dto file, controllers are passthroughs), manual handler registration. |

---

## 2. Flows

### F1 — Two-way
1. Upload Target (T) and Reference (R).
2. Optionally mark customizations on T (`PUT /customizations`).
3. `start-session {mode: DIFF_MERGE}` on T.
4. `POST /diff-merge/apply {mode: TWO_WAY, referenceProjectId: R}`. The engine runs with `B := T`, so every difference between R and T is a delta item. Customization marks suppress items (PROTECTED). T-only entities without marks become UNSTAGED DELETEs (D11).
5. Review the summary, then stage, unstage or fix.
6. `commit-changes`, then `end-session`, then `download-files`.

### F2 — Three-way
Same as F1, but `apply {mode: THREE_WAY, baseProjectId: B, referenceProjectId: R}`. The delta is match(B,R). Projection uses match(B,T), and the slot rules in §5 classify every item.

### F3 — Create patch
`POST /:B/diff-merge/create-patch {referenceProjectId: R, selection?}`. No session is needed. The engine runs match(B,R) and computes the delta. Then:
- if a selection is given, it is closed over dependencies;
- the base excerpt is extracted: every usecase, subgraph, module, link and container touched by the selected items, plus one ring of neighbours;
- Ref content of the additions and the referenced blobs are collected;
- the result is serialized as canonical JSON and gzipped.

### F4 — Inspect / apply patch
`inspect-patch` parses, validates and projects onto T, and returns statistics and issues with no session and no writes. `apply-patch` does the same inside a clean DIFF_MERGE session and writes edit_actions. It also stores the patch bytes in `session_diff_applications.patch_blob` so that conflicts can be recomputed later.

### F5 — Customization round trip
On upload, `ui-metadata.json.customizations[]` is parsed into `entity_customizations`. `GET/PUT/DELETE /customizations` edit the table directly; marks are file metadata, not edit_actions. On download the table is serialized back. Anchors stay natural, so a file uploaded under a new project id keeps its marks.

### F6 — Stage / unstage
`POST /diff-merge/stage {by, ids}`. The selection is expanded to whole atomic groups only when the caller selected groups. A partial group selected by changeIds is rejected with 422 `ATOMIC_GROUP_PARTIAL`. Dependency closure is computed (§9.3) and every expanded row is reported. Unstage closes over reverse dependents.

### F7 — Conflict resolution
The user picks a `fixOption` from an issue and posts it unchanged to `POST /apply-fix`. `FixCommandDispatcher` routes `ResolveDiffConflictCommand`. The handler:
1. verifies the HMAC;
2. checks the preconditions against the current overlay (409 `STALE_FIX` on mismatch);
3. writes STAGED `DIFF_TOOL` rows through the same edit repositories used by the stager;
4. returns the written change ids.

### F8 — Finish
`commit-changes` applies STAGED rows through `fixed-order-executor`. `end-session` drops UNSTAGED rows. `download-files` returns the merged .acdb and .awsp, with the customizations section included.

---

## 3. Snapshot input

`BulkReadQueryService` (`packages/core/src/application/ports/persistence/query-services/bulk-read/bulk-read-query-service.ts`) is built for export. It drops system ids, ports, subsystem links, definition sub-tables and CKV identity, so it cannot serve as matcher input.

New port `DiffSnapshotQueryService`:

```ts
interface DiffSnapshotQueryService {
  load(fileSystemId: number, opts: { sessionId?: number /* overlay for T */ }): Promise<DiffSnapshot>;
  loadBlobs(fileSystemId: number, refs: BlobRef[]): Promise<Map<BlobRef, Uint8Array>>;   // lazy
}

interface DiffSnapshot {
  definitions: DefinitionIndex;         // by natural id → {systemId, fieldsHash, children}
  usecases: UsecaseRow[];               // {systemId, gkv: CanonicalGkv, alias, aliasId, type, orderedKeys, category, subgraphs[], pairs[]}
  subgraphs: SubgraphRow[];             // {systemId, subgraphId, name, props[{propertyId, hash}], sgkvs[], modules[], links[]}
  modules: ModuleRow[];                 // {systemId, subgraphSystemId, containerSystemId, defNaturalId, instanceId, alias, heapId, ports[], props[]}
  links: LinkRow[];                     // data + control, with port natural keys
  containers: ContainerRow[];  subsystems: SubsystemRow[];
  calibration: CalibrationIndex;        // CKV / TKV / SGKV / VCPM / DKV keyed by natural key → {systemId, payloads[{paramId, len, hash}]}
  fileLevel: FileLevelRow;              // Configuration, ArcDbFile allow-list, ModuleManagerData
  awsp: AwspRows;                       // reviewedAt, uiPersistence, customizations
}
```

- Payloads are loaded as `(len, xxh64)` only. Blobs are fetched lazily for items that are emitted or written to a patch.
- The Target snapshot is read **through the session overlay**, so an apply-fix always sees pending rows.
- GKVs are canonicalized to a sorted list of `[key_id, value_id]` pairs (hex strings in JSON).

---

## 4. Matching

### 4.1 Definitions
Exact natural ids:

| Kind | Natural id |
|---|---|
| SpfModuleDefinition | `module_definition_id` + processor |
| Key / Value | `key_id`; `(key_id, value_id)` |
| Tag | `tag_id` |
| Parameters / properties | `param_id`, `property_id` within the owner |
| Container type | `container_type_id` |
| Processor | `processor_id` |
| VCPM / driver | module id |

Field differences become definition UPDATE items. A definition that is missing in T and referenced by a delta item raises `DEFINITION_MISSING`, with fix `IMPORT_DEFINITION`. When a definition differs in T it raises `DEFINITION_DIVERGED` if T's version differs from Base (3-way). In 2-way the difference becomes an UPDATE.

### 4.2 Usecases
Exact canonical GKV equality (D6). Unmatched Ref usecases are CREATE; unmatched Base/T usecases are DELETE (2-way: UNSTAGED).

### 4.3 Subgraphs
1. **Signature per subgraph:** the multiset of module labels `(mid, proc)`, Weisfeiler-Lehman colours (2 iterations over the data/control link DAG), and a hash of the property payloads.
2. **Pairwise score** for subgraphs `a`, `b`:
   `score = 0.5·nodeSim + 0.3·edgeSim + 0.2·contextSim`
   - `nodeSim` is the Hungarian assignment over module labels with WL colour agreement as weight.
   - `edgeSim` is the fraction of links that are preserved under that assignment.
   - `contextSim` measures agreement of the neighbour subgraphs through usecase pairs.
3. **Per-usecase assignment:** for each matched usecase pair, run Hungarian between its subgraphs with threshold τ = 0.5. Each assignment is a **vote** `(sgB, sgR)`.
4. **Aggregation:** votes are summed across usecases. Pass 2 re-runs per-usecase assignment with a prior that adds a bonus for globally strong pairs, which makes the choice stable. A global max-weight matching yields the **identity map**; per-usecase assignments yield **images**, and these may differ from identity (1:N, N:1).
5. **Tie-breaks**, in order:
   - `subgraph_id` equal;
   - name equal;
   - lower system id, for determinism.

   If the best and second-best candidates differ by less than ε = 0.05, the match is reported as `AMBIGUOUS_MATCH`, with fix `PICK_CANDIDATE`.
6. **Low confidence:** if the best score is below 0.7, `LOW_CONFIDENCE_MATCH` (warning) is raised.

### 4.4 Modules
Within each matched subgraph pair, run Hungarian on modules. The cost uses label equality (required), WL colour, matched-neighbour agreement and calibration hash. Ties are broken by `instance_id`, then `alias`. If the same position holds a different `(mid, proc)` and the links are preserved, the result is a `REPLACE` (DELETE + CREATE in one group).

### 4.5 Ports and links
- **Static ports** come from the definition and are keyed by `(module, io, portId)`.
- **Dynamic ports** have file-local ids. They are matched through the links that use them; creates are re-allocated by T's `nextDataPortIds`.
- **Data links** are keyed by `(srcModule, srcPortKey, dstModule, dstPortKey)`.
- **Control links** are keyed by `{(moduleA, ctrlPortKey), (moduleB, ctrlPortKey)}`.
- **Link fields:** `linkType` (NORMAL / INTER_USECASE / EC) and `heapId`.
- **Subsystem links** are recomputed in T from the canonical links. They are never compared or carried in a patch.

### 4.6 Containers and subsystems
- **Containers:** `container_id` has no cross-file meaning. Containers are matched by votes from member modules: a container matches the T container that holds most of its matched modules. Ties are broken by property hash, then id.
- **Subsystems:** matched by Jaccard similarity of member modules (≥ 0.5). Ties are broken by `subsystem_id`, then name.

### 4.7 Calibration
| Kind | Key |
|---|---|
| CKV | `(module, CKV set of (key_id, value_id), param_id)`; the default CKV is the empty set |
| TKV | `(module, tag_id, TKV set, param_id)` |
| SGKV | `(subgraph, kv set)` |
| VCPM | `(subgraph, vcpm module id, CKV set, param_id)` |
| DKV | `(driver module id, DKV set, param_id)` |
| Property data | `(owner, property_id)` |

The compare unit is the whole payload `(len, hash)` (D13).

### 4.8 File level
`Configuration` columns, an allow-list of `ArcDbFile` fields (UI switches, version info) and `ModuleManagerData` per definition. Header and acdb version fields are informational and appear in the summary only.

### 4.9 Worked examples (requirement scenarios)

**One-to-one**
```
Ref: UC1: SG1 → SG2          Tar: UC1: SG3 → SG4
```
UC1 matches by GKV. The per-usecase Hungarian gives SG1≡SG3 and SG2≡SG4, both with a score near 1. The identity map equals the image. Differences inside SG1 vs SG3 become UPDATE/CREATE/DELETE items anchored at SG3.

**One-to-many (Ref shared, Target split)**
```
Ref: UC1: SG1 → SG2          Tar: UC1: SG3 → SG4
Ref: UC2: SG1 → SG20         Tar: UC2: SG5 → SG6
```
- The votes are (SG1,SG3) from UC1 and (SG1,SG5) from UC2. The identity map takes the better-scoring pair, say SG1≡SG3. The per-usecase image of SG1 in UC2 is SG5.
- A change to SG1 in the delta projects onto **both** images, SG3 and SG5, with info `FANOUT_MULTIPLE_IMAGES`.
- In 2-way mode, where T should look like R, UC2 also receives a **membership switch** proposal: remove SG5, use SG3. This is a group `UseCaseSubgraph DELETE + CREATE + pair rows`. It is UNSTAGED, and the user picks either it or the fan-out edits.

**Many-to-one (Ref split, Target shared)**
```
Ref: UC1: SG3 → SG4          Tar: UC1: SG1 → SG2
Ref: UC2: SG5 → SG6          Tar: UC2: SG1 → SG20
```
- SG3 and SG5 both project onto T's SG1. Delta items from both are merged per slot.
- Equal after-values are deduplicated. Different after-values raise `DELTA_COLLISION`, with fix `PICK_ONE`.
- SG1 is shared by UC1 and UC2, so `SHARED_SUBGRAPH_SCOPE` (D5) is raised when the delta touches only one of them.

**Many-to-many:** decomposed into connected components of the vote graph. Each component is handled as a combination of the cases above. Identity comes from max-weight matching and images come from per-usecase assignments.

**Module sequence**
```
Ref SG1: M1 → M2 → M3          Tar SG1: M11 → M22 → M33
```
- Labels equal means M1≡M11, M2≡M22, M3≡M33, regardless of instance ids.
- If the Ref has `M1 → M2 → MX → M3`, the delta is CREATE MX plus link changes. The delete of M2→M3 and the creates of M2→MX and MX→M3 are anchored on the matched T modules.

---

## 5. Classification (3-way slot rules)

For every slot (entity + field, or payload), let `b`, `r` and `t` be the values in Base, Ref and Target (projected). `∅` means absent.

| Condition | Result |
|---|---|
| `r = b` | no item |
| `t = r` | `ALREADY_APPLIED` (info), no row |
| `t = b` | emit the change |
| `b ≠ ∅, r ≠ ∅, t ≠ ∅`, all different | `BOTH_CHANGED` (TAKE_REFERENCE, KEEP_TARGET) |
| `b = ∅, r ≠ ∅, t ≠ ∅, t ≠ r` | `BOTH_ADDED_DIFFERENT` (TAKE_REFERENCE, KEEP_TARGET) |
| `b ≠ ∅, r ≠ b, t = ∅` | `DELETED_IN_TARGET_MODIFIED_IN_REF` (RECREATE_FROM_REF, SKIP) |
| `b ≠ ∅, r = ∅, t ≠ b` | `MODIFIED_IN_TARGET_DELETED_IN_REF` (DELETE_ANYWAY, KEEP) |
| anchor's parent unresolved in T | `ANCHOR_NOT_FOUND` (CHOOSE_TARGET, CREATE_PARENT_FROM_REF, SKIP) |

2-way is the degenerate case `b := t`. Every `r ≠ t` emits, and `r = ∅` (a T-only entity) emits an UNSTAGED DELETE (D11). Protection (§6) is applied after classification.

Fan-out: one delta item with several images is classified per image. Fan-in: several delta items on one slot become one item, or `DELTA_COLLISION`.

---

## 6. Customizations

- **Storage:** see [db-schema.md §1](db-schema.md#1-entity_customizations-new). Marks are file metadata and are written directly, not through edit_actions.
- **Resolution:** at diff time `CustomizationResolver` resolves each mark's natural anchor to a T system id. Marks that do not resolve produce `CUSTOMIZATION_ORPHAN` (info).
- **Scopes:**

| Scope | Protects |
|---|---|
| `ENTITY` | the entity's own fields and its deletion |
| `SUBTREE` | the entity and everything it owns: usecase → membership and pairs; subgraph → modules, links, properties, SGKV, VCPM; module → ports, properties, calibration, tags. A usecase `SUBTREE` mark does **not** extend into subgraphs shared with other usecases; only the membership is protected. |
| `CALIBRATION` | only the calibration tables (CKV / TKV / VCPM / property payloads) of the entity |

- **Links:** a link is protected if either endpoint module is protected as `ENTITY` or `SUBTREE`.
- **Effect:** a protected UPDATE, DELETE or CREATE-inside is suppressed and reported as `PROTECTED` (severity INFO), with fixes `OVERRIDE_PROTECTION` and `KEEP`.
- **Ref marks:** only T marks are used (D2). Ref and Base marks are ignored, and Ref never overwrites T's customizations section.

---

## 7. Projection and DiffStager

### 7.1 From delta item to edit_actions
`DiffStager` turns each emitted item into calls on the **existing edit repositories** with `EditOptions {source: DIFF_TOOL, changeStatus, linkedEntityGroupId, cache: true}`. It does not write raw rows, so the overlay, slot uniqueness and executor stay authoritative.

- **CREATE:**
  - New system ids are pre-reserved in blocks through `IdGenerationPort`.
  - New natural ids follow D12: keep the Ref id if it is free in T (checked against snapshot + pending rows); otherwise allocate from `NaturalIdRegistry` (`packages/core/src/application/services/natural-id-generator/natural-id.registry.ts`) and emit `NATURAL_ID_REASSIGNED`.
  - All rows of one created aggregate share a `linkedEntityGroupId`.
- **UPDATE:** one slot per column (`fieldPath = column`), and one slot per payload (`fieldPath = 'payload'`).
- **DELETE:** `writeDelete` with the owning aggregate id. For 2-way deletes the status is forced to UNSTAGED, which needs `changeStatus` on `WriteDeleteSpec` (§11).
- **Definitions** use the DIFF_MERGE definition edit repositories (REQ-DEF-04..06).

### 7.2 Group ids
`linkedEntityGroupId = "dm:<sessionId>:<hash(anchorPath)>"`. The value is deterministic (REQ-DM-81). Examples are in [db-schema.md §4](db-schema.md#4-edit_actions-examples-for-every-case).

### 7.3 Transaction
One write transaction per apply. `PendingChangeCache` is warmed. `writeDeltaBatch` is used for payload UPDATEs. On failure everything rolls back and `session_diff_applications` is not written, so the session stays clean and the user can retry.

---

## 8. Conflicts and fixes

### 8.1 Catalogue

| Code | Severity | Raised when | Fix options |
|---|---|---|---|
| `BOTH_CHANGED` | ERROR | slot changed in R and T differently | TAKE_REFERENCE, KEEP_TARGET |
| `BOTH_ADDED_DIFFERENT` | ERROR | same anchor added in R and T with different content | TAKE_REFERENCE, KEEP_TARGET |
| `DELETED_IN_TARGET_MODIFIED_IN_REF` | ERROR | T removed what R modified | RECREATE_FROM_REF, SKIP |
| `MODIFIED_IN_TARGET_DELETED_IN_REF` | ERROR | R removed what T modified | DELETE_ANYWAY, KEEP |
| `ANCHOR_NOT_FOUND` | ERROR | parent of the item has no image in T | CHOOSE_TARGET (input `targetSystemId`), CREATE_PARENT_FROM_REF, SKIP |
| `AMBIGUOUS_MATCH` | ERROR | two candidates within ε | PICK_CANDIDATE (input `candidateSystemId`) |
| `NAME_COLLISION` | ERROR | created name/alias already used in T | RENAME (input `newName`) |
| `DEFINITION_MISSING` | ERROR | item references a definition absent in T | IMPORT_DEFINITION, SKIP |
| `DEFINITION_DIVERGED` | ERROR | T definition differs from Base and Ref | UPDATE_TARGET_DEFINITION, SKIP |
| `PAYLOAD_STRUCTURE_INCOMPATIBLE` | ERROR | payload size/structure invalid for T's parameter definition | IMPORT_DEFINITION, SKIP |
| `DANGLING_REFERENCE` | ERROR | link endpoint port missing | CREATE_PORT, SKIP |
| `DELTA_COLLISION` | ERROR | fan-in with different values | PICK_ONE (input `deltaItemId`) |
| `PROTECTED` | INFO | item suppressed by customization | OVERRIDE_PROTECTION, KEEP |
| `SHARED_SUBGRAPH_SCOPE` | WARNING | changed T subgraph also used by other usecases (D5) | — |
| `FANOUT_MULTIPLE_IMAGES` | WARNING | one item projected to several T subgraphs | — |
| `LOW_CONFIDENCE_MATCH` | WARNING | best score < 0.7 | PICK_CANDIDATE |
| `ALREADY_APPLIED` | INFO | T already equals R | — |
| `NATURAL_ID_REASSIGNED` | INFO | D12 allocated a new natural id | — |
| `CUSTOMIZATION_ORPHAN` | INFO | mark does not resolve in T | — |

`KEEP_TARGET`, `KEEP` and `SKIP` write nothing. They record the decision in the session's resolution list (part of `session_diff_applications.stats_json`), so `GET conflicts` does not show the conflict again.

### 8.2 Reuse of the issues framework
- `IssueFact` with `fixOptions {id, kind, commandType, commandPayload, requiredClientInputs}` (`packages/core/src/domain/issues/issue-fact.ts`).
- `IssueRenderer` identity reads render labels for both sides (`packages/core/src/application/issues/issue-renderer.ts`).
- `FixCommandDispatcher` (`packages/api/src/infrastructure-wrapper/validation/fix-command-dispatcher.ts`) with `POST /:projectId/apply-fix`, body `ApplyFixRequestDto {commandType, commandPayload}`.
- New command `ResolveDiffConflictCommand`, `allowedModes: [DIFF_MERGE]`.

### 8.3 Fix descriptor (commandPayload)
```jsonc
{
  "v": 1,
  "sessionId": 7,
  "conflictCode": "BOTH_CHANGED",
  "optionKind": "TAKE_REFERENCE",
  "deltaItemId": "di:9f31…",
  "items": [                                   // what will be written, already resolved to T
    { "op": "UPDATE", "table": "CkvParameterPayload", "targetSystemId": 4410, "aggregateId": 8800,
      "fieldPath": "payload", "valueRef": "blob:xxh64:22…" } ],
  "preconditions": [                           // must still hold in the overlay
    { "table": "CkvParameterPayload", "systemId": 4410, "fieldPath": "payload", "valueHash": "xxh64:33…" } ],
  "clientInputs": {},                          // filled from requiredClientInputs
  "sig": "hmac-sha256:…"                       // over everything above; key = server secret
}
```
- The descriptor is self-contained: the server does not need to recompute the diff to apply a fix.
- Blob values are referenced by hash. The handler fetches them from Ref, or from the stored patch for PATCH sessions.
- A precondition mismatch returns 409 `STALE_FIX`. The client then calls `GET conflicts` for fresh descriptors.

---

## 9. Staging, groups, dependencies and summary

### 9.1 Granularity
| Change | Selectable unit |
|---|---|
| UPDATE of a column | single change id |
| UPDATE of a payload | single change id (per parameter) |
| CREATE / DELETE of an aggregate (with children) | linked group |
| REPLACE module, membership switch | linked group |

### 9.2 Stage / unstage API
`{by: "changeIds" | "linkedEntityGroupIds" | "aggregateIds", ids: [...]}`. This extends today's aggregate-only `updateChangeStatusByAggregateIds` (`typeorm-session.repository.ts`).

### 9.3 Dependency closure
Dependencies are derived each time from the pending rows; no graph is persisted (see `change-selection-dependencies-design.md`).

| Rule | Stage expands to | Unstage expands to |
|---|---|---|
| CREATE requires pending CREATE of everything it references (module → definition, container, subgraph; link → modules, ports; CKV → module, value definitions) | the referenced CREATE groups | — |
| DELETE of X requires DELETE of all rows that reference X (module → links, subsystem links; subgraph → modules) | the referrer DELETEs | — |
| Payload UPDATE requires the pending UPDATE of its parameter definition (if any) | the definition UPDATE | — |
| Reverse of the above | — | the dependents |

The response lists every expanded row with a reason, so the UI can explain it.

### 9.4 Change summary
The tree has these top-level nodes: **Definitions**, **Usecases** (→ membership/pairs), **Subgraphs** (→ Modules → {Ports, Links, CKV, TKV, Properties}), **Containers**, **Subsystems**, **Drivers**, **File**. Each node carries:
- the operation;
- an aggregated status (`STAGED` / `UNSTAGED` / `MIXED`);
- `changeIds` and roll-up ids;
- `linkedEntityGroupId` when the node is selectable only as a group;
- `requires`;
- field before/after values (hash + length for payloads).

MANUAL rows are shown read-only.

---

## 10. Patch create/apply

See [patch-file-format.md](patch-file-format.md).

- `PatchCodec.encode` writes canonical JSON (sorted keys, hex ids) and gzips it.
- `decode` checks `format`, the major `formatVersion` and `matcherVersion` compatibility, and blob hashes.
- `ExcerptContext` rebuilds a partial Base snapshot from `context`, so the engine runs exactly as in 3-way.

---

## 11. Prerequisite framework work

| # | Work item | Where |
|---|---|---|
| P1 | Stage/unstage by changeIds and linkedEntityGroupIds, partial-group rejection (REQ-ACG-02), dependency closure service | session repository + `ChangeSelectionService` |
| P2 | Add `changeStatus` to `WriteDeleteSpec` (only for `source = DIFF_TOOL`) | `pending-change-writer.ts` |
| P3 | `baseVersion` check on commit, re-capture after a partial commit; write `session_commits` | session framework |
| P4 | Add missing `EditOptions` parameters on: `setCkvData`, `setTkvData`, `updateHeapId`, `updateIntents`, `createControlLink`, subgraph rename/property/VCPM | module/subgraph/link edit repos |
| P5 | Add missing edit methods: module property data, SGKV, VCPM CKV, usecase alias/category/type, batch payload updates | edit repos |
| P6 | Add missing edit repos: key/value/tag/module/VCPM/driver definitions, driver module/DKV, ModuleManagerData, Configuration, ArcDbFile | `packages/core` ports + persistence |
| P7 | Fixed-order executor coverage for `TagKeyDefLink`, `Configuration`, `ArcDbFile` | `fixed-order-executor.ts` |
| P8 | AWSP `customizations` section: schema, upload builder, download serializer | `packages/core/src/application/file-operations/shared/awsp-serializers/v1/ui-metadata/` |
| P9 | New schemas `entity_customizations`, `session_diff_applications`, index on edit_actions; regenerate `initial-create` migration | persistence |
| P10 | Worker handlers (§12) registered in `registry-keys.ts` | core + worker infra |

---

## 12. Performance

| Stage | Where | Notes |
|---|---|---|
| Snapshot load | main thread, SQL | payloads as `(len, hash)` only |
| Subgraph signatures (WL) | worker pool | chunked by subgraph |
| Subgraph-pair scoring | worker pool | only candidate pairs (same usecase or label overlap ≥ 0.3) |
| Per-usecase assignment + votes | main thread | small matrices |
| Content diff of matched pairs | worker pool | chunked by subgraph pair |
| Payload hashing | worker pool | xxh64 |
| Stager | main thread, one transaction | id block reservation, `PendingChangeCache`, batch writes |

Workers get only serializable data (`worker-pool.port.ts`, handler keys in `registry-keys.ts`). The target is under 60 s for a 3-way merge with 1500 usecases (REQ-DM-80).

---

## 13. Comparison with the previous design

| Topic | May 2026 design | This design | Why |
|---|---|---|---|
| Cross-file identity | `valueSystemIds`, `definitionSystemId` | natural ids + structure | system ids are file-local |
| Subgraph matching | Hungarian + edge matching, fingerprint as identity | same core + WL score, votes, per-usecase images | handles 1:N / N:1 / N:M; robust to small edits |
| 2-way | degenerate 3-way | **kept** | one engine |
| Customizations | `isReadonly` columns in entity tables | `entity_customizations` + AWSP, natural keys | no schema pollution; survives re-upload |
| Missing anchors | auto-skip ENTITY_NOT_FOUND | conflict with fix options | D8: no automatic fixing |
| Scope | structure only in iteration 1 | everything incl. calibration and definitions | D3 |
| Conflicts storage | in response | **kept** (plus recompute endpoint) | D4 |
| Ordering on apply | own topological sort | fixed-order executor | reuse framework |
| Patch | list of actions with system ids | delta with natural anchors + base excerpt + blobs | apply on any target |
| Worker split | per usecase | per subgraph pair | better balance |

---

## 14. Open risks

1. Ref or Base project deleted mid-session: fixes need Ref blobs. Mitigation: block deletion while a session references it, or copy the needed blobs into `session_diff_applications` at apply time.
2. A Target definition UPDATE affects every user of that definition in T: always raise `SHARED_SUBGRAPH_SCOPE`-like info listing the affected modules.
3. Matcher thresholds (τ, ε, 0.7) need calibration on real file pairs.
4. Dynamic port re-allocation may confuse consumers that cache port ids.
5. Header / acdb-version fields: confirm they are informational only.
6. Excerpt size for widely shared subgraphs in patches.
7. DIFF_TOOL row volume (10⁵ rows) vs overlay read latency: needs a benchmark.

---

## 15. Implementation phasing (suggested)

1. P1–P3, P9 (framework, schema).
2. Snapshot + matcher + compare-only endpoint (read-only, safe to ship).
3. 2-way apply + customizations (P8) + summary.
4. 3-way apply + conflicts + apply-fix.
5. Calibration and definitions (P4–P7).
6. Patch create / inspect / apply.
7. Performance (P10) and threshold calibration.
