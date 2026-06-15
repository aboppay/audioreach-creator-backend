<!--
Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
SPDX-License-Identifier: BSD-3-Clause
-->

# ACDB Diff/Merge — Requirements

**Date:** 2026-11-29
**Status:** Draft for review
**Supersedes:** the requirement parts of `docs/diff-merge-design.md` (May 2026)
**Source:** `docs/diff-merge-requirements.txt` (informal), design discussion 2026-11-29
**Companion documents:** [design.md](design.md) · [api.md](api.md) · [patch-file-format.md](patch-file-format.md) · [db-schema.md](db-schema.md)
**Related:** `docs/edit-crud/requirements.md` §9–13, §17 (session framework, staging, change summary, definitions)

---

## 1. Glossary

| Term | Meaning |
|---|---|
| **Base** | The common ancestor (older version), e.g. vendor release v2.0. Used only in 3-way merge and patch creation. |
| **Reference (Ref)** | The newer version whose changes should be brought over, e.g. vendor release v2.1. |
| **Target** | The file that receives changes, usually the customer file. It is the only file that is written. |
| **Delta** | `Ref − Base`: the set of changes between Base and Reference, expressed with natural anchors. |
| **Merged file** | `Target + Delta`, produced by committing the staged changes of a DIFF_MERGE session on Target. |
| **Patch (.arcpatch)** | A portable file that holds a Delta plus enough Base context to apply it to any Target. |
| **Natural id** | An identifier that has meaning across files: GKV `(key_id, value_id)` set, `module_definition_id + processor`, `param_id`, `property_id`, `tag_id`, `subgraph_id`, `instance_id`, `container_id`, `subsystem_id`. `system_id` values are file-local and are never used to match across files. |
| **Customization mark** | A persistent annotation on a Target entity that says "the customer changed this on purpose; do not overwrite or delete it." |
| **Change unit** | An `edit_actions` row (or a linked group of rows) that can be staged or unstaged. |
| **Conflict** | A delta item that cannot be applied to Target without a user decision. Conflicts emit no edit_actions. |

> The edit-crud glossary previously defined Reference and Base the other way round. This document is authoritative; `docs/edit-crud/requirements.md` has been aligned.

---

## 2. Decisions taken during design discussion

| # | Decision |
|---|---|
| D1 | Base = common ancestor, Reference = new. `delta = Ref − Base`; `merged = Target + delta`. |
| D2 | Customization marks are stored in the Target **.awsp** (`ui-metadata.json`) and keyed by **natural ids only**. They are loaded into a DB table on upload, written back on download and editable through the API. Only marks in the Target are used. |
| D3 | **Everything** in the DB schema is compared: all data that ends up in the .acdb or .awsp. |
| D4 | The diff result is stored only as `edit_actions` rows (`source = DIFF_TOOL`). Conflicts, warnings, protected and skipped items are returned in API responses and recomputed on demand; they are not persisted. |
| D5 | If a change applies to a Target subgraph that is also used by usecases outside the delta, the change is still applied and a `SHARED_SUBGRAPH_SCOPE` warning is raised. |
| D6 | Usecases match by **exact** GKV only. There is no subset or superset matching. |
| D7 | The merge is committed into Target in place, through a DIFF_MERGE session. |
| D8 | Nothing is fixed automatically. Conflicting items emit no edit_actions. Each conflict carries `fixOptions`, which the user triggers through the existing `POST /apply-fix`. The server re-validates every fix. |
| D9 | Structural matching decides correspondence. Subgraph name/id and module instance id/alias are only tie-breakers. |
| D10 | A diff is applied at most once per DIFF_MERGE session (REQ-TM-06). The session must be **clean** (no edit_actions) when the diff is applied; otherwise the request is rejected with 409. |
| D11 | In 2-way mode, Target-only entities without a customization mark become **UNSTAGED DELETE** proposals. |
| D12 | A new subgraph keeps its Reference natural id when that id is free in Target; otherwise it gets a new id from `NaturalIdRegistry`. The same rule applies to module instance ids, container ids and subsystem ids. This is default behaviour, not a conflict (`NATURAL_ID_REASSIGNED` info). |
| D13 | Calibration payloads are compared, applied and conflicted per **whole parameter blob** in v1. Element-level merge is a later extension. |

---

## 3. Functional requirements

### 3.1 Modes

**REQ-DM-01 (Two-way):** The system shall compare a Reference file with a Target file and propose the changes that make Target equal to Reference, while keeping Target content that has a customization mark.

**REQ-DM-02 (Three-way):** The system shall compute `delta = Ref − Base`, project the delta onto Target and propose `Target + delta`. Target changes made since Base shall be kept unless they conflict with the delta.

**REQ-DM-03 (Create patch):** The system shall export the delta between Base and Reference as a `.arcpatch` file. The caller may restrict the export to a selection of delta items.

**REQ-DM-04 (Apply patch):** The system shall apply a `.arcpatch` file to **any** Target, not only to the Base it was created from.

**REQ-DM-05 (Inspect patch):** The system shall parse and validate a patch and preview its projection onto a Target without writing anything.

**REQ-DM-06 (Compare only):** Two-way and three-way comparison shall be available without a session and without writes (REQ-TM-02).

**REQ-DM-07 (One engine):** 2-way, 3-way, create-patch and apply-patch shall use one matching and projection engine. For any Base, Reference and Target: `threeWay(B,R,T) ≡ applyPatch(createPatch(B,R), T)`.

### 3.2 Matching

**REQ-DM-10:** Cross-file matching shall use natural ids and structure only. File-local `system_id` values shall never be used to match across files.

**REQ-DM-11:** Usecases are the keys. Two usecases correspond when their canonical GKV sets of `(key_id, value_id)` are equal (D6).

**REQ-DM-12:** A subgraph map shall be derived from the usecases that use each subgraph. The map shall support 1:1, 1:N, N:1 and N:M correspondences.

**REQ-DM-13:** When the correspondence is not unique, the best match shall be chosen from statistics collected across all usecases (votes). Low-confidence and ambiguous matches shall be reported.

**REQ-DM-14:** Subgraphs shall be compared by their module graph: modules, data links and control links. This is a DAG, not only a linear chain.

**REQ-DM-15:** Two modules with the same `module_definition_id` (and processor) are treated as the same kind of module. Instance id and alias are tie-breakers only (D9).

**REQ-DM-16:** Containers, subsystems, ports, links, calibration (CKV, TKV, SGKV, VCPM, DKV) and property data shall be matched through the natural keys defined in [design.md §4](design.md#4-matching).

### 3.3 Scope of comparison

**REQ-DM-20:** All tables that are serialized to .acdb or .awsp shall be compared (D3). The per-table scope is listed in §5.

**REQ-DM-21:** Definitions (module, key/value, tag, VCPM, driver, container type, processor) shall be compared. A missing definition in Target may be imported (REQ-DEF-01..07).

**REQ-DM-22:** Calibration payloads shall be compared per whole parameter blob (D13).

### 3.4 Customizations

**REQ-DM-30:** A user shall be able to mark Target entities as customized, with scope `ENTITY`, `SUBTREE` or `CALIBRATION`.

**REQ-DM-31:** Marks shall be stored in the .awsp keyed by natural ids and shall survive download and re-upload (D2).

**REQ-DM-32:** A delta item that would update, delete or create inside a protected entity shall be suppressed and reported as `PROTECTED`, with an `OVERRIDE_PROTECTION` fix option.

**REQ-DM-33:** Marks whose anchor no longer resolves in Target shall be reported as `CUSTOMIZATION_ORPHAN` (info) and shall not be dropped silently.

### 3.5 Target-side handling

**REQ-DM-40:** A delta action whose anchor is missing in Target (because the customer changed or removed it) shall be reported as a conflict (`ANCHOR_NOT_FOUND`, `DELETED_IN_TARGET_MODIFIED_IN_REF`, …) and shall not be applied.

**REQ-DM-41:** A delta action that Target already contains shall be reported as `ALREADY_APPLIED` (info) and shall emit no edit_action.

**REQ-DM-42:** New subgraphs, module instances, containers and subsystems follow D12 for natural id allocation.

**REQ-DM-43:** Dynamic port ids are file-local. Ports created in Target shall be re-allocated through the Target's port id allocator.

### 3.6 Session, staging and commit

**REQ-DM-50:** Diff apply (2-way, 3-way, patch) shall run in a DIFF_MERGE session on Target that has no edit_actions yet (D10). Otherwise it shall be rejected with 409 `SESSION_NOT_CLEAN` or `DIFF_ALREADY_APPLIED`.

**REQ-DM-51:** The caller chooses whether emitted change units start `STAGED` or `UNSTAGED` (REQ-TM-03). The default is `UNSTAGED`.

**REQ-DM-52:** 2-way delete proposals (D11) shall always be `UNSTAGED`.

**REQ-DM-53:** Stage and unstage shall be possible by change id, by linked entity group and by aggregate. Partial selection of an atomic group shall be rejected (REQ-ACG-02). Dependencies shall be expanded automatically and reported (REQ-ST-08..16).

**REQ-DM-54:** Commit applies only STAGED rows (REQ-TM-04). Ending the session discards UNSTAGED rows (REQ-TM-05).

**REQ-DM-55:** Manual edits are allowed during a merge session (REQ-SESS-12). They are written as `MANUAL` and `STAGED`.

### 3.7 Presenting the diff

**REQ-DM-60:** The apply response and `GET diff-merge/changes` shall return a hierarchical change summary with status roll-ups (REQ-CS-01..10).

**REQ-DM-61:** Entity GET APIs with `includeDiff=true` shall show per-entity before/after values for canvas rendering (existing REQ-VD).

**REQ-DM-62:** `GET diff-merge/conflicts` shall return the currently unresolved conflicts and warnings, recomputed from the stored inputs of the session.

### 3.8 Conflicts and fixes

**REQ-DM-70:** Each conflict shall carry one or more `fixOptions` in the existing `IssueFact.fixOptions` shape.

**REQ-DM-71:** A fix is applied through `POST /apply-fix` with `commandType = "ResolveDiffConflictCommand"`. The fix descriptor is self-contained and signed. The server re-checks its preconditions and returns 409 `STALE_FIX` when Target changed since the descriptor was issued.

**REQ-DM-72:** Rows written by a fix are `source = DIFF_TOOL` and `STAGED`.

### 3.9 Non-functional

**REQ-DM-80:** A 3-way merge of files with ~1500 usecases shall complete in under 60 s on the reference machine, using the worker pool for CPU-heavy stages.

**REQ-DM-81:** Results shall be deterministic. The same inputs and matcher version produce the same edit_actions and issues.

**REQ-DM-82:** The patch format shall be versioned (`formatVersion`, `matcherVersion`). Readers reject unknown major versions.

---

## 4. Traceability

| # | Requirement (source) | Covered by |
|---|---|---|
| R1 | Two-way comparison Ref→Target (txt) | REQ-DM-01, design §2 F1, API `compare` / `apply mode=TWO_WAY` |
| R2 | Three-way: Ref − Base = delta; delta + Target = merged (txt) | REQ-DM-02, design §5 slot rules, D1, D7 |
| R3 | Create patch file (txt) | REQ-DM-03, API `create-patch`, patch-file-format.md |
| R4 | Apply patch onto any target (txt) | REQ-DM-04, base excerpt + anchors, API `apply-patch` |
| R5 | Inspect patch before applying | REQ-DM-05, API `inspect-patch` |
| R6 | Subgraph ids / instance ids change between files (txt) | REQ-DM-10, design §4 |
| R7 | Usecases are the keys (txt) | REQ-DM-11, D6 |
| R8 | Subgraph map from usecases; 1:1, 1:N, N:1, N:M (txt) | REQ-DM-12, design §4.3 and worked examples §4.9 |
| R9 | Best match based on statistics (txt) | REQ-DM-13, votes + pass-2 prior |
| R10 | Subgraph comparison by module sequence (txt) | REQ-DM-14, module graph matching |
| R11 | Same ModuleDefinitionId ⇒ same module (txt) | REQ-DM-15 |
| R12 | Same logic for 2-way/3-way/patch (txt) | REQ-DM-07, `AnchorContext` |
| R13 | Patch carries info to map onto any target (txt) | patch `context` block |
| R14 | Delta action not present in target (txt) | REQ-DM-40, REQ-DM-41 |
| R15 | Customer customizations not lost in 2-way (txt) | REQ-DM-30..33, D2 |
| R16 | DB schema updates (brief) | db-schema.md |
| R17 | APIs to present the diff (brief) | REQ-DM-60..62, api.md |
| R18 | Stage / unstage differences (brief) | REQ-DM-53, api.md §5 |
| R19 | 3-way conflicts that can be fixed (brief) | REQ-DM-70..72, design §8 |
| R20 | Hierarchical change summary (REQ-CS-01..10) | REQ-DM-60 |
| R21 | Definition import/update (REQ-DEF-01..07) | REQ-DM-21 |
| R22 | Manual edits during merge (REQ-SESS-12) | REQ-DM-55 |
| R23 | Discard / abandon merge | existing `discard-changes`, `end-session` |
| R24 | Get merged file | existing `commit-changes` + `download-files` |
| R25 | Compare only without session (REQ-TM-02) | REQ-DM-06 |
| R26 | Performance | REQ-DM-80 |
| R27 | Customizations survive save/re-upload | REQ-DM-31 |

---

## 5. Per-table scope matrix

All tables in `ENTITY_NAMES` (`packages/infrastructure/persistence/src/persistence-typeorm-sqllite/entity-schema/entity-table-names.ts`) are covered.

| Area | Tables | Match key | Compared as |
|---|---|---|---|
| Usecases | UseCase, UsecaseGkvValues, UseCaseCategory, UseCaseCategoryJoin | GKV set | CREATE / DELETE usecase; UPDATE alias, aliasId, type, orderedKeys, category |
| Membership | UseCaseSubgraph, UseCaseSubgraphPair | (usecase, matched subgraph[s]) | CREATE / DELETE |
| Subgraphs | Subgraph, SubgraphPropertyData, Sgkv, SgkvValues | structural match (§4.3) | CREATE / DELETE / UPDATE name, property payload, SGKV set |
| Modules | Node, SpfModule, SpfModulePropertiesData | structural match within subgraph pair | CREATE / DELETE / REPLACE / UPDATE alias, container, heapId, property payload |
| Ports | DataPort, ControlPort, Intent | static: (module, io, portId); dynamic: via links | CREATE / DELETE |
| Links | DataLink, ControlLink | (src module, src port, dst module, dst port) | CREATE / DELETE / UPDATE linkType, heapId |
| Subsystem links | SubsystemDataLink, SubsystemControlLink | — | recomputed in Target from canonical links; never compared directly |
| Containers | Container, ContainerPropertyData | vote from member modules | CREATE / DELETE / UPDATE property payload |
| Subsystems | Subsystem, SubsystemFilteredKey | Jaccard of member modules, tie subsystem_id | CREATE / DELETE / UPDATE name, filtered keys |
| Calibration | Ckv, CkvValues, CkvParameterPayload | (module, CKV set, param_id) | CREATE / DELETE CKV; UPDATE payload, uiPersistence |
| Tags | ModuleTagIdMap, Tkv, TkvValues, TkvParameterPayload | (module, tag_id, TKV set, param_id) | same as CKV |
| VCPM | VcpmInstance, VcpmCkv, VcpmCkvValues, VcpmParameterPayload | (subgraph, vcpm module id, CKV set, param_id) | same as CKV |
| Drivers | DriverModule, Dkv, DkvValues, DkvParameterPayload | (driver module id, DKV set, param_id) | same as CKV |
| Definitions | all `*Definition`, `ModuleAttribute`, `ModuleDefinitionMetaData`, `ModuleParameterAttribute`, `ModuleDefinitionContainerTypeLink`, `ModuleDefinitionProcessorLink`, `TagKeyDefLink`, `ContainerType`, `ContainerProperty`, `SubgraphProperty`, `ProcessorDefinition`, `DataPortGroup`, Vcpm/Driver definitions | natural ids (mid+proc, key_id, value_id, tag_id, param_id, …) | CREATE / UPDATE; DELETE only when unreferenced in Target |
| File level | Configuration, ArcDbFile (allow-listed fields), ModuleManagerData | singleton / module definition | UPDATE |
| AWSP metadata | entity_reviewed_at, ui-metadata entries (aliases, uiPersistence, ordered keys, customizations) | natural ids | UPDATE (customizations are never overwritten by Ref) |
| Not compared | Project, EditAction, session tables | — | — |

---

## 6. Out of scope (v1)

- Element-level (field-within-blob) calibration merge (D13).
- Fuzzy GKV matching (D6).
- Automatic conflict resolution (D8).
- HRF-format diff/merge (covered by the HRF design).
- Re-applying a diff inside the same session (D10, REQ-TM-06).
