<!--
Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
SPDX-License-Identifier: BSD-3-Clause
-->

# `.arcpatch` File Format — v1.0

**Date:** 2026-11-29
**Status:** Draft for review
**Related:** [design.md §10](design.md#10-patch-createapply) · [api.md §6](api.md#6-end-to-end-example--create-inspect-and-apply-a-patch)

## 1. Principles

- **Container:** gzip of UTF-8 **canonical JSON** (sorted object keys, no insignificant whitespace). The same delta always produces the same bytes.
- **No system ids.** Everything is expressed as natural ids or **patch-local refs**.
- **Patch-local refs:** `u*` usecase, `s*` subgraph, `m*` module, `c*` container, `ss*` subsystem, `d*` definition. They name entities of the **Base excerpt** (or new entities created by the patch) and are resolved against the Target at apply time.
- **Hints:** natural ids that are not stable across files (`subgraphId`, `instanceId`, `containerId`, `subsystemId`, names, aliases) appear only under `hints`. They are used as tie-breakers (D9) and as preferred ids for new entities (D12).
- **Ids:** hex strings (`"0xA2000000"`). Port ids, processor ids and heap ids are numbers.
- **Blobs:** payloads are referenced by `xxh64:<hex>` and stored once, base64-encoded, in `blobs`. `before` values are hashes only; `after` values reference blobs.
- **Ordering:** `changes` are sorted by `(kind order, anchor)`. The application order at commit is owned by the fixed-order executor, not by the patch.

## 2. Top-level structure

```json
{
  "format": "arc-acdb-patch",
  "formatVersion": "1.0",
  "matcherVersion": "1.0.0",
  "createdAt": "2026-11-29T10:00:00Z",
  "generator": "audioreach-creator-backend",
  "description": "Vendor v2.0 → v2.1",
  "source": {
    "base":      { "fileName": "v2.0.acdb", "acdbVersion": "…", "contentHash": "sha256:…" },
    "reference": { "fileName": "v2.1.acdb", "acdbVersion": "…", "contentHash": "sha256:…" }
  },
  "context": {
    "definitions": [ { "ref": "d1", "kind": "SpfModuleDefinition", "anchor": { "mid": "0x07001000", "proc": 1 } } ],
    "usecases": [
      { "ref": "u1", "gkv": [["0xA2000000","0xA2000001"],["0xA3000000","0xA3000001"]],
        "hints": { "alias": "Speaker Playback" }, "subgraphs": ["s1","s2"], "pairs": [["s1","s2"]] }
    ],
    "subgraphs": [
      { "ref": "s1", "hints": { "subgraphId": "0xB0000001", "name": "Playback_Stream" },
        "propertyHashes": { "0x11": "xxh64:1a2b…" },
        "modules": [
          { "ref": "m1", "def": "d1", "hints": { "instanceId": "0x4001", "alias": "WR_SH_EP" }, "container": "c1",
            "ports": { "in": [], "out": [ { "id": 1, "static": true } ] } },
          { "ref": "m2", "def": { "mid": "0x07001002", "proc": 1 }, "hints": { "instanceId": "0x4002", "alias": "Vol_Ctrl" }, "container": "c1",
            "ports": { "in": [ { "id": 2, "static": true } ], "out": [ { "id": 1, "static": true } ] } }
        ],
        "links": [ { "type": "data", "src": ["m1", 1], "dst": ["m2", 2], "linkType": "NORMAL" } ] }
    ],
    "containers": [ { "ref": "c1", "hints": { "containerId": "0xE0000001" }, "members": ["m1","m2"] } ],
    "subsystems": [ { "ref": "ss1", "hints": { "subsystemId": "0xF0000001", "name": "MDSP" }, "members": ["m1","m2"] } ]
  },
  "changes": [ "…section 4…" ],
  "blobs": { "xxh64:1a2b…": "AQIDBAUGBwg=", "xxh64:9c8d…": "CAcGBQQDAgE=" }
}
```

### 2.1 `context` (Base excerpt)
`context` contains every Base entity touched by a change, plus **one ring of neighbours**:
- the usecases that use a touched subgraph;
- the subgraphs paired with it;
- the modules linked to a touched module.

This gives `ExcerptContext` enough structure to run the same matcher as a 3-way merge. Neighbour subgraphs are included with their module labels and links but without property hashes.

### 2.2 Change entry
| Field | Required | Meaning |
|---|---|---|
| `id` | yes | patch-local change id (`x1`, `x2`, …); also the `deltaItemId` in inspect/apply responses (`di:x1`) |
| `op` | yes | `CREATE` · `DELETE` · `UPDATE` · `REPLACE` |
| `kind` | yes | entity kind (= `ENTITY_NAMES` table of the root row) |
| `anchor` | for DELETE/UPDATE/REPLACE and child CREATEs | where the change applies, in refs and natural ids |
| `ref` | for aggregate CREATEs | new patch-local ref that later changes may use |
| `field` | UPDATE | column (`alias`, `name`, …), `payload`, or an element path for definitions |
| `before` | UPDATE / DELETE | Base value (hash for blobs). Used by the 3-way slot rules. |
| `after` | CREATE / UPDATE / REPLACE | Ref value; nested objects for aggregate content |
| `group` | optional | changes with the same group are applied/staged atomically |
| `requires` | optional | change ids this change depends on |

### 2.3 Versioning
- A minor `formatVersion` bump only adds optional fields; readers ignore unknown fields.
- A major bump is rejected with `PATCH_VERSION_UNSUPPORTED`. `matcherVersion` must have the same major as the server.
- Blob hashes are verified on read; a mismatch returns `PATCH_INVALID`.

## 3. Anchor forms

| Anchor | Example |
|---|---|
| usecase | `{"usecase": "u1"}` (resolved by its GKV in `context`) |
| subgraph | `{"subgraph": "s1"}` |
| module | `{"module": "m2"}` |
| container / subsystem | `{"container": "c1"}`, `{"subsystem": "ss1"}` |
| membership | `{"usecase": "u1", "subgraph": "s5"}` |
| pair | `{"usecase": "u1", "source": "s1", "dest": "s5"}` |
| static port | `{"module": "m2", "io": "in", "port": 2}` |
| dynamic port | `{"module": "m2", "io": "out", "port": {"viaLink": ["m2", 3, "m5", 2]}}` |
| data link | `{"src": ["m1", 1], "dst": ["m2", 2]}` |
| control link | `{"a": ["m1", "0x1"], "b": ["m4", "0x2"]}` |
| calibration | `{"module": "m2", "kv": [["0xA5000000","0xA5000002"]], "paramId": "0x08001007"}` (`kv: []` = default CKV) |
| definition | `{"mid": "0x07001000", "proc": 1}`, `{"keyId": "…", "valueId": "…"}`, `{"tagId": "…"}` |
| file level | `{}` |

## 4. Examples for every action

### 4.1 Usecases
```jsonc
// Add usecase (with membership and pairs; s7 is created by x10, s1 exists in context)
{"id":"x1","op":"CREATE","kind":"UseCase","ref":"u9","group":"g1","requires":["x10"],
 "after":{"gkv":[["0xA2000000","0xA2000003"],["0xA3000000","0xA3000004"]],"alias":"Headset VoIP","aliasId":12,
          "type":"LINKED","orderedKeys":["0xA2000000","0xA3000000"],"category":"Voice",
          "subgraphs":["s1","s7"],"pairs":[["s1","s7"]]}}
// Delete usecase
{"id":"x2","op":"DELETE","kind":"UseCase","anchor":{"usecase":"u3"},"before":{"alias":"Legacy BT"}}
// Update usecase fields
{"id":"x3","op":"UPDATE","kind":"UseCase","anchor":{"usecase":"u1"},"field":"alias","before":"Spkr","after":"Speaker"}
{"id":"x4","op":"UPDATE","kind":"UseCase","anchor":{"usecase":"u1"},"field":"type","before":"LINKED","after":"ISLAND"}
{"id":"x4a","op":"UPDATE","kind":"UseCase","anchor":{"usecase":"u1"},"field":"orderedKeys","before":["0xA3000000","0xA2000000"],"after":["0xA2000000","0xA3000000"]}
{"id":"x4b","op":"UPDATE","kind":"UseCase","anchor":{"usecase":"u1"},"field":"category","before":"Media","after":"Playback"}
// Membership add / remove
{"id":"x5","op":"CREATE","kind":"UseCaseSubgraph","anchor":{"usecase":"u1","subgraph":"s5"}}
{"id":"x6","op":"DELETE","kind":"UseCaseSubgraph","anchor":{"usecase":"u1","subgraph":"s2"}}
// Subgraph pair add / remove
{"id":"x7","op":"CREATE","kind":"UseCaseSubgraphPair","anchor":{"usecase":"u1","source":"s1","dest":"s5"},"requires":["x5"]}
{"id":"x8","op":"DELETE","kind":"UseCaseSubgraphPair","anchor":{"usecase":"u1","source":"s1","dest":"s2"}}
```

### 4.2 Subgraphs
```jsonc
// Add subgraph (with properties, SGKVs, modules and internal links in the same group)
{"id":"x10","op":"CREATE","kind":"Subgraph","ref":"s7","group":"g2",
 "after":{"hints":{"subgraphId":"0xB0000031","name":"Voice_Tx_AEC"},"isImported":false,
          "properties":[{"propertyId":"0x11","blob":"xxh64:1a2b…"}],
          "sgkvs":[[["0xA4000000","0xA4000001"]]],
          "modules":[{"ref":"m30","def":{"mid":"0x07001001","proc":1},"hints":{"instanceId":"0x4030","alias":"AEC"},"container":"c1",
                      "ports":{"in":[{"id":2,"static":true}],"out":[{"id":1,"static":true}]}}],
          "links":[]}}
// Delete subgraph
{"id":"x11","op":"DELETE","kind":"Subgraph","anchor":{"subgraph":"s4"},"before":{"name":"Old_Stream"}}
// Rename
{"id":"x12","op":"UPDATE","kind":"Subgraph","anchor":{"subgraph":"s1"},"field":"name","before":"Playback_Stream","after":"Playback_Stream_v2"}
// Subgraph property payload
{"id":"x13","op":"UPDATE","kind":"SubgraphPropertyData","anchor":{"subgraph":"s1","propertyId":"0x11"},"field":"payload","before":"xxh64:1a2b…","after":"xxh64:9c8d…"}
// SGKV add / remove
{"id":"x14","op":"CREATE","kind":"Sgkv","anchor":{"subgraph":"s1","kv":[["0xA4000000","0xA4000002"]]}}
{"id":"x15","op":"DELETE","kind":"Sgkv","anchor":{"subgraph":"s1","kv":[["0xA4000000","0xA4000001"]]}}
```

### 4.3 Modules
```jsonc
// Add module
{"id":"x20","op":"CREATE","kind":"SpfModule","ref":"m20","anchor":{"subgraph":"s1"},"group":"g3",
 "after":{"def":{"mid":"0x07001007","proc":1},"hints":{"instanceId":"0x4020","alias":"MFC"},"container":"c1","heapId":null,
          "ports":{"in":[{"id":2,"static":true}],"out":[{"id":1,"static":true}]},
          "properties":[{"propertyId":"0x3","blob":"xxh64:4e5f…"}]}}
// Delete module (its links must be deleted too)
{"id":"x21","op":"DELETE","kind":"SpfModule","anchor":{"module":"m2"},"requires":["x41"],"before":{"def":{"mid":"0x07001002","proc":1}}}
// Update alias / container / heap
{"id":"x22","op":"UPDATE","kind":"SpfModule","anchor":{"module":"m1"},"field":"alias","before":"WR_SH_EP","after":"WR_EP"}
{"id":"x23","op":"UPDATE","kind":"SpfModule","anchor":{"module":"m2"},"field":"container","before":"c1","after":"c2"}
{"id":"x24","op":"UPDATE","kind":"SpfModule","anchor":{"module":"m2"},"field":"heapId","before":null,"after":2}
// Replace (definition changed at the same position): expands to DELETE + CREATE in one group, links re-pointed
{"id":"x25","op":"REPLACE","kind":"SpfModule","anchor":{"module":"m3"},"group":"g4",
 "before":{"def":{"mid":"0x07001010","proc":1}},
 "after":{"def":{"mid":"0x07001011","proc":1},"hints":{"instanceId":"0x4003","alias":"EQ_v2"},"container":"c1",
          "ports":{"in":[{"id":2,"static":true}],"out":[{"id":1,"static":true}]}}}
// Module property payload
{"id":"x26","op":"UPDATE","kind":"SpfModulePropertiesData","anchor":{"module":"m1","propertyId":"0x3"},"field":"payload","before":"xxh64:4e5f…","after":"xxh64:6a7b…"}
```

### 4.4 Ports and intents
```jsonc
// Add dynamic data port (id re-allocated in Target; idHint is only a preference)
{"id":"x30","op":"CREATE","kind":"DataPort","anchor":{"module":"m2","io":"out"},"after":{"idHint":3,"static":false,"name":"out_3"}}
// Remove dynamic data port (identified through the link that used it in Base)
{"id":"x31","op":"DELETE","kind":"DataPort","anchor":{"module":"m2","io":"out","port":{"viaLink":["m2",3,"m5",2]}}}
// Add / remove intent on a control port
{"id":"x32","op":"CREATE","kind":"Intent","anchor":{"module":"m1","controlPort":"0x1","intentId":"0x0800110A"}}
{"id":"x33","op":"DELETE","kind":"Intent","anchor":{"module":"m1","controlPort":"0x1","intentId":"0x08001109"}}
```

### 4.5 Links
```jsonc
// Data link add / delete / update
{"id":"x40","op":"CREATE","kind":"DataLink","anchor":{"src":["m1",1],"dst":["m20",2]},"after":{"linkType":"NORMAL"},"requires":["x20"]}
{"id":"x41","op":"DELETE","kind":"DataLink","anchor":{"src":["m1",1],"dst":["m2",2]}}
{"id":"x42","op":"UPDATE","kind":"DataLink","anchor":{"src":["m1",1],"dst":["m2",2]},"field":"linkType","before":"NORMAL","after":"EC"}
// Inter-subgraph link (endpoints in different subgraphs of a pair)
{"id":"x45","op":"CREATE","kind":"DataLink","anchor":{"src":["m2",1],"dst":["m40",2]},"after":{"linkType":"INTER_USECASE"}}
// Control link add / delete / update
{"id":"x43","op":"CREATE","kind":"ControlLink","anchor":{"a":["m1","0x1"],"b":["m4","0x2"]},"after":{"heapId":0,"linkType":"NORMAL","intents":["0x0800110A"]}}
{"id":"x44","op":"DELETE","kind":"ControlLink","anchor":{"a":["m1","0x1"],"b":["m4","0x2"]}}
{"id":"x46","op":"UPDATE","kind":"ControlLink","anchor":{"a":["m1","0x1"],"b":["m4","0x2"]},"field":"heapId","before":0,"after":1}
```
Subsystem data/control links are **never** in a patch. They are recomputed in the Target from the canonical links and subsystem membership.

### 4.6 Containers and subsystems
```jsonc
{"id":"x50","op":"CREATE","kind":"Container","ref":"c9","group":"g5",
 "after":{"hints":{"containerId":"0xE0000009"},"properties":[{"propertyId":"0x2","blob":"xxh64:…"}]}}
{"id":"x54","op":"DELETE","kind":"Container","anchor":{"container":"c3"}}
{"id":"x51","op":"UPDATE","kind":"ContainerPropertyData","anchor":{"container":"c1","propertyId":"0x2"},"field":"payload","before":"xxh64:…","after":"xxh64:…"}
{"id":"x52","op":"CREATE","kind":"Subsystem","ref":"ss2",
 "after":{"hints":{"subsystemId":"0xF0000002"},"name":"ADSP","parent":null,"members":["m1","m2"],"filteredKeys":["0xA2000000"]}}
{"id":"x53","op":"UPDATE","kind":"Subsystem","anchor":{"subsystem":"ss1"},"field":"name","before":"MDSP","after":"MDSP_v2"}
{"id":"x55","op":"CREATE","kind":"SubsystemFilteredKey","anchor":{"subsystem":"ss1","keyId":"0xA3000000"}}
{"id":"x56","op":"DELETE","kind":"Subsystem","anchor":{"subsystem":"ss3"}}
```

### 4.7 Calibration
```jsonc
// CKV add (all its parameter payloads) / delete
{"id":"x60","op":"CREATE","kind":"Ckv","anchor":{"module":"m2","kv":[["0xA5000000","0xA5000003"]]},"group":"g6",
 "after":{"payloads":[{"paramId":"0x08001007","blob":"xxh64:…"}],"uiPersistence":null}}
{"id":"x61","op":"DELETE","kind":"Ckv","anchor":{"module":"m2","kv":[["0xA5000000","0xA5000001"]]}}
// CKV payload update (whole parameter blob, D13)
{"id":"x62","op":"UPDATE","kind":"CkvParameterPayload","anchor":{"module":"m2","kv":[["0xA5000000","0xA5000002"]],"paramId":"0x08001007"},
 "field":"payload","before":"xxh64:11…","after":"xxh64:22…"}
// uiPersistence of the default CKV
{"id":"x63","op":"UPDATE","kind":"Ckv","anchor":{"module":"m2","kv":[]},"field":"uiPersistence","before":null,"after":"xxh64:…"}
// Tag on module + TKV payload
{"id":"x64","op":"CREATE","kind":"ModuleTagIdMap","anchor":{"module":"m1","tagId":"0xC0000004"}}
{"id":"x65","op":"UPDATE","kind":"TkvParameterPayload","anchor":{"module":"m1","tagId":"0xC0000004","kv":[["0xA6000000","0x1"]],"paramId":"0x08001A00"},
 "field":"payload","before":"xxh64:…","after":"xxh64:…"}
{"id":"x69","op":"CREATE","kind":"Tkv","anchor":{"module":"m1","tagId":"0xC0000004","kv":[["0xA6000000","0x2"]]},
 "after":{"payloads":[{"paramId":"0x08001A00","blob":"xxh64:…"}]}}
// VCPM
{"id":"x66","op":"UPDATE","kind":"VcpmParameterPayload","anchor":{"subgraph":"s1","vcpmMid":"0x0700104A","kv":[["0xA7000000","0x2"]],"paramId":"0x0800104B"},
 "field":"payload","before":"xxh64:…","after":"xxh64:…"}
{"id":"x66a","op":"CREATE","kind":"VcpmInstance","anchor":{"subgraph":"s1","vcpmMid":"0x0700104A"},
 "after":{"ckvs":[{"kv":[],"payloads":[{"paramId":"0x0800104B","blob":"xxh64:…"}]}]}}
// Driver module / DKV
{"id":"x67","op":"CREATE","kind":"DriverModule","anchor":{"mid":"0x00010001"},"after":{"dkvs":[{"kv":[],"payloads":[{"paramId":"0x1","blob":"xxh64:…"}]}]}}
{"id":"x68","op":"UPDATE","kind":"DkvParameterPayload","anchor":{"mid":"0x00010001","kv":[],"paramId":"0x1"},"field":"payload","before":"xxh64:…","after":"xxh64:…"}
```

### 4.8 Definitions
```jsonc
// Import a module definition (all sub-tables inside "after")
{"id":"x70","op":"CREATE","kind":"SpfModuleDefinition","anchor":{"mid":"0x07001001","proc":1},
 "after":{"name":"AEC","displayName":"Echo Canceller",
          "parameters":[{"paramId":"0x08001001","name":"ENABLE","maxSize":4,"elementsStructure":{"…":"…"},"defaultBlob":"xxh64:…"}],
          "dataPorts":[{"id":1,"io":"OUTPUT","name":"out"}],"controlPorts":[{"id":"0x1","intents":["0x0800110A"]}],
          "properties":[{"propertyId":"0x3","name":"…"}],"attributes":[{"name":"…","value":"…"}],"metaData":{"…":"…"},
          "containerTypes":["0x0B001000"],"processors":[1]}}
// Update definition field / parameter element structure
{"id":"x71","op":"UPDATE","kind":"SpfModuleDefinition","anchor":{"mid":"0x07001000","proc":1},"field":"displayName","before":"Writer","after":"Shared-mem Writer"}
{"id":"x72","op":"UPDATE","kind":"SpfModuleParameterDefinition","anchor":{"mid":"0x07001000","proc":1,"paramId":"0x08001007"},
 "field":"elements[gain]","before":{"type":"int16","min":-90,"max":0},"after":{"type":"int16","min":-96,"max":6}}
// Key / value / tag definitions
{"id":"x73","op":"CREATE","kind":"ValueDefinition","anchor":{"keyId":"0xA5000000","valueId":"0xA5000003"},"after":{"name":"VOL_STEP_3"}}
{"id":"x74","op":"CREATE","kind":"KeyDefinition","anchor":{"keyId":"0xA8000000"},"after":{"name":"NEW_KEY","isCalibrationKey":true,"values":[{"valueId":"0x1","name":"ON"}]}}
{"id":"x75","op":"CREATE","kind":"TagDefinition","anchor":{"tagId":"0xC0000009"},"after":{"name":"TAG_X","keys":["0xA6000000"]}}
{"id":"x77","op":"UPDATE","kind":"KeyDefinition","anchor":{"keyId":"0xA5000000"},"field":"name","before":"VOLUME","after":"VOLUME_IDX"}
// Delete a definition (applied only if nothing in Target references it; otherwise MODIFIED_IN_TARGET_DELETED_IN_REF)
{"id":"x76","op":"DELETE","kind":"SpfModuleDefinition","anchor":{"mid":"0x07001999","proc":1}}
```

### 4.9 File level
```jsonc
{"id":"x80","op":"UPDATE","kind":"Configuration","anchor":{},"field":"<column>","before":"…","after":"…"}
{"id":"x81","op":"UPDATE","kind":"ArcDbFile","anchor":{},"field":"uiSwitchesJson","before":{"…":"…"},"after":{"…":"…"}}
{"id":"x82","op":"UPDATE","kind":"ModuleManagerData","anchor":{"mid":"0x07001000","proc":1},"field":"<column>","before":"…","after":"…"}
```

## 5. Applying a patch (summary)

1. Decode the patch and verify the version and blob hashes.
2. Build an `ExcerptContext` from `context`.
3. Match the excerpt against the Target with the same matcher as 3-way (usecase GKV first, then subgraph and module structure).
4. Classify each change with the slot rules, using `before` as the Base value.
5. Stage the emitted items, and return the issues with fix descriptors. For PATCH sessions, fix descriptors reference blobs in the stored patch.
