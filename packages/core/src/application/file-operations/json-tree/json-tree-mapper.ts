/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '../../../shared/types/logger.interface.js';
import type {DownloadEntities} from '../../ports/persistence/query-services/bulk-read/bulk-read-query-service.js';
import type {WorkspaceJsonDocuments} from '../download-file/download-file.query.js';
import type {ElementData} from '../../../domain/entities/definitions/common/types/element-data.js';
import type {
  NaturalIdEntry,
  NaturalIdGenerationPort,
} from '../../ports/id-generation/natural-id-generation.port.js';
import {NaturalIdType} from '../../../domain/services/natural-id-generator/natural-id-type.js';
import {
  convertParamDefinition,
  parseParameterData,
} from '../../usecase-designer/shared/parse-elements.js';
import {serializeParameterData} from '../../usecase-designer/shared/serialize-elements.js';
import {BinaryUtils} from '../../../shared/utilities/binary-utils.js';

export interface JsonTreeInput {
  readonly documents: ReadonlyMap<string, unknown>;
  readonly workspaceDocuments: WorkspaceJsonDocuments;
}

type JsonRecord = Record<string, unknown>;
type JsonOutput = ReadonlyMap<string, string>;
type ConfigInput = Extract<ElementData, {type: 'ConfigElement'}>;

function bytesToBase64(bytes: Uint8Array): string {
  return traceDebugFunction('bytesToBase64', {bytes: bytes}, () => {
    const alphabet =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
    const chunks = new Array<string>(Math.ceil(bytes.byteLength / 3));
    let chunkIndex = 0;
    for (let offset = 0; offset < bytes.byteLength; offset += 3) {
      const first = bytes[offset]!;
      const second = bytes[offset + 1];
      const third = bytes[offset + 2];
      chunks[chunkIndex++] =
        alphabet[first >> 2]! +
        alphabet[((first & 0x03) << 4) | ((second ?? 0) >> 4)]! +
        (second === undefined
          ? '='
          : alphabet[((second & 0x0f) << 2) | ((third ?? 0) >> 6)]!) +
        (third === undefined ? '=' : alphabet[third & 0x3f]!);
    }
    return chunks.join('');
  });
}

function hex(id: number): string {
  return traceDebugFunction('hex', {id: id}, () => {
    return BinaryUtils.toHexString(id);
  });
}

function sanitizeName(value: string): string {
  return traceDebugFunction('sanitizeName', {value: value}, () => {
    let safe = value
      .replace(/[\x00-\x1f\s,/\\:*?"<>|]+/g, '_')
      .replace(/_+/g, '_')
      .replace(/^_+|_+$/g, '')
      .replace(/\.+$/g, '');
    if (!safe || safe === '.' || safe === '..') return '';
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe)) {
      safe = `_${safe}`;
    }
    return safe;
  });
}

function fileName(value: string): string {
  return traceDebugFunction('fileName', {value: value}, () => {
    const safe = sanitizeName(value);
    return safe.length > 0 && safe !== '.' && safe !== '..' ? safe : 'unnamed';
  });
}

function uniqueName(candidate: string, used: Set<string>): string {
  return traceDebugFunction(
    'uniqueName',
    {candidate: candidate, used: used},
    () => {
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
      let suffix = 2;
      while (used.has(`${candidate}_${suffix}`)) suffix += 1;
      const result = `${candidate}_${suffix}`;
      used.add(result);
      return result;
    },
  );
}

function sourceOrdered<T>(
  values: readonly T[],
  getSourceOrder: (value: T) => number | undefined,
): T[] {
  return traceDebugFunction(
    'sourceOrdered',
    {values: values, getSourceOrder: getSourceOrder},
    () => {
      if (
        !values.some(value => {
          return traceDebugFunction(
            'callback@88:20',
            {value: value},
            () => getSourceOrder(value) !== undefined,
          );
        })
      ) {
        return [...values];
      }
      return values
        .map((value, index) => {
          return traceDebugFunction(
            'callback@92:10',
            {value: value, index: index},
            () => ({value, index, order: getSourceOrder(value)}),
          );
        })
        .sort((left, right) => {
          return traceDebugFunction(
            'callback@93:11',
            {left: left, right: right},
            () => {
              const leftOrder = left.order ?? Number.MAX_SAFE_INTEGER;
              const rightOrder = right.order ?? Number.MAX_SAFE_INTEGER;
              return leftOrder - rightOrder || left.index - right.index;
            },
          );
        })
        .map(item => {
          return traceDebugFunction(
            'callback@98:10',
            {item: item},
            () => item.value,
          );
        });
    },
  );
}

function json(value: unknown): string {
  return traceDebugFunction('json', {value: value}, () => {
    return `${JSON.stringify(value, null, 2)}\n`;
  });
}

const outputPathKeys = new WeakMap<Map<string, string>, Set<string>>();

function setOutputFile(
  output: Map<string, string>,
  relativePath: string,
  content: string,
): void {
  return traceDebugFunction(
    'setOutputFile',
    {output: output, relativePath: relativePath, content: content},
    () => {
      const normalizedPath = relativePath.replaceAll('\\', '/').toLowerCase();
      let normalizedPaths = outputPathKeys.get(output);
      if (!normalizedPaths) {
        normalizedPaths = new Set(
          [...output.keys()].map(key => {
            return traceDebugFunction('callback@116:30', {key: key}, () =>
              key.replaceAll('\\', '/').toLowerCase(),
            );
          }),
        );
        outputPathKeys.set(output, normalizedPaths);
      }
      if (normalizedPaths.has(normalizedPath)) {
        throw new Error(
          `Generated JSON path collides on a case-insensitive filesystem: '${relativePath}'.`,
        );
      }
      normalizedPaths.add(normalizedPath);
      output.set(relativePath, content);
    },
  );
}

function setUnique(
  target: JsonRecord,
  key: string,
  value: unknown,
  label: string,
): void {
  return traceDebugFunction(
    'setUnique',
    {target: target, key: key, value: value, label: label},
    () => {
      if (Object.hasOwn(target, key)) {
        throw new Error(`${label} contains duplicate name '${key}'.`);
      }
      target[key] = value;
    },
  );
}

function records(value: unknown, label: string): JsonRecord[] {
  return traceDebugFunction('records', {value: value, label: label}, () => {
    if (
      !Array.isArray(value) ||
      value.some(item => {
        return traceDebugFunction(
          'callback@145:7',
          {item: item},
          () =>
            typeof item !== 'object' || item === null || Array.isArray(item),
        );
      })
    ) {
      throw new Error(`${label} must be an array of objects.`);
    }
    return value as JsonRecord[];
  });
}

function getObject(value: unknown): JsonRecord {
  return traceDebugFunction('getObject', {value: value}, () => {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
      ? (value as JsonRecord)
      : {};
  });
}

function requiredString(
  record: JsonRecord,
  property: string,
  label: string,
): string {
  return traceDebugFunction(
    'requiredString',
    {record: record, property: property, label: label},
    () => {
      const value = record[property];
      if (typeof value !== 'string')
        throw new Error(`${label} is missing string '${property}'.`);
      return value;
    },
  );
}

function naturalId(value: unknown, label: string): number {
  return traceDebugFunction('naturalId', {value: value, label: label}, () => {
    if (
      typeof value === 'number' &&
      Number.isSafeInteger(value) &&
      value >= 0 &&
      value <= 0xffffffff
    ) {
      return value;
    }
    if (typeof value === 'string') {
      const parsed = /^0x[\da-f]+$/i.test(value)
        ? Number.parseInt(value.slice(2), 16)
        : Number.parseInt(value, 10);
      if (Number.isSafeInteger(parsed) && parsed >= 0 && parsed <= 0xffffffff) {
        return parsed;
      }
    }
    throw new Error(`${label} is not a valid natural ID.`);
  });
}

function elementInput(definition: JsonRecord, rawValue: unknown): ElementData {
  return traceDebugFunction(
    'elementInput',
    {definition: definition, rawValue: rawValue},
    () => {
      const elementType = String(definition['elementType'] ?? '');
      const name = String(definition['name'] ?? 'value');
      const value =
        typeof rawValue === 'object' &&
        rawValue !== null &&
        !Array.isArray(rawValue) &&
        typeof (rawValue as JsonRecord)['value'] === 'string'
          ? (rawValue as JsonRecord)['value']
          : rawValue;
      if (elementType === 'ConfigElement') {
        if (typeof value !== 'string' && typeof value !== 'number') {
          throw new Error(`Payload value '${name}' must be a scalar string.`);
        }
        return {
          type: 'ConfigElement',
          name,
          value: String(value),
          dataType: String(
            definition['dataType'] ?? 'RawData',
          ) as ConfigInput['dataType'],
          isReadOnly: false,
        } as unknown as ElementData;
      }
      if (elementType === 'Struct') {
        const object =
          typeof value === 'object' && value !== null && !Array.isArray(value)
            ? (value as JsonRecord)
            : {};
        const children = records(
          definition['elements'],
          `Struct '${name}' elements`,
        );
        return {
          type: 'Struct',
          name,
          structType: String(definition['structureType'] ?? name),
          isReadOnly: false,
          value: children.map(child => {
            return traceDebugFunction('callback@228:27', {child: child}, () =>
              elementInput(child, object[String(child['name'] ?? '')]),
            );
          }),
        } as unknown as ElementData;
      }
      if (elementType === 'ElementArray' || elementType === 'StructArray') {
        if (!Array.isArray(value))
          throw new Error(`Payload value '${name}' must be an array.`);
        const template = definition['template'];
        if (
          typeof template !== 'object' ||
          template === null ||
          Array.isArray(template)
        ) {
          throw new Error(
            `Array definition '${name}' is missing its template.`,
          );
        }
        return {
          type: 'ElementArray',
          name,
          template: [],
          isReadOnly: false,
          value: value.map(item => {
            return traceDebugFunction('callback@249:24', {item: item}, () =>
              elementInput(template as JsonRecord, item),
            );
          }),
        } as unknown as ElementData;
      }
      throw new Error(
        `Payload definition '${name}' has unsupported type '${elementType}'.`,
      );
    },
  );
}

function encodePayload(
  value: unknown,
  elementsStructure: string,
  label: string,
): Uint8Array {
  return traceDebugFunction(
    'encodePayload',
    {value: value, elementsStructure: elementsStructure, label: label},
    () => {
      const source =
        typeof value === 'object' && value !== null && !Array.isArray(value)
          ? (value as JsonRecord)
          : {};
      const normalized = convertParamDefinition(
        elementsStructure,
      ) as unknown as JsonRecord[];
      const elements = normalized.map(definition => {
        return traceDebugFunction(
          'callback@269:35',
          {definition: definition},
          () =>
            elementInput(definition, source[String(definition['name'] ?? '')]),
        );
      });
      const result = serializeParameterData({elementsStructure}, elements);
      if (!result.ok)
        throw new Error(`${label} cannot be encoded: ${result.error}`);
      return result.value;
    },
  );
}

function keyValuesFromText(
  text: string,
  definitions: JsonRecord[],
  label: string,
): {keyIds: number[]; valueIds: number[]} {
  return traceDebugFunction(
    'keyValuesFromText',
    {text: text, definitions: definitions, label: label},
    () => {
      if (text.length === 0) return {keyIds: [], valueIds: []};
      const keyIds: number[] = [];
      const valueIds: number[] = [];
      for (const pair of text.split(',')) {
        const separator = pair.indexOf(':');
        if (separator <= 0 || separator === pair.length - 1) {
          throw new Error(`${label} contains malformed key/value '${pair}'.`);
        }
        const keyName = pair.slice(0, separator).trim();
        const valueName = pair.slice(separator + 1).trim();
        const key = definitions.find(item => {
          return traceDebugFunction(
            'callback@293:34',
            {item: item},
            () => item['name'] === keyName,
          );
        });
        if (!key)
          throw new Error(
            `${label} cannot resolve key '${keyName}' in workspace definitions.`,
          );
        const value = records(
          key['values'],
          `${label} key '${keyName}' values`,
        ).find(item => {
          return traceDebugFunction(
            'callback@301:12',
            {item: item},
            () => item['name'] === valueName,
          );
        });
        if (!value)
          throw new Error(
            `${label} cannot resolve value '${valueName}' for key '${keyName}' in workspace definitions.`,
          );
        keyIds.push(naturalId(key['id'], `${label} key '${keyName}' id`));
        valueIds.push(
          naturalId(value['id'], `${label} value '${valueName}' id`),
        );
      }
      return {keyIds, valueIds};
    },
  );
}

function keyValueText(
  keyIds: readonly number[],
  valueIds: readonly number[],
  definitions: NonNullable<DownloadEntities['keyDefinitions']>,
): string {
  return traceDebugFunction(
    'keyValueText',
    {keyIds: keyIds, valueIds: valueIds, definitions: definitions},
    () => {
      return keyIds
        .map((keyId, index) => {
          return traceDebugFunction(
            'callback@318:10',
            {keyId: keyId, index: index},
            () => {
              const key = definitions.find(item => {
                return traceDebugFunction(
                  'callback@319:36',
                  {item: item},
                  () => item.keyNaturalId === keyId,
                );
              });
              if (!key)
                throw new Error(
                  `Key ${hex(keyId)} has no workspace definition.`,
                );
              const valueId = valueIds[index];
              const value = key.values.find(item => {
                return traceDebugFunction(
                  'callback@323:37',
                  {item: item},
                  () => item.valueNaturalId === valueId,
                );
              });
              if (!value) {
                throw new Error(
                  `Value ${hex(valueId ?? 0)} has no definition for key '${key.name}'.`,
                );
              }
              return `${key.name}:${value.name}`;
            },
          );
        })
        .join(',');
    },
  );
}

function keyValueTextForValues(
  valueIds: readonly number[],
  definitions: NonNullable<DownloadEntities['keyDefinitions']>,
): string {
  return traceDebugFunction(
    'keyValueTextForValues',
    {valueIds: valueIds, definitions: definitions},
    () => {
      return valueIds
        .map(valueId => {
          return traceDebugFunction(
            'callback@339:10',
            {valueId: valueId},
            () => {
              for (const key of definitions) {
                const value = key.values.find(item => {
                  return traceDebugFunction(
                    'callback@341:39',
                    {item: item},
                    () => item.valueNaturalId === valueId,
                  );
                });
                if (value) return `${key.name}:${value.name}`;
              }
              return hex(valueId);
            },
          );
        })
        .join(', ');
    },
  );
}

function isEcDataLink(
  entities: DownloadEntities,
  sourceInstanceId: number,
  sourcePortId: number,
  destinationInstanceId: number,
  destinationPortId: number,
): boolean {
  return traceDebugFunction(
    'isEcDataLink',
    {
      entities: entities,
      sourceInstanceId: sourceInstanceId,
      sourcePortId: sourcePortId,
      destinationInstanceId: destinationInstanceId,
      destinationPortId: destinationPortId,
    },
    () => {
      return (entities.uiDataLinks ?? []).some(link => {
        return traceDebugFunction(
          'callback@357:5',
          {link: link},
          () =>
            link.linkType === 'EC' &&
            link.sourceInstanceNaturalId === sourceInstanceId &&
            link.sourcePortNaturalId === sourcePortId &&
            link.destinationInstanceNaturalId === destinationInstanceId &&
            link.destinationPortNaturalId === destinationPortId,
        );
      });
    },
  );
}

function elementValue(
  element: Record<string, unknown>,
  debug: boolean,
): unknown {
  return traceDebugFunction(
    'elementValue',
    {element: element, debug: debug},
    () => {
      switch (element['type']) {
        case 'ConfigElement': {
          const value = String(element['value'] ?? '');
          if (!debug) return value;
          const rangeList = Array.isArray(element['rangeList'])
            ? (element['rangeList'] as Array<Record<string, unknown>>)
            : [];
          const valueName = rangeList.find(item => {
            return traceDebugFunction(
              'callback@378:9',
              {item: item},
              () => String(item['value']) === value,
            );
          })?.['name'];
          const hexValue =
            typeof element['encodedHex'] === 'string'
              ? element['encodedHex']
              : undefined;
          return hexValue || valueName
            ? {
                value,
                ...(hexValue ? {hex: hexValue} : {}),
                ...(valueName ? {valueName: String(valueName)} : {}),
              }
            : value;
        }
        case 'Struct': {
          const output: JsonRecord = {};
          const children = Array.isArray(element['value'])
            ? (element['value'] as Array<Record<string, unknown>>)
            : [];
          for (const child of children) {
            const name = String(child['name'] ?? 'value');
            if (Object.hasOwn(output, name)) {
              throw new Error(
                `Payload contains a duplicate element name '${name}'.`,
              );
            }
            output[name] = elementValue(child, debug);
          }
          return output;
        }
        case 'ElementArray': {
          const children = Array.isArray(element['value'])
            ? (element['value'] as Array<Record<string, unknown>>)
            : [];
          if (
            children.every(child => {
              return traceDebugFunction(
                'callback@412:26',
                {child: child},
                () => child['type'] === 'ConfigElement',
              );
            })
          ) {
            return children.map(child => {
              return traceDebugFunction('callback@413:29', {child: child}, () =>
                elementValue(child, debug),
              );
            });
          }
          return children.map(child => {
            return traceDebugFunction('callback@415:27', {child: child}, () =>
              elementValue(child, debug),
            );
          });
        }
        default:
          throw new Error(
            `Unsupported parsed parameter element '${String(element['type'])}'.`,
          );
      }
    },
  );
}

function simplifyPayload(
  payload: Uint8Array,
  structure: string | undefined,
  debug: boolean,
): JsonRecord {
  return traceDebugFunction(
    'simplifyPayload',
    {payload: payload, structure: structure, debug: debug},
    () => {
      if (!structure) {
        if (payload.byteLength === 0) return {};
        throw new Error(
          'A non-empty binary payload has no matching definition.',
        );
      }
      const elements = parseParameterData(
        payload,
        structure,
      ) as unknown as Array<Record<string, unknown>>;
      if (
        elements.length === 1 &&
        elements[0]?.['name'] === 'Failed to parse payload'
      ) {
        throw new Error(
          'Unable to decode a parameter payload using its definition.',
        );
      }
      const result: JsonRecord = {};
      for (const element of elements) {
        const name = String(element['name'] ?? 'value');
        if (Object.hasOwn(result, name)) {
          throw new Error(
            `Payload contains a duplicate element name '${name}'.`,
          );
        }
        result[name] = elementValue(element, debug);
      }
      return result;
    },
  );
}

interface NamedModule {
  readonly name: string;
  readonly moduleId: number;
  readonly containerId: number;
  readonly inPorts: Map<number, string>;
  readonly outPorts: Map<number, string>;
  readonly controlPorts: Map<number, string>;
}

interface NamedSubgraph {
  readonly id: number;
  readonly name: string;
  readonly modules: Map<number, NamedModule>;
}

export class JsonTreeWriter {
  write(entities: DownloadEntities, debug: boolean): JsonOutput {
    return traceDebugFunction(
      'write',
      {entities: entities, debug: debug},
      () => {
        const output = new Map<string, string>();
        const keys = entities.keyDefinitions ?? [];
        const subgraphModels = sourceOrdered(
          entities.subgraphData ?? [],
          item => {
            return traceDebugFunction(
              'callback@476:7',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          },
        );
        const uiSubgraphs = entities.uiSubgraphs ?? [];
        const uiModules = entities.uiModules ?? [];
        const moduleDefinitions = entities.spfModuleDefinitions ?? [];
        const usecases = sourceOrdered(entities.usecaseData ?? [], item => {
          return traceDebugFunction(
            'callback@483:7',
            {item: item},
            () => item.systemId,
          );
        });
        const keyById = new Map(
          keys.map(item => {
            return traceDebugFunction('callback@485:38', {item: item}, () => [
              item.keyNaturalId,
              item,
            ]);
          }),
        );
        const subgraphNames = new Map<number, string>();
        const namedSubgraphs = new Map<number, NamedSubgraph>();
        const subgraphNameUsage = new Set<string>();

        for (const subgraph of subgraphModels) {
          const ui = uiSubgraphs.find(item => {
            return traceDebugFunction(
              'callback@492:9',
              {item: item},
              () => item.subgraphNaturalId === subgraph.naturalId,
            );
          });
          const sanitized =
            sanitizeName(ui?.name.trim() ?? '') || hex(subgraph.naturalId);
          const candidate = subgraphNameUsage.has(sanitized)
            ? hex(subgraph.naturalId) + '_' + sanitized
            : sanitized;
          const resolved = uniqueName(candidate, subgraphNameUsage);
          subgraphNames.set(subgraph.naturalId, resolved);
        }

        for (const subgraph of subgraphModels) {
          const resolved = subgraphNames.get(subgraph.naturalId)!;
          const modules = new Map<number, NamedModule>();
          const occurrences = new Map<number, number>();
          const moduleNames = new Set<string>();
          for (const module of sourceOrdered(subgraph.modules, item => {
            return traceDebugFunction(
              'callback@510:9',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          })) {
            const definition = moduleDefinitions.find(item => {
              return traceDebugFunction(
                'callback@513:11',
                {item: item},
                () => item.naturalId === module.moduleNaturalId,
              );
            });
            if (!definition) {
              throw new Error(
                `Module definition ${hex(module.moduleNaturalId)} is missing.`,
              );
            }
            const occurrence =
              (occurrences.get(module.moduleNaturalId) ?? 0) + 1;
            occurrences.set(module.moduleNaturalId, occurrence);
            const uiModule = uiModules.find(item => {
              return traceDebugFunction(
                'callback@523:11',
                {item: item},
                () => item.instanceNaturalId === module.instanceNaturalId,
              );
            });
            const moduleTypeName = fileName(
              definition?.displayName ||
                definition?.name ||
                hex(module.moduleNaturalId),
            );
            const alias = sanitizeName(uiModule?.aliasName ?? '');
            const candidate = alias ? alias : `${moduleTypeName}_${occurrence}`;
            const name = uniqueName(candidate, moduleNames);
            const definitionPorts = definition?.portGroups ?? [];
            const inPorts = new Map<number, string>();
            const outPorts = new Map<number, string>();
            for (const group of definitionPorts) {
              const target = group.portIoType === 'Input' ? inPorts : outPorts;
              for (const port of group.ports)
                target.set(
                  port.portNaturalId,
                  port.name || hex(port.portNaturalId),
                );
            }
            const controlPorts = new Map<number, string>();
            for (const port of definition?.staticControlPorts ?? []) {
              controlPorts.set(
                port.portNaturalId,
                port.portName || hex(port.portNaturalId),
              );
            }
            modules.set(module.instanceNaturalId, {
              name,
              moduleId: module.moduleNaturalId,
              containerId: module.containerNaturalId,
              inPorts,
              outPorts,
              controlPorts,
            });
          }
          namedSubgraphs.set(subgraph.naturalId, {
            id: subgraph.naturalId,
            name: resolved,
            modules,
          });
        }

        for (const subgraph of subgraphModels) {
          const resolved = subgraphNames.get(subgraph.naturalId)!;
          const modules = namedSubgraphs.get(subgraph.naturalId)!.modules;
          const spfProperties: JsonRecord = {};
          const driverProperties: JsonRecord = {};
          const taggedProperties = [
            ...subgraph.spfProperties.map(property => ({
              property,
              isDriver: false,
            })),
            ...subgraph.driverProperties.map(property => ({
              property,
              isDriver: true,
            })),
          ];
          for (const {property, isDriver} of sourceOrdered(
            taggedProperties,
            item => {
              return traceDebugFunction(
                'callback@574:9',
                {item: item},
                () => item.property.sourceEncounterOrder,
              );
            },
          )) {
            if (isDriver) {
              const driverDefinition = (
                entities.driverPropertyDefinitions ?? []
              ).find(item => {
                return traceDebugFunction(
                  'callback@578:16',
                  {item: item},
                  () => item.propertyNaturalId === property.propertyNaturalId,
                );
              });
              if (!driverDefinition) {
                throw new Error(
                  `Subgraph driver property ${hex(property.propertyNaturalId)} has no definition.`,
                );
              }
              setUnique(
                driverProperties,
                driverDefinition.name,
                simplifyPayload(
                  property.payload,
                  driverDefinition.propertyStructure,
                  debug,
                ),
                'Subgraph driverProperties',
              );
            } else {
              const definition = (entities.spfPropertyDefinitions ?? []).find(
                item => {
                  return traceDebugFunction(
                    'callback@580:11',
                    {item: item},
                    () => item.propertyNaturalId === property.propertyNaturalId,
                  );
                },
              );
              if (!definition) {
                throw new Error(
                  `Subgraph property ${hex(property.propertyNaturalId)} has no definition.`,
                );
              }
              setUnique(
                spfProperties,
                definition.name,
                simplifyPayload(
                  property.payload,
                  definition.elementsStructure,
                  debug,
                ),
                'Subgraph spfProperties',
              );
            }
          }

          const dataLinks = sourceOrdered(subgraph.dataLinks, item => {
            return traceDebugFunction(
              'callback@614:9',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          })
            .filter(link => {
              return traceDebugFunction('callback@616:17', {link: link}, () => {
                const sourceSubgraph =
                  link.sourceSubgraphNaturalId ??
                  findSubgraphForInstance(
                    subgraphModels,
                    link.sourceInstanceNaturalId,
                  ) ??
                  subgraph.naturalId;
                const destinationSubgraph =
                  link.destinationSubgraphNaturalId ??
                  findSubgraphForInstance(
                    subgraphModels,
                    link.destinationInstanceNaturalId,
                  );
                return (
                  sourceSubgraph === subgraph.naturalId &&
                  (destinationSubgraph === subgraph.naturalId ||
                    destinationSubgraph === undefined)
                );
              });
            })
            .map(link => {
              return traceDebugFunction(
                'callback@636:14',
                {link: link},
                () => ({
                  src: endpoint(
                    namedSubgraphs,
                    subgraphModels,
                    link.sourceInstanceNaturalId,
                    link.sourcePortNaturalId,
                    false,
                    subgraph.naturalId,
                    false,
                    link.sourceSubgraphNaturalId ?? subgraph.naturalId,
                  ),
                  dst: endpoint(
                    namedSubgraphs,
                    subgraphModels,
                    link.destinationInstanceNaturalId,
                    link.destinationPortNaturalId,
                    true,
                    subgraph.naturalId,
                    false,
                    link.destinationSubgraphNaturalId,
                  ),
                  ...(isEcDataLink(
                    entities,
                    link.sourceInstanceNaturalId,
                    link.sourcePortNaturalId,
                    link.destinationInstanceNaturalId,
                    link.destinationPortNaturalId,
                  )
                    ? {isECLink: true}
                    : {}),
                }),
              );
            });
          const controlLinks = sourceOrdered(subgraph.controlLinks, item => {
            return traceDebugFunction(
              'callback@669:9',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          })
            .filter(link => {
              return traceDebugFunction('callback@671:17', {link: link}, () => {
                const sourceSubgraph =
                  link.sourceSubgraphNaturalId ??
                  findSubgraphForInstance(
                    subgraphModels,
                    link.peer1InstanceNaturalId,
                  ) ??
                  subgraph.naturalId;
                const destinationSubgraph =
                  link.destinationSubgraphNaturalId ??
                  findSubgraphForInstance(
                    subgraphModels,
                    link.peer2InstanceNaturalId,
                  );
                return (
                  sourceSubgraph === subgraph.naturalId &&
                  (destinationSubgraph === subgraph.naturalId ||
                    destinationSubgraph === undefined)
                );
              });
            })
            .map(link => {
              return traceDebugFunction(
                'callback@691:14',
                {link: link},
                () => ({
                  src: endpoint(
                    namedSubgraphs,
                    subgraphModels,
                    link.peer1InstanceNaturalId,
                    link.peer1PortNaturalId,
                    false,
                    subgraph.naturalId,
                    true,
                    link.sourceSubgraphNaturalId ?? subgraph.naturalId,
                  ),
                  dst: endpoint(
                    namedSubgraphs,
                    subgraphModels,
                    link.peer2InstanceNaturalId,
                    link.peer2PortNaturalId,
                    true,
                    subgraph.naturalId,
                    true,
                    link.destinationSubgraphNaturalId,
                  ),
                  properties:
                    link.heapId === undefined
                      ? {}
                      : {heapId: String(link.heapId)},
                }),
              );
            });

          const modulesJson = sourceOrdered(subgraph.modules, item => {
            return traceDebugFunction(
              'callback@718:9',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          }).map(module => {
            return traceDebugFunction(
              'callback@719:13',
              {module: module},
              () => {
                const named = modules.get(module.instanceNaturalId)!;
                return {
                  name: named.name,
                  ...(debug ? {moduleId: hex(named.moduleId)} : {}),
                  ...(module.containerNaturalId
                    ? {containerId: hex(module.containerNaturalId)}
                    : {}),
                  inPortCount: module.maxInputPorts,
                  outPortCount: module.maxOutputPorts,
                };
              },
            );
          });
          const vcpmConfig = this.buildVcpmConfig(
            entities,
            subgraph.naturalId,
            debug,
          );
          const subgraphJson: JsonRecord = {
            name: resolved,
            ...(debug ? {id: hex(subgraph.naturalId)} : {}),
            modules: modulesJson,
            dataLinks,
            ControlLinks: controlLinks,
            driverProperties,
            spfProperties,
            ...(vcpmConfig ? {vcpmConfig} : {}),
          };
          setOutputFile(
            output,
            `graphData/subgraphs/${resolved}.json`,
            json(subgraphJson),
          );
        }

        const usecaseNames = new Map<number, string>();
        const usecaseNameUsage = new Set<string>();
        for (const [index, usecase] of usecases.entries()) {
          const ui = entities.uiUsecases?.find(item => {
            return traceDebugFunction(
              'callback@757:9',
              {item: item},
              () => item.systemId === usecase.systemId,
            );
          });
          const alias = sanitizeName(
            usecase.alias?.trim() || ui?.aliasName || '',
          );
          const candidate = alias || `Usecase_${index + 1}`;
          const name = uniqueName(candidate, usecaseNameUsage);
          usecaseNames.set(usecase.systemId, name);
          const gkvKeyIndices = usecase.keyIds
            .map((id, keyIndex) => {
              return traceDebugFunction(
                'callback@764:14',
                {id: id, keyIndex: keyIndex},
                () => ({id, keyIndex}),
              );
            })
            .filter(({id}) => {
              return traceDebugFunction(
                'callback@765:17',
                {id: id},
                () => keyById.get(id)?.isGraphKey,
              );
            });
          const gkv = gkvKeyIndices
            .map(({id, keyIndex}) => {
              return traceDebugFunction(
                'callback@767:14',
                {id: id, keyIndex: keyIndex},
                () =>
                  keyValueText([id], [usecase.valueIds[keyIndex] ?? 0], keys),
              );
            })
            .join(',');
          const seenPairs = new Set<string>();
          const pairs = sourceOrdered(usecase.subgraphPairs, pair => {
            return traceDebugFunction(
              'callback@774:9',
              {pair: pair},
              () => pair.sourceEncounterOrder,
            );
          })
            .map(pair => {
              return traceDebugFunction('callback@776:14', {pair: pair}, () => {
                const pairIdentity = `${pair.sourceSubgraphNaturalId}:${pair.destSubgraphNaturalId}`;
                if (seenPairs.has(pairIdentity)) return undefined;
                seenPairs.add(pairIdentity);
                const sourceName =
                  subgraphNames.get(pair.sourceSubgraphNaturalId) ??
                  hex(pair.sourceSubgraphNaturalId);
                const destinationName =
                  subgraphNames.get(pair.destSubgraphNaturalId) ??
                  hex(pair.destSubgraphNaturalId);
                return {
                  name: `${sourceName}-PAIRD-${destinationName}`,
                  src: sourceName,
                  dst: destinationName,
                };
              });
            })
            .filter((pair): pair is NonNullable<typeof pair> => {
              return traceDebugFunction(
                'callback@792:17',
                {pair: pair},
                () => pair !== undefined,
              );
            });
          setOutputFile(
            output,
            `graphData/usecases/${name}.json`,
            json({
              name,
              subgraphs: (
                usecase.sourceOrderedSubgraphIds ?? usecase.subgraphIds
              ).map(id => {
                return traceDebugFunction(
                  'callback@800:17',
                  {id: id},
                  () => subgraphNames.get(id) ?? hex(id),
                );
              }),
              GKV: gkv,
              subgraphPairs: pairs,
            }),
          );
        }

        for (const container of entities.containerData ?? []) {
          const properties: JsonRecord = {};
          for (const property of container.properties) {
            const definition = (entities.spfPropertyDefinitions ?? []).find(
              item => {
                return traceDebugFunction(
                  'callback@811:11',
                  {item: item},
                  () => item.propertyNaturalId === property.propertyNaturalId,
                );
              },
            );
            if (!definition)
              throw new Error(
                `Container property ${hex(property.propertyNaturalId)} has no definition.`,
              );
            setUnique(
              properties,
              definition.name,
              simplifyPayload(
                property.payload,
                definition.elementsStructure,
                debug,
              ),
              `Container ${hex(container.containerNaturalId)} properties`,
            );
          }
          const name = hex(container.containerNaturalId);
          setOutputFile(
            output,
            `graphData/containers/${name}.json`,
            json({name, properties}),
          );
        }

        const subsystemNameUsage = new Set<string>();
        const subsystemNames = new Map<number, string>();
        for (const subsystem of entities.uiSubsystems ?? []) {
          subsystemNames.set(
            subsystem.subsystemNaturalId,
            uniqueName(
              sanitizeName(subsystem.name || '') ||
                hex(subsystem.subsystemNaturalId),
              subsystemNameUsage,
            ),
          );
        }
        for (const subsystem of entities.uiSubsystems ?? []) {
          const name = subsystemNames.get(subsystem.subsystemNaturalId)!;
          const children = subsystem.children.map(child => {
            return traceDebugFunction(
              'callback@850:47',
              {child: child},
              () => ({
                name:
                  child.type === 'Subgraph'
                    ? (subgraphNames.get(child.naturalId) ??
                      hex(child.naturalId))
                    : (subsystemNames.get(child.naturalId) ??
                      hex(child.naturalId)),
                type: child.type === 'Subgraph' ? 'SUBGRAPH' : 'SUBSYSTEM',
              }),
            );
          });
          setOutputFile(
            output,
            `graphData/subsystems/${name}.json`,
            json({
              name,
              ...(debug ? {id: hex(subsystem.subsystemNaturalId)} : {}),
              children,
              ...(subsystem.filteredKeyIds.length > 0
                ? {
                    filteredKeys: subsystem.filteredKeyIds.map(id => {
                      return traceDebugFunction(
                        'callback@867:19',
                        {id: id},
                        () => keyById.get(id)?.name ?? hex(id),
                      );
                    }),
                  }
                : {}),
            }),
          );
        }

        this.writeSpfCalibration(output, entities, namedSubgraphs, debug);
        this.writeDriverCalibration(output, entities, debug);

        for (const usecase of usecases) {
          const subgraphSet = new Set(usecase.subgraphIds);
          for (const pair of usecase.subgraphPairs) {
            if (
              !subgraphSet.has(pair.sourceSubgraphNaturalId) ||
              !subgraphSet.has(pair.destSubgraphNaturalId)
            ) {
              throw new Error(
                `Usecase '${usecaseNames.get(usecase.systemId)}' has a pair referencing a subgraph outside its membership.`,
              );
            }
          }
        }

        const routedLinks = routeCrossSubgraphLinks(
          entities,
          namedSubgraphs,
          subgraphNames,
          usecases,
          usecaseNames,
        );
        for (const [name, value] of routedLinks.pairs) {
          setOutputFile(
            output,
            'graphData/subgraphPairs/' + name + '.json',
            json(value),
          );
        }
        setOutputFile(
          output,
          'graphData/interUsecaseLinks.json',
          json({
            dataLinks: routedLinks.interDataLinks,
            ControlLinks: routedLinks.interControlLinks,
          }),
        );

        const header = entities.headerMetadata;
        setOutputFile(
          output,
          'acdb_header.json',
          json({
            headerInfo: {
              oemInfo: String(header.oemInfo),
              acdbVersion: {
                majorVersion: String(header.version.major),
                minorVersion: String(header.version.minor),
                revision: String(header.version.revision),
                cplInfo: String(header.version.cplInfo),
              },
              codecInfos: header.codecInfos.map(codec => {
                return traceDebugFunction(
                  'callback@928:45',
                  {codec: codec},
                  () => ({
                    id: String(codec.codecId),
                    majorVersion: String(codec.majorVersion),
                    minorVersion: String(codec.minorVersion),
                  }),
                );
              }),
            },
          }),
        );
        if (debug) {
          const persistParamIds = [
            ...new Set(
              moduleDefinitions.flatMap(definition =>
                traceDebugFunction(
                  'persistParamsForDefinition',
                  {definition},
                  () =>
                    sourceOrdered(definition.params, parameter =>
                      traceDebugFunction(
                        'getPersistentParameterOrder',
                        {parameter},
                        () => parameter.sourceEncounterOrder,
                      ),
                    )
                      .filter(parameter =>
                        traceDebugFunction(
                          'isPersistentParameter',
                          {parameter},
                          () => parameter.isPersistent,
                        ),
                      )
                      .map(parameter =>
                        traceDebugFunction(
                          'getPersistentParameterId',
                          {parameter},
                          () => hex(parameter.paramNaturalId),
                        ),
                      ),
                ),
              ),
            ),
          ];
          setOutputFile(
            output,
            'graphData/configuration/autogen_config.json',
            json({
              globalProperties: {},
              persistParamIds,
              hwAccelInfo: {subgraphInfo: []},
            }),
          );
        }

        return output;
      },
    );
  }

  private buildVcpmConfig(
    entities: DownloadEntities,
    subgraphId: number,
    debug: boolean,
  ): JsonRecord | undefined {
    return traceDebugFunction(
      'buildVcpmConfig',
      {entities: entities, subgraphId: subgraphId, debug: debug},
      () => {
        const source = (entities.vcpmCalibrationData ?? []).find(item => {
          return traceDebugFunction(
            'callback@969:7',
            {item: item},
            () => item.naturalId === subgraphId,
          );
        });
        if (!source || source.keyValueCombinations.length === 0)
          return undefined;
        const definitions = entities.vcpmModuleDefinitions ?? [];
        const records = new Map<string, JsonRecord>();
        for (const combination of sourceOrdered(
          source.keyValueCombinations,
          item => {
            return traceDebugFunction(
              'callback@976:7',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          },
        )) {
          const ckv = keyValueText(
            combination.keyIds,
            combination.valueIds,
            entities.keyDefinitions ?? [],
          );
          const params = records.get(ckv) ?? {};
          for (const module of sourceOrdered(combination.modules, item => {
            return traceDebugFunction(
              'callback@986:9',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          })) {
            const definition = definitions.find(item => {
              return traceDebugFunction(
                'callback@989:11',
                {item: item},
                () => item.naturalId === module.naturalId,
              );
            });
            if (!definition) {
              throw new Error(
                `VCPM module definition ${hex(module.naturalId)} is missing.`,
              );
            }
            for (const parameter of sourceOrdered(module.parameters, item => {
              return traceDebugFunction(
                'callback@998:11',
                {item: item},
                () => item.sourceEncounterOrder,
              );
            })) {
              const parameterDefinition = definition.params.find(item => {
                return traceDebugFunction(
                  'callback@1001:13',
                  {item: item},
                  () => item.naturalId === parameter.naturalId,
                );
              });
              if (!parameterDefinition) {
                throw new Error(
                  `VCPM parameter ${hex(parameter.naturalId)} has no module definition.`,
                );
              }
              const name = parameterDefinition.name || hex(parameter.naturalId);
              if (Object.hasOwn(params, name)) {
                throw new Error(
                  `VCPM CKV '${ckv}' contains duplicate parameter '${name}'.`,
                );
              }
              params[name] = simplifyPayload(
                parameter.payload,
                parameterDefinition.paramStructure,
                debug,
              );
            }
          }
          records.set(ckv, params);
        }
        const calibration = [...records.entries()].map(([ckv, params]) => {
          return traceDebugFunction(
            'callback@1023:52',
            {ckv: ckv, params: params},
            () => ({
              ckv,
              params,
            }),
          );
        });
        return {
          ...(debug ? {moduleId: hex(4)} : {}),
          calibration,
          tags: {},
        };
      },
    );
  }

  private writeSpfCalibration(
    output: Map<string, string>,
    entities: DownloadEntities,
    namedSubgraphs: ReadonlyMap<number, NamedSubgraph>,
    debug: boolean,
  ): void {
    return traceDebugFunction(
      'writeSpfCalibration',
      {
        output: output,
        entities: entities,
        namedSubgraphs: namedSubgraphs,
        debug: debug,
      },
      () => {
        type CalibrationFile = {
          subgraphId: number;
          instanceId: number;
          name: string;
          moduleId: number;
          calibration: Array<{ckv: string; params: JsonRecord}>;
          tags: JsonRecord;
          calViewUIData: Array<{calIndices: string; value: string}>;
        };
        const files = new Map<string, CalibrationFile>();
        const getFile = (
          subgraphId: number,
          instanceId: number,
        ): CalibrationFile => {
          return traceDebugFunction(
            'getFile',
            {subgraphId: subgraphId, instanceId: instanceId},
            () => {
              const subgraph = namedSubgraphs.get(subgraphId);
              const module = subgraph?.modules.get(instanceId);
              if (!subgraph || !module) {
                throw new Error(
                  `Calibration data references missing module instance ${hex(instanceId)} in subgraph ${hex(subgraphId)}.`,
                );
              }
              const key = `${subgraphId}:${instanceId}`;
              let file = files.get(key);
              if (!file) {
                file = {
                  subgraphId,
                  instanceId,
                  name: module.name,
                  moduleId: module.moduleId,
                  calibration: [],
                  tags: {},
                  calViewUIData: [],
                };
                files.set(key, file);
              }
              return file;
            },
          );
        };
        const moduleDefinition = (instanceId: number, subgraphId: number) => {
          return traceDebugFunction(
            'moduleDefinition',
            {instanceId: instanceId, subgraphId: subgraphId},
            () => {
              const moduleId = namedSubgraphs
                .get(subgraphId)
                ?.modules.get(instanceId)?.moduleId;
              if (moduleId === undefined) {
                throw new Error(
                  `Module instance ${hex(instanceId)} has no resolved definition.`,
                );
              }
              const definition = (entities.spfModuleDefinitions ?? []).find(
                item => {
                  return traceDebugFunction(
                    'callback@1087:9',
                    {item: item},
                    () => item.naturalId === moduleId,
                  );
                },
              );
              if (!definition)
                throw new Error(
                  `Module definition ${hex(moduleId)} is missing.`,
                );
              return definition;
            },
          );
        };
        for (const subgraph of entities.calibrationData ?? []) {
          const namedSubgraph = namedSubgraphs.get(subgraph.naturalId);
          if (!namedSubgraph)
            throw new Error(
              `Calibration data references unknown subgraph ${hex(subgraph.naturalId)}.`,
            );
          for (const combination of sourceOrdered(
            subgraph.keyValueCombinations,
            item => {
              return traceDebugFunction(
                'callback@1101:9',
                {item: item},
                () => item.sourceEncounterOrder,
              );
            },
          )) {
            const ckv = keyValueText(
              combination.keyIds,
              combination.valueIds,
              entities.keyDefinitions ?? [],
            );
            for (const module of sourceOrdered(combination.modules, item => {
              return traceDebugFunction(
                'callback@1110:11',
                {item: item},
                () => item.sourceEncounterOrder,
              );
            })) {
              const file = getFile(subgraph.naturalId, module.naturalId);
              const params: JsonRecord = {};
              const definition = moduleDefinition(
                module.naturalId,
                subgraph.naturalId,
              );
              for (const parameter of sourceOrdered(module.parameters, item => {
                return traceDebugFunction(
                  'callback@1120:13',
                  {item: item},
                  () => item.sourceEncounterOrder,
                );
              })) {
                const parameterDefinition = definition.params.find(item => {
                  return traceDebugFunction(
                    'callback@1123:15',
                    {item: item},
                    () => item.paramNaturalId === parameter.naturalId,
                  );
                });
                if (!parameterDefinition) {
                  throw new Error(
                    `Calibration parameter ${hex(parameter.naturalId)} has no definition in module ${hex(definition.naturalId)}.`,
                  );
                }
                const name =
                  parameterDefinition.name || hex(parameter.naturalId);
                if (Object.hasOwn(params, name))
                  throw new Error(
                    `CKV '${ckv}' contains duplicate parameter '${name}'.`,
                  );
                params[name] = simplifyPayload(
                  parameter.payload,
                  parameterDefinition?.elementsStructure,
                  debug,
                );
              }
              file.calibration.push({ckv, params});
            }
          }
        }

        const tagDefinitions = entities.tagDefinitions ?? [];
        const tagKeys = entities.tagKeys ?? [];
        const tagNameUsage = new Set<string>();
        const tagNameById = new Map<number, string>();
        for (const definition of [...tagDefinitions].sort((left, right) => {
          return traceDebugFunction(
            'callback@1151:7',
            {left: left, right: right},
            () => left.tagNaturalId - right.tagNaturalId,
          );
        })) {
          if (tagNameById.has(definition.tagNaturalId)) {
            throw new Error(
              `Tag definition ${hex(definition.tagNaturalId)} occurs more than once.`,
            );
          }
          const candidate =
            definition.name || `tagid_${hex(definition.tagNaturalId)}`;
          tagNameById.set(
            definition.tagNaturalId,
            uniqueName(candidate, tagNameUsage),
          );
        }
        const tagName = (tagId: number): string => {
          return traceDebugFunction('tagName', {tagId: tagId}, () => {
            const name = tagNameById.get(tagId);
            if (name) return name;
            const candidate = `tagid_${hex(tagId)}`;
            const resolved = uniqueName(candidate, tagNameUsage);
            tagNameById.set(tagId, resolved);
            return resolved;
          });
        };
        for (const tag of entities.tagData ?? []) {
          const keyIds =
            tagKeys.find(item => {
              return traceDebugFunction(
                'callback@1175:22',
                {item: item},
                () => item.tagNaturalId === tag.tagNaturalId,
              );
            })?.keyIds ?? [];
          const resolvedTagName = tagName(tag.tagNaturalId);
          for (const tkv of sourceOrdered(tag.tkvs, item => {
            return traceDebugFunction(
              'callback@1180:9',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          })) {
            const tkvName = keyValueText(
              keyIds,
              tkv.tagKeyValues,
              entities.keyDefinitions ?? [],
            );
            for (const module of tkv.modules) {
              const file = getFile(tag.subgraphNaturalId, module.naturalId);
              const groups = (file.tags[resolvedTagName] as
                | {tkvs: Array<{tkv: string; params: JsonRecord}>}
                | undefined) ?? {tkvs: []};
              const params: JsonRecord = {};
              const definition = moduleDefinition(
                module.naturalId,
                tag.subgraphNaturalId,
              );
              for (const parameter of module.parameters) {
                const parameterDefinition = definition.params.find(item => {
                  return traceDebugFunction(
                    'callback@1199:15',
                    {item: item},
                    () => item.paramNaturalId === parameter.naturalId,
                  );
                });
                if (!parameterDefinition) {
                  throw new Error(
                    `Tag parameter ${hex(parameter.naturalId)} has no definition in module ${hex(definition.naturalId)}.`,
                  );
                }
                const name =
                  parameterDefinition.name || hex(parameter.naturalId);
                if (Object.hasOwn(params, name))
                  throw new Error(
                    `TKV '${tkvName}' contains duplicate parameter '${name}'.`,
                  );
                params[name] = simplifyPayload(
                  parameter.payload,
                  parameterDefinition?.elementsStructure,
                  debug,
                );
              }
              groups.tkvs.push({tkv: tkvName, params});
              file.tags[resolvedTagName] = groups;
            }
          }
        }

        for (const tagged of entities.taggedModules ?? []) {
          const resolvedTagName = tagName(tagged.tagNaturalId);
          for (const item of tagged.moduleInstances) {
            const file = getFile(
              tagged.subgraphNaturalId,
              item.instanceNaturalId,
            );
            if (!Object.hasOwn(file.tags, resolvedTagName))
              file.tags[resolvedTagName] = {tkvs: []};
          }
        }

        const moduleOwners = new Map<number, number[]>();
        for (const subgraph of namedSubgraphs.values()) {
          for (const instanceId of subgraph.modules.keys()) {
            const owners = moduleOwners.get(instanceId) ?? [];
            owners.push(subgraph.id);
            moduleOwners.set(instanceId, owners);
          }
        }
        for (const uiModule of entities.uiModules ?? []) {
          for (const ckv of uiModule.ckvs) {
            const owners = moduleOwners.get(ckv.moduleInstanceNaturalId) ?? [];
            if (owners.length !== 1) {
              throw new Error(
                `CalView record for instance ${hex(ckv.moduleInstanceNaturalId)} has ${owners.length} matching module instances.`,
              );
            }
            const file = getFile(owners[0]!, ckv.moduleInstanceNaturalId);
            const indices = keyValueTextForValues(
              ckv.valueIds,
              entities.keyDefinitions ?? [],
            );
            file.calViewUIData.push({
              calIndices: `[${indices}]`,
              value: ckv.uiPersistence ? bytesToBase64(ckv.uiPersistence) : '',
            });
          }
        }

        for (const file of files.values()) {
          const subgraph = namedSubgraphs.get(file.subgraphId)!;
          const hasCalibrationOrTags =
            file.calibration.length > 0 || Object.keys(file.tags).length > 0;
          const content: JsonRecord = {
            name: file.name,
            ...(debug
              ? {
                  moduleId: hex(file.moduleId),
                  moduleInstanceId: hex(file.instanceId),
                }
              : {}),
            ...(hasCalibrationOrTags
              ? {calibration: file.calibration, tags: file.tags}
              : {}),
            ...(file.calViewUIData.length > 0
              ? {calViewUIData: file.calViewUIData}
              : {}),
          };
          setOutputFile(
            output,
            `SPFCalibration/${subgraph.name}/${fileName(file.name)}.json`,
            json(content),
          );
        }
      },
    );
  }

  private writeDriverCalibration(
    output: Map<string, string>,
    entities: DownloadEntities,
    debug: boolean,
  ): void {
    return traceDebugFunction(
      'writeDriverCalibration',
      {output: output, entities: entities, debug: debug},
      () => {
        const usedFileNames = new Set<string>();
        const outputGroups = new Map<
          number,
          {
            readonly name: string;
            readonly instances: Array<{
              readonly sourceEncounterOrder?: number;
              readonly kv: string;
              readonly params: JsonRecord;
            }>;
          }
        >();
        for (const data of sourceOrdered(
          entities.driverCalibrationData ?? [],
          item => {
            return traceDebugFunction(
              'callback@1306:7',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          },
        )) {
          const definition = (entities.driverModuleDefinitions ?? []).find(
            item => {
              return traceDebugFunction(
                'callback@1309:9',
                {item: item},
                () => item.naturalId === data.naturalId,
              );
            },
          );
          if (!definition)
            throw new Error(
              `Driver module definition ${hex(data.naturalId)} is missing.`,
            );
          let outputGroup = outputGroups.get(data.naturalId);
          if (!outputGroup) {
            outputGroup = {
              name: uniqueName(
                fileName(definition.name || hex(data.naturalId)),
                usedFileNames,
              ),
              instances: [],
            };
            outputGroups.set(data.naturalId, outputGroup);
          }
          for (const ckv of sourceOrdered(data.ckvs, item => {
            return traceDebugFunction(
              'callback@1328:9',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          })) {
            const params: JsonRecord = {};
            for (const parameter of sourceOrdered(ckv.parameters, item => {
              return traceDebugFunction(
                'callback@1333:11',
                {item: item},
                () => item.sourceEncounterOrder,
              );
            })) {
              const parameterDefinition = definition.params.find(item => {
                return traceDebugFunction(
                  'callback@1336:13',
                  {item: item},
                  () => item.naturalId === parameter.naturalId,
                );
              });
              if (!parameterDefinition) {
                throw new Error(
                  `Driver parameter ${hex(parameter.naturalId)} has no definition in module ${hex(data.naturalId)}.`,
                );
              }
              const parameterName =
                parameterDefinition.name || hex(parameter.naturalId);
              if (Object.hasOwn(params, parameterName))
                throw new Error(
                  `Driver KV contains duplicate parameter '${parameterName}'.`,
                );
              params[parameterName] = simplifyPayload(
                parameter.payload,
                parameterDefinition.paramStructure,
                debug,
              );
            }
            outputGroup.instances.push({
              sourceEncounterOrder: ckv.sourceEncounterOrder,
              kv: keyValueText(
                data.keyIds,
                ckv.valueIds,
                entities.keyDefinitions ?? [],
              ),
              params,
            });
          }
        }
        for (const [moduleId, group] of outputGroups) {
          const instances = sourceOrdered(group.instances, item => {
            return traceDebugFunction(
              'callback@1369:9',
              {item: item},
              () => item.sourceEncounterOrder,
            );
          }).map(({kv, params}) => {
            return traceDebugFunction(
              'callback@1370:13',
              {kv: kv, params: params},
              () => ({kv, params}),
            );
          });
          setOutputFile(
            output,
            `driverCalibration/${fileName(group.name)}.json`,
            json({module: group.name, moduleId: hex(moduleId), instances}),
          );
        }
      },
    );
  }
}

function findSubgraphForInstance(
  subgraphs: NonNullable<DownloadEntities['subgraphData']>,
  instanceId: number,
): number | undefined {
  return traceDebugFunction(
    'findSubgraphForInstance',
    {subgraphs: subgraphs, instanceId: instanceId},
    () => {
      return subgraphs.find(item =>
        traceDebugFunction('findSubgraphForInstance.find', {item}, () =>
          item.modules.some(module =>
            traceDebugFunction(
              'findSubgraphForInstance.some',
              {module},
              () => module.instanceNaturalId === instanceId,
            ),
          ),
        ),
      )?.naturalId;
    },
  );
}

function endpoint(
  namedSubgraphs: ReadonlyMap<number, NamedSubgraph>,
  subgraphs: NonNullable<DownloadEntities['subgraphData']>,
  instanceId: number,
  portId: number,
  input: boolean,
  localSubgraphId: number | undefined,
  control = false,
  fallbackSubgraphId?: number,
): JsonRecord {
  return traceDebugFunction(
    'endpoint',
    {
      namedSubgraphs: namedSubgraphs,
      subgraphs: subgraphs,
      instanceId: instanceId,
      portId: portId,
      input: input,
      localSubgraphId: localSubgraphId,
      control: control,
      fallbackSubgraphId: fallbackSubgraphId,
    },
    () => {
      const ownerId =
        findSubgraphForInstance(subgraphs, instanceId) ?? fallbackSubgraphId;
      const owner =
        ownerId === undefined ? undefined : namedSubgraphs.get(ownerId);
      const module = owner?.modules.get(instanceId);
      const portName = control
        ? module?.controlPorts.get(portId)
        : (input ? module?.inPorts : module?.outPorts)?.get(portId);
      return {
        ...(owner && ownerId !== undefined && ownerId !== localSubgraphId
          ? {subgraph: owner.name}
          : {}),
        module: module?.name ?? `InvalidIId_${hex(instanceId)}`,
        port: portName ?? hex(portId),
      };
    },
  );
}

function routeCrossSubgraphLinks(
  entities: DownloadEntities,
  namedSubgraphs: ReadonlyMap<number, NamedSubgraph>,
  subgraphNames: ReadonlyMap<number, string>,
  usecases: NonNullable<DownloadEntities['usecaseData']>,
  usecaseNames: ReadonlyMap<number, string>,
): {
  pairs: Map<string, {dataLinks: JsonRecord[]; ControlLinks: JsonRecord[]}>;
  interDataLinks: JsonRecord[];
  interControlLinks: JsonRecord[];
} {
  return traceDebugFunction(
    'routeCrossSubgraphLinks',
    {
      entities: entities,
      namedSubgraphs: namedSubgraphs,
      subgraphNames: subgraphNames,
      usecases: usecases,
      usecaseNames: usecaseNames,
    },
    () => {
      type OrderedOccurrence = {
        readonly usecaseOrder: number;
        readonly linkOrder: number;
        readonly otherUsecaseOrder: number;
        readonly sequence: number;
        readonly value: JsonRecord;
      };
      type OrderedPair = {
        dataLinks: OrderedOccurrence[];
        ControlLinks: OrderedOccurrence[];
      };
      const subgraphs = entities.subgraphData ?? [];
      const orderedPairs = new Map<string, OrderedPair>();
      const orderedInterDataLinks: OrderedOccurrence[] = [];
      const orderedInterControlLinks: OrderedOccurrence[] = [];
      let sequence = 0;
      const makeOccurrence = (
        usecaseOrder: number,
        linkOrder: number | undefined,
        otherUsecaseOrder: number,
        value: JsonRecord,
      ): OrderedOccurrence => {
        return traceDebugFunction(
          'makeOccurrence',
          {
            usecaseOrder: usecaseOrder,
            linkOrder: linkOrder,
            otherUsecaseOrder: otherUsecaseOrder,
            value: value,
          },
          () => ({
            usecaseOrder,
            linkOrder: linkOrder ?? sequence,
            otherUsecaseOrder,
            sequence: sequence++,
            value,
          }),
        );
      };
      const sortOccurrences = (values: OrderedOccurrence[]): JsonRecord[] =>
        traceDebugFunction('sortOccurrences', {values}, () =>
          values
            .sort((left, right) =>
              traceDebugFunction(
                'sortOccurrences.compare',
                {left, right},
                () =>
                  left.usecaseOrder - right.usecaseOrder ||
                  left.linkOrder - right.linkOrder ||
                  left.otherUsecaseOrder - right.otherUsecaseOrder ||
                  left.sequence - right.sequence,
              ),
            )
            .map(item =>
              traceDebugFunction(
                'sortOccurrences.value',
                {item},
                () => item.value,
              ),
            ),
        );
      const memberships = (id: number) =>
        traceDebugFunction('memberships', {id}, () =>
          usecases.filter(item =>
            traceDebugFunction('memberships.includes', {item, id}, () =>
              item.subgraphIds.includes(id),
            ),
          ),
        );
      const pairValue = (srcId: number, dstId: number) => {
        return traceDebugFunction(
          'pairValue',
          {srcId: srcId, dstId: dstId},
          () => {
            const srcName = subgraphNames.get(srcId);
            const dstName = subgraphNames.get(dstId);
            if (!srcName || !dstName)
              throw new Error(
                'A cross-subgraph link references an unknown subgraph.',
              );
            const name = srcName + '-PAIRD-' + dstName;
            const value = orderedPairs.get(name) ?? {
              dataLinks: [],
              ControlLinks: [],
            };
            orderedPairs.set(name, value);
            return {value};
          },
        );
      };
      const localEndpoint = (
        ownerId: number,
        instanceId: number,
        portId: number,
        input: boolean,
        control: boolean,
      ) => {
        return traceDebugFunction(
          'localEndpoint',
          {
            ownerId: ownerId,
            instanceId: instanceId,
            portId: portId,
            input: input,
            control: control,
          },
          () => {
            const value = endpoint(
              namedSubgraphs,
              subgraphs,
              instanceId,
              portId,
              input,
              ownerId,
              control,
              ownerId,
            );
            const {subgraph: _scope, ...local} = value;
            return local;
          },
        );
      };
      const aggregateEndpoint = (
        instanceId: number,
        portId: number,
        input: boolean,
        control: boolean,
        fallbackSubgraphId: number,
      ) => {
        return traceDebugFunction(
          'aggregateEndpoint',
          {
            instanceId: instanceId,
            portId: portId,
            input: input,
            control: control,
            fallbackSubgraphId: fallbackSubgraphId,
          },
          () => {
            const ownerId =
              findSubgraphForInstance(subgraphs, instanceId) ??
              fallbackSubgraphId;
            const ownerName =
              ownerId === undefined ? undefined : subgraphNames.get(ownerId);
            const value = endpoint(
              namedSubgraphs,
              subgraphs,
              instanceId,
              portId,
              input,
              undefined,
              control,
              fallbackSubgraphId,
            );
            return ownerName ? {subgraph: ownerName, ...value} : value;
          },
        );
      };
      const route = (
        sourceInstanceId: number,
        sourcePortId: number,
        destinationInstanceId: number,
        destinationPortId: number,
        control: boolean,
        isInterUsecase: boolean,
        sourceSubgraphId: number | undefined,
        destinationSubgraphId: number | undefined,
        properties: JsonRecord = {},
        isECLink = false,
        sourceEncounterOrder?: number,
      ) => {
        return traceDebugFunction(
          'route',
          {
            sourceInstanceId: sourceInstanceId,
            sourcePortId: sourcePortId,
            destinationInstanceId: destinationInstanceId,
            destinationPortId: destinationPortId,
            control: control,
            isInterUsecase: isInterUsecase,
            sourceSubgraphId: sourceSubgraphId,
            destinationSubgraphId: destinationSubgraphId,
            properties: properties,
            isECLink: isECLink,
            sourceEncounterOrder: sourceEncounterOrder,
          },
          () => {
            const srcId =
              sourceSubgraphId ??
              findSubgraphForInstance(subgraphs, sourceInstanceId);
            const dstId =
              destinationSubgraphId ??
              findSubgraphForInstance(subgraphs, destinationInstanceId);
            if (srcId === undefined || dstId === undefined) {
              throw new Error(
                `Cross-subgraph link ${hex(sourceInstanceId)} -> ${hex(destinationInstanceId)} has an unresolved subgraph owner.`,
              );
            }
            if (srcId === dstId) return;
            const srcUsecases = memberships(srcId);
            const dstUsecases = memberships(dstId);
            if (!srcUsecases.length || !dstUsecases.length) {
              throw new Error(
                'Cross-subgraph link ' +
                  hex(sourceInstanceId) +
                  ' -> ' +
                  hex(destinationInstanceId) +
                  ' has no usecase membership.',
              );
            }
            if (!isInterUsecase) {
              const pairUsecases = srcUsecases.filter(usecase =>
                traceDebugFunction(
                  'route.isDeclaredPairUsecase',
                  {usecase},
                  () =>
                    dstUsecases.some(destination =>
                      traceDebugFunction(
                        'route.matchesDestinationUsecase',
                        {destination, usecase},
                        () => destination.systemId === usecase.systemId,
                      ),
                    ) &&
                    usecase.subgraphPairs.some(pair =>
                      traceDebugFunction(
                        'route.matchesSubgraphPair',
                        {pair, srcId, dstId},
                        () =>
                          pair.sourceSubgraphNaturalId === srcId &&
                          pair.destSubgraphNaturalId === dstId,
                      ),
                    ),
                ),
              );
              if (pairUsecases.length === 0) {
                throw new Error(
                  `Pair link ${hex(sourceInstanceId)} -> ${hex(destinationInstanceId)} is not declared by a usecase subgraph pair.`,
                );
              }
              for (const usecase of pairUsecases) {
                const pair = pairValue(srcId, dstId);
                const link = control
                  ? {
                      usecase: usecaseNames.get(usecase.systemId) ?? 'unknown',
                      src: localEndpoint(
                        srcId,
                        sourceInstanceId,
                        sourcePortId,
                        false,
                        true,
                      ),
                      dst: localEndpoint(
                        dstId,
                        destinationInstanceId,
                        destinationPortId,
                        true,
                        true,
                      ),
                      properties,
                    }
                  : {
                      usecase: usecaseNames.get(usecase.systemId) ?? 'unknown',
                      src: localEndpoint(
                        srcId,
                        sourceInstanceId,
                        sourcePortId,
                        false,
                        false,
                      ),
                      dst: localEndpoint(
                        dstId,
                        destinationInstanceId,
                        destinationPortId,
                        true,
                        false,
                      ),
                      isECLink,
                    };
                (control ? pair.value.ControlLinks : pair.value.dataLinks).push(
                  makeOccurrence(
                    usecase.systemId,
                    sourceEncounterOrder,
                    usecase.systemId,
                    link,
                  ),
                );
              }
              return;
            }

            for (const srcUsecase of srcUsecases) {
              for (const dstUsecase of dstUsecases) {
                if (srcUsecase.systemId === dstUsecase.systemId) continue;
                const link = control
                  ? {
                      srcUsecase:
                        usecaseNames.get(srcUsecase.systemId) ?? 'unknown',
                      dstUsecase:
                        usecaseNames.get(dstUsecase.systemId) ?? 'unknown',
                      src: aggregateEndpoint(
                        sourceInstanceId,
                        sourcePortId,
                        false,
                        true,
                        srcId,
                      ),
                      dst: aggregateEndpoint(
                        destinationInstanceId,
                        destinationPortId,
                        true,
                        true,
                        dstId,
                      ),
                      properties,
                    }
                  : {
                      srcUsecase:
                        usecaseNames.get(srcUsecase.systemId) ?? 'unknown',
                      dstUsecase:
                        usecaseNames.get(dstUsecase.systemId) ?? 'unknown',
                      src: aggregateEndpoint(
                        sourceInstanceId,
                        sourcePortId,
                        false,
                        false,
                        srcId,
                      ),
                      dst: aggregateEndpoint(
                        destinationInstanceId,
                        destinationPortId,
                        true,
                        false,
                        dstId,
                      ),
                      isECLink,
                    };
                (control
                  ? orderedInterControlLinks
                  : orderedInterDataLinks
                ).push(
                  makeOccurrence(
                    srcUsecase.systemId,
                    sourceEncounterOrder,
                    dstUsecase.systemId,
                    link,
                  ),
                );
              }
            }
          },
        );
      };
      for (const subgraph of subgraphs) {
        for (const link of sourceOrdered(subgraph.dataLinks, item => {
          return traceDebugFunction(
            'callback@1678:7',
            {item: item},
            () => item.sourceEncounterOrder,
          );
        })) {
          const isECLink = isEcDataLink(
            entities,
            link.sourceInstanceNaturalId,
            link.sourcePortNaturalId,
            link.destinationInstanceNaturalId,
            link.destinationPortNaturalId,
          );
          route(
            link.sourceInstanceNaturalId,
            link.sourcePortNaturalId,
            link.destinationInstanceNaturalId,
            link.destinationPortNaturalId,
            false,
            link.isInterGraph,
            link.sourceSubgraphNaturalId ?? subgraph.naturalId,
            link.destinationSubgraphNaturalId,
            {},
            isECLink,
            link.sourceEncounterOrder,
          );
        }
        for (const link of sourceOrdered(subgraph.controlLinks, item => {
          return traceDebugFunction(
            'callback@1703:7',
            {item: item},
            () => item.sourceEncounterOrder,
          );
        })) {
          route(
            link.peer1InstanceNaturalId,
            link.peer1PortNaturalId,
            link.peer2InstanceNaturalId,
            link.peer2PortNaturalId,
            true,
            link.isInterGraph,
            link.sourceSubgraphNaturalId ?? subgraph.naturalId,
            link.destinationSubgraphNaturalId,
            link.heapId === undefined ? {} : {heapId: String(link.heapId)},
            false,
            link.sourceEncounterOrder,
          );
        }
      }
      const pairs = new Map<
        string,
        {dataLinks: JsonRecord[]; ControlLinks: JsonRecord[]}
      >();
      for (const [name, pair] of orderedPairs) {
        pairs.set(name, {
          dataLinks: sortOccurrences(pair.dataLinks),
          ControlLinks: sortOccurrences(pair.ControlLinks),
        });
      }
      return {
        pairs,
        interDataLinks: sortOccurrences(orderedInterDataLinks),
        interControlLinks: sortOccurrences(orderedInterControlLinks),
      };
    },
  );
}

export class JsonTreeEntityBuilder {
  constructor(
    private readonly naturalIdGeneration: NaturalIdGenerationPort,
    private readonly naturalIdScope: number,
  ) {
    traceDebugFunction(
      'JsonTreeEntityBuilder.constructor',
      {naturalIdGeneration, naturalIdScope},
      () => this,
    );
  }

  build(input: JsonTreeInput): DownloadEntities {
    return traceDebugFunction('build', {input: input}, () => {
      const workspaceDefinitions = this.document(
        input,
        'workspace/definitions.json',
      );
      const workspaceUi = this.document(input, 'workspace/ui-metadata.json');
      const keys = records(
        workspaceDefinitions['keys'],
        'workspace/definitions.json keys',
      );
      const tags = records(
        workspaceDefinitions['tags'],
        'workspace/definitions.json tags',
      );
      const spfDefinitions = records(
        workspaceDefinitions['spfModules'],
        'workspace/definitions.json spfModules',
      );
      const driverDefinitions = records(
        workspaceDefinitions['driverModules'],
        'workspace/definitions.json driverModules',
      );
      const vcpmDefinitions = records(
        workspaceDefinitions['vcpmModules'],
        'workspace/definitions.json vcpmModules',
      );
      const spfProperties = records(
        workspaceDefinitions['spfProperties'],
        'workspace/definitions.json spfProperties',
      );
      const driverProperties = records(
        workspaceDefinitions['driverProperties'],
        'workspace/definitions.json driverProperties',
      );
      const uiSubgraphs = records(
        workspaceUi['subgraphs'],
        'workspace/ui-metadata.json subgraphs',
      );
      const uiModules = records(
        workspaceUi['modules'],
        'workspace/ui-metadata.json modules',
      );
      const uiUsecases = records(
        workspaceUi['usecases'],
        'workspace/ui-metadata.json usecases',
      );

      const usecaseFiles = this.files(input, 'graphData/usecases/');
      const subgraphFiles = this.files(input, 'graphData/subgraphs/');
      this.registerExistingNaturalIds(
        input,
        uiSubgraphs,
        uiModules,
        subgraphFiles,
      );
      const subgraphIds = new Map<string, number>();
      const subgraphModels: JsonRecord[] = [];
      const moduleReferences = new Map<string, JsonRecord>();
      const moduleDefinitionById = new Map<number, JsonRecord>();
      for (const definition of spfDefinitions) {
        moduleDefinitionById.set(
          naturalId(definition['id'], 'SPF module definition id'),
          definition,
        );
      }
      const usedUiModuleIds = new Set<number>();

      for (const [, document] of subgraphFiles) {
        const subgraphName = requiredString(
          document,
          'name',
          'Subgraph document',
        );
        const debugId = document['id'];
        const uiSubgraph = uiSubgraphs.find(item => {
          return traceDebugFunction('callback@1817:43', {item: item}, () => {
            const rawName =
              typeof item['name'] === 'string' ? fileName(item['name']) : '';
            return (
              rawName === subgraphName || subgraphName.endsWith(`_${rawName}`)
            );
          });
        });
        const id =
          debugId !== undefined
            ? naturalId(debugId, `Subgraph '${subgraphName}' id`)
            : uiSubgraph
              ? naturalId(
                  uiSubgraph['id'],
                  `Subgraph '${subgraphName}' workspace id`,
                )
              : /^0x[\da-f]+$/i.test(subgraphName)
                ? naturalId(subgraphName, `Subgraph '${subgraphName}' id`)
                : this.nextNaturalId(
                    NaturalIdType.SUBGRAPH,
                    `Subgraph '${subgraphName}' id`,
                  );
        if (subgraphIds.has(subgraphName))
          throw new Error(`Duplicate subgraph name '${subgraphName}'.`);
        subgraphIds.set(subgraphName, id);

        const moduleRows = records(
          document['modules'],
          `Subgraph '${subgraphName}' modules`,
        );
        const modules: JsonRecord[] = [];
        for (const moduleRow of moduleRows) {
          const instanceName = requiredString(
            moduleRow,
            'name',
            `Subgraph '${subgraphName}' module`,
          );
          const definitionId = this.resolveModuleDefinitionId(
            moduleRow,
            instanceName,
            spfDefinitions,
            uiModules,
            usedUiModuleIds,
          );
          const definition = moduleDefinitionById.get(definitionId);
          if (!definition)
            throw new Error(
              `Module '${instanceName}' refers to missing SPF definition ${hex(definitionId)}.`,
            );
          const uiModule = uiModules.find(item => {
            return traceDebugFunction('callback@1863:41', {item: item}, () => {
              const itemDefinition = naturalId(
                item['definitionId'],
                'UI module definitionId',
              );
              if (itemDefinition !== definitionId) return false;
              const instanceId = naturalId(
                item['instanceId'],
                'UI module instanceId',
              );
              if (usedUiModuleIds.has(instanceId)) return false;
              const alias =
                typeof item['aliasName'] === 'string'
                  ? item['aliasName'].trim()
                  : '';
              if (alias) return fileName(alias) === instanceName;
              return true;
            });
          });
          const debugInstanceId = this.findDebugModuleInstanceId(
            input,
            subgraphName,
            instanceName,
          );
          let instanceNaturalId: number;
          if (uiModule) {
            instanceNaturalId = naturalId(
              uiModule['instanceId'],
              `Module '${instanceName}' instanceId`,
            );
            usedUiModuleIds.add(instanceNaturalId);
          } else if (debugInstanceId !== undefined) {
            instanceNaturalId = debugInstanceId;
          } else {
            instanceNaturalId = this.nextNaturalId(
              NaturalIdType.MODINSTANCE,
              `Module '${instanceName}' instanceId`,
            );
          }
          const containerId =
            moduleRow['containerId'] === undefined
              ? 0
              : naturalId(
                  moduleRow['containerId'],
                  `Module '${instanceName}' containerId`,
                );
          const inputCount =
            typeof moduleRow['inPortCount'] === 'number'
              ? moduleRow['inPortCount']
              : 0;
          const outputCount =
            typeof moduleRow['outPortCount'] === 'number'
              ? moduleRow['outPortCount']
              : 0;
          const moduleModel: JsonRecord = {
            instanceNaturalId,
            moduleNaturalId: definitionId,
            containerNaturalId: containerId,
            maxInputPorts: inputCount,
            maxOutputPorts: outputCount,
            properties: [],
          };
          modules.push(moduleModel);
          moduleReferences.set(`${subgraphName}\u0000${instanceName}`, {
            name: instanceName,
            subgraphId: id,
            instanceNaturalId,
            definitionId,
            definition,
            moduleModel,
          });
        }

        const subgraphModel: JsonRecord = {
          naturalId: id,
          spfProperties: [],
          driverProperties: [],
          modules,
          dataLinks: [],
          controlLinks: [],
          voiceTags: [],
        };
        this.readSubgraphProperties(
          subgraphModel,
          document,
          spfProperties,
          driverProperties,
        );
        subgraphModels.push(subgraphModel);
      }

      const usecaseModels = this.readUsecases(
        usecaseFiles,
        uiUsecases,
        keys,
        subgraphIds,
      );
      this.readGraphLinks(input, moduleReferences, subgraphModels, subgraphIds);
      const containerModels = this.readContainers(input, spfProperties);
      const calibrationData: JsonRecord[] = [];
      const tagData: JsonRecord[] = [];
      const taggedModules: JsonRecord[] = [];
      const tagKeys = tags.map(tag =>
        traceDebugFunction('tagKeys.map', {tag}, () => ({
          tagNaturalId: naturalId(tag['id'], 'Tag definition id'),
          keyIds: records(
            tag['keys'] ?? [],
            `Tag '${String(tag['name'])}' keys`,
          ).map(key =>
            traceDebugFunction('tagKeys.mapKey', {key}, () =>
              naturalId(key['id'], 'Tag key id'),
            ),
          ),
        })),
      );
      this.readSpfCalibration(
        input,
        subgraphIds,
        moduleReferences,
        spfDefinitions,
        tags,
        keys,
        calibrationData,
        tagData,
        taggedModules,
      );
      const driverCalibrationData = this.readDriverCalibration(
        input,
        driverDefinitions,
        keys,
      );
      const vcpmCalibrationData = this.readVcpmCalibration(
        subgraphFiles,
        subgraphIds,
        vcpmDefinitions,
        keys,
      );

      const headerInfo = getObject(
        this.document(input, 'acdb_header.json')['headerInfo'],
      );
      const version = getObject(headerInfo['acdbVersion']);
      const codecInfos = records(
        headerInfo['codecInfos'] ?? [],
        'acdb_header.json codecInfos',
      ).map(codec => {
        return traceDebugFunction('callback@2000:11', {codec: codec}, () => ({
          codecId: naturalId(codec['id'], 'ACDB codec id'),
          majorVersion: naturalId(
            codec['majorVersion'],
            'ACDB codec majorVersion',
          ),
          minorVersion: naturalId(
            codec['minorVersion'],
            'ACDB codec minorVersion',
          ),
        }));
      });

      const keyDefinitionModels = keys.map(key =>
        traceDebugFunction('keyDefinitionModels.map', {key}, () => ({
          keyNaturalId: naturalId(key['id'], 'Key definition id'),
          name: String(key['name'] ?? ''),
          isGraphKey: Boolean(key['isGraphKey']),
          isVoice: Boolean(key['isVoice']),
          isDynamic: Boolean(key['isDynamic']),
          isCalibrationKey: Boolean(key['isCalKey']),
          isSpfKey: Boolean(key['isSpfKey']),
          values: records(
            key['values'],
            `Key '${String(key['name'])}' values`,
          ).map(value =>
            traceDebugFunction('keyDefinitionModels.mapValue', {value}, () => ({
              valueNaturalId: naturalId(value['id'], 'Key value id'),
              name: String(value['name'] ?? ''),
            })),
          ),
        })),
      );

      const tagDefinitionModels = tags.map(tag =>
        traceDebugFunction('tagDefinitionModels.map', {tag}, () => ({
          tagNaturalId: naturalId(tag['id'], 'Tag definition id'),
          name: String(tag['name'] ?? ''),
          isVoice: Boolean(tag['isVoice']),
          supportedKeys: records(
            tag['keys'] ?? [],
            `Tag '${String(tag['name'])}' keys`,
          ).map(key =>
            traceDebugFunction('tagDefinitionModels.mapKey', {key}, () => ({
              keyNaturalId: naturalId(key['id'], 'Tag key id'),
              keyName: String(key['name'] ?? ''),
            })),
          ),
        })),
      );

      return {
        headerMetadata: {
          version: {
            major: naturalId(version['majorVersion'], 'ACDB majorVersion'),
            minor: naturalId(version['minorVersion'], 'ACDB minorVersion'),
            revision: naturalId(version['revision'], 'ACDB revision'),
            cplInfo: naturalId(version['cplInfo'], 'ACDB cplInfo'),
          },
          codecInfos,
          modifiedDate: 0,
          oemInfo: String(headerInfo['oemInfo'] ?? ''),
        },
        usecaseData: usecaseModels,
        subgraphData: subgraphModels,
        containerData: containerModels,
        calibrationData,
        vcpmCalibrationData,
        tagKeys,
        tagData,
        taggedModules,
        driverCalibrationData,
        keyDefinitions: keyDefinitionModels,
        tagDefinitions: tagDefinitionModels,
      } as unknown as DownloadEntities;
    });
  }

  private registerExistingNaturalIds(
    input: JsonTreeInput,
    uiSubgraphs: JsonRecord[],
    uiModules: JsonRecord[],
    subgraphFiles: Array<[string, JsonRecord]>,
  ): void {
    return traceDebugFunction(
      'registerExistingNaturalIds',
      {
        input: input,
        uiSubgraphs: uiSubgraphs,
        uiModules: uiModules,
        subgraphFiles: subgraphFiles,
      },
      () => {
        const entries: NaturalIdEntry[] = [];
        const add = (
          type: NaturalIdType,
          value: unknown,
          label: string,
        ): void => {
          return traceDebugFunction(
            'add',
            {type: type, value: value, label: label},
            () => {
              if (value !== undefined && value !== null) {
                entries.push({type, naturalId: naturalId(value, label)});
              }
            },
          );
        };

        for (const subgraph of uiSubgraphs) {
          add(NaturalIdType.SUBGRAPH, subgraph['id'], 'Workspace subgraph id');
        }
        for (const [, subgraph] of subgraphFiles) {
          const name = String(subgraph['name'] ?? 'unknown');
          add(NaturalIdType.SUBGRAPH, subgraph['id'], `Subgraph '${name}' id`);
          if (
            subgraph['id'] === undefined &&
            typeof subgraph['name'] === 'string' &&
            /^0x[\da-f]+$/i.test(subgraph['name'])
          ) {
            add(
              NaturalIdType.SUBGRAPH,
              subgraph['name'],
              `Subgraph '${name}' id`,
            );
          }
        }
        for (const module of uiModules) {
          add(
            NaturalIdType.MODINSTANCE,
            module['instanceId'],
            'Workspace module instanceId',
          );
        }
        for (const [file, calibration] of this.files(
          input,
          'SPFCalibration/',
        )) {
          add(
            NaturalIdType.MODINSTANCE,
            calibration['moduleInstanceId'],
            `Calibration file '${file}' module instanceId`,
          );
        }
        for (const [file, container] of this.files(
          input,
          'graphData/containers/',
        )) {
          add(
            NaturalIdType.CONTAINER,
            container['name'] ??
              file
                .split('/')
                .pop()
                ?.replace(/\.json$/i, ''),
            `Container in '${file}' id`,
          );
        }

        this.naturalIdGeneration.registerBatch(this.naturalIdScope, entries);
      },
    );
  }

  private findDebugModuleInstanceId(
    input: JsonTreeInput,
    subgraphName: string,
    moduleName: string,
  ): number | undefined {
    return traceDebugFunction(
      'findDebugModuleInstanceId',
      {input: input, subgraphName: subgraphName, moduleName: moduleName},
      () => {
        let instanceId: number | undefined;
        for (const [file, calibration] of this.files(
          input,
          'SPFCalibration/',
        )) {
          const segments = file.split('/');
          if (
            segments.length !== 3 ||
            segments[1] !== subgraphName ||
            calibration['name'] !== moduleName ||
            calibration['moduleInstanceId'] === undefined
          ) {
            continue;
          }
          const candidate = naturalId(
            calibration['moduleInstanceId'],
            `Calibration file '${file}' module instanceId`,
          );
          if (instanceId !== undefined && instanceId !== candidate) {
            throw new Error(
              `Module '${moduleName}' in subgraph '${subgraphName}' has conflicting debug instance IDs.`,
            );
          }
          instanceId = candidate;
        }
        return instanceId;
      },
    );
  }

  private nextNaturalId(type: NaturalIdType, label: string): number {
    return traceDebugFunction(
      'nextNaturalId',
      {type: type, label: label},
      () => {
        return naturalId(
          this.naturalIdGeneration.getNextId(this.naturalIdScope, type),
          label,
        );
      },
    );
  }

  private document(input: JsonTreeInput, name: string): JsonRecord {
    return traceDebugFunction('document', {input: input, name: name}, () => {
      const document = input.documents.get(name);
      if (
        typeof document !== 'object' ||
        document === null ||
        Array.isArray(document)
      ) {
        throw new Error(`JSON tree is missing object document '${name}'.`);
      }
      return document as JsonRecord;
    });
  }

  private files(
    input: JsonTreeInput,
    prefix: string,
  ): Array<[string, JsonRecord]> {
    return traceDebugFunction('files', {input: input, prefix: prefix}, () => {
      return [...input.documents.entries()]
        .filter(([name]) => {
          return traceDebugFunction('callback@2174:15', {name: name}, () =>
            name.startsWith(prefix),
          );
        })
        .map(([name, value]) => {
          return traceDebugFunction(
            'callback@2175:12',
            {name: name, value: value},
            () => {
              if (
                typeof value !== 'object' ||
                value === null ||
                Array.isArray(value)
              ) {
                throw new Error(
                  `JSON tree document '${name}' must contain an object.`,
                );
              }
              return [name, value as JsonRecord];
            },
          );
        });
    });
  }

  private resolveModuleDefinitionId(
    module: JsonRecord,
    instanceName: string,
    definitions: JsonRecord[],
    uiModules: JsonRecord[],
    usedInstances: Set<number>,
  ): number {
    return traceDebugFunction(
      'resolveModuleDefinitionId',
      {
        module: module,
        instanceName: instanceName,
        definitions: definitions,
        uiModules: uiModules,
        usedInstances: usedInstances,
      },
      () => {
        if (module['moduleId'] !== undefined)
          return naturalId(
            module['moduleId'],
            `Module '${instanceName}' moduleId`,
          );
        const aliased = uiModules.filter(item => {
          return traceDebugFunction(
            'callback@2199:7',
            {item: item},
            () =>
              typeof item['aliasName'] === 'string' &&
              fileName(item['aliasName'] as string) === instanceName,
          );
        });
        if (aliased.length === 1)
          return naturalId(
            aliased[0]!['definitionId'],
            `Module '${instanceName}' definitionId`,
          );
        const matches = definitions.filter(definition => {
          return traceDebugFunction(
            'callback@2208:40',
            {definition: definition},
            () => {
              const names = [
                definition['name'],
                definition['displayName'],
              ].filter((name): name is string => {
                return traceDebugFunction(
                  'callback@2210:9',
                  {name: name},
                  () => typeof name === 'string',
                );
              });
              return names.some(name => {
                return traceDebugFunction(
                  'callback@2212:25',
                  {name: name},
                  () => instanceName.startsWith(`${fileName(name)}_`),
                );
              });
            },
          );
        });
        if (matches.length === 1)
          return naturalId(
            matches[0]!['id'],
            `Module '${instanceName}' definition id`,
          );
        if (aliased.length > 1) {
          const unused = aliased.find(item => {
            return traceDebugFunction(
              'callback@2221:9',
              {item: item},
              () =>
                !usedInstances.has(
                  naturalId(item['instanceId'], 'UI module instanceId'),
                ),
            );
          });
          if (unused)
            return naturalId(
              unused['definitionId'],
              `Module '${instanceName}' definitionId`,
            );
        }
        throw new Error(
          `Cannot resolve module type for '${instanceName}'. Use a debug tree or preserve module type identity in workspace metadata.`,
        );
      },
    );
  }

  private readUsecases(
    files: Array<[string, JsonRecord]>,
    metadata: JsonRecord[],
    keys: JsonRecord[],
    subgraphIds: ReadonlyMap<string, number>,
  ): JsonRecord[] {
    return traceDebugFunction(
      'readUsecases',
      {files: files, metadata: metadata, keys: keys, subgraphIds: subgraphIds},
      () => {
        const unused = new Set(
          files.map((_, index) => {
            return traceDebugFunction(
              'callback@2243:38',
              {_: _, index: index},
              () => index,
            );
          }),
        );
        const ordered: Array<{document: JsonRecord; meta?: JsonRecord}> = [];
        for (const meta of metadata) {
          const gkv = String(meta['keyValue'] ?? '');
          const alias =
            typeof meta['aliasName'] === 'string' ? meta['aliasName'] : '';
          const index = [...unused].find(i => {
            return traceDebugFunction('callback@2249:38', {i: i}, () => {
              const document = files[i]![1];
              return (
                String(document['GKV'] ?? '') === gkv &&
                (!alias || String(document['name'] ?? '') === fileName(alias))
              );
            });
          });
          if (index !== undefined) {
            ordered.push({document: files[index]![1], meta});
            unused.delete(index);
          }
        }
        for (const index of [...unused].sort((a, b) => {
          return traceDebugFunction('callback@2261:42', {a: a, b: b}, () =>
            files[a]![0].localeCompare(files[b]![0]),
          );
        })) {
          ordered.push({document: files[index]![1]});
        }
        return ordered.map(({document, meta}, index) => {
          return traceDebugFunction(
            'callback@2266:24',
            {document: document, meta: meta, index: index},
            () => {
              const name = requiredString(document, 'name', 'Usecase document');
              const {keyIds, valueIds} = keyValuesFromText(
                String(document['GKV'] ?? ''),
                keys,
                `Usecase '${name}' GKV`,
              );
              const subgraphNames = document['subgraphs'];
              if (
                !Array.isArray(subgraphNames) ||
                subgraphNames.some(item => {
                  return traceDebugFunction(
                    'callback@2276:28',
                    {item: item},
                    () => typeof item !== 'string',
                  );
                })
              ) {
                throw new Error(
                  `Usecase '${name}' subgraphs must be a string array.`,
                );
              }
              const ids = (subgraphNames as string[]).map(subgraphName => {
                return traceDebugFunction(
                  'callback@2280:51',
                  {subgraphName: subgraphName},
                  () => {
                    const id = subgraphIds.get(subgraphName);
                    if (id === undefined)
                      throw new Error(
                        `Usecase '${name}' references unknown subgraph '${subgraphName}'.`,
                      );
                    return id;
                  },
                );
              });
              const pairs = records(
                document['subgraphPairs'],
                `Usecase '${name}' subgraphPairs`,
              ).map(pair => {
                return traceDebugFunction(
                  'callback@2291:13',
                  {pair: pair},
                  () => {
                    const source = subgraphIds.get(String(pair['src']));
                    const destination = subgraphIds.get(String(pair['dst']));
                    if (source === undefined || destination === undefined)
                      throw new Error(
                        `Usecase '${name}' contains an unresolved subgraph pair.`,
                      );
                    return {
                      sourceSubgraphNaturalId: source,
                      destSubgraphNaturalId: destination,
                    };
                  },
                );
              });
              const aliasId = meta?.['aliasId'];
              return {
                systemId: index + 1,
                keyIds,
                valueIds,
                subgraphIds: ids,
                subgraphPairs: pairs,
                ...(aliasId !== undefined
                  ? {aliasId: naturalId(aliasId, `Usecase '${name}' aliasId`)}
                  : {}),
                alias: name,
              };
            },
          );
        });
      },
    );
  }

  private readSubgraphProperties(
    model: JsonRecord,
    document: JsonRecord,
    spfProperties: JsonRecord[],
    driverProperties: JsonRecord[],
  ): void {
    return traceDebugFunction(
      'readSubgraphProperties',
      {
        model: model,
        document: document,
        spfProperties: spfProperties,
        driverProperties: driverProperties,
      },
      () => {
        for (const [field, definitions] of [
          ['spfProperties', spfProperties],
          ['driverProperties', driverProperties],
        ] as const) {
          const values = document[field];
          if (values === undefined) continue;
          if (
            typeof values !== 'object' ||
            values === null ||
            Array.isArray(values)
          ) {
            throw new Error(
              `Subgraph '${String(document['name'])}' ${field} must be an object.`,
            );
          }
          for (const [name, value] of Object.entries(values as JsonRecord)) {
            const definition = definitions.find(item => {
              return traceDebugFunction(
                'callback@2340:45',
                {item: item},
                () => item['name'] === name,
              );
            });
            if (!definition)
              throw new Error(
                `Subgraph property '${name}' has no workspace definition.`,
              );
            const structure = JSON.stringify(definition['elements'] ?? []);
            (model[field] as JsonRecord[]).push({
              propertyNaturalId: naturalId(
                definition['id'],
                `Property '${name}' id`,
              ),
              payload: encodePayload(
                value,
                structure,
                `Subgraph property '${name}'`,
              ),
            });
          }
        }
      },
    );
  }

  private readContainers(
    input: JsonTreeInput,
    definitions: JsonRecord[],
  ): JsonRecord[] {
    return traceDebugFunction(
      'readContainers',
      {input: input, definitions: definitions},
      () => {
        return this.files(input, 'graphData/containers/').map(
          ([file, document]) => {
            return traceDebugFunction(
              'callback@2366:7',
              {file: file, document: document},
              () => {
                const id = naturalId(
                  document['name'] ??
                    file
                      .split('/')
                      .pop()
                      ?.replace(/\.json$/i, ''),
                  `Container in '${file}' id`,
                );
                const props = getObject(document['properties']);
                const properties = Object.entries(props).map(
                  ([name, value]) => {
                    return traceDebugFunction(
                      'callback@2376:54',
                      {name: name, value: value},
                      () => {
                        const definition = definitions.find(item => {
                          return traceDebugFunction(
                            'callback@2377:47',
                            {item: item},
                            () => item['name'] === name,
                          );
                        });
                        if (!definition)
                          throw new Error(
                            `Container property '${name}' has no workspace definition.`,
                          );
                        return {
                          propertyNaturalId: naturalId(
                            definition['id'],
                            `Container property '${name}' id`,
                          ),
                          payload: encodePayload(
                            value,
                            JSON.stringify(definition['elements'] ?? []),
                            `Container property '${name}'`,
                          ),
                        };
                      },
                    );
                  },
                );
                return {containerNaturalId: id, properties};
              },
            );
          },
        );
      },
    );
  }

  private readGraphLinks(
    input: JsonTreeInput,
    modules: ReadonlyMap<string, JsonRecord>,
    subgraphs: JsonRecord[],
    subgraphIds: ReadonlyMap<string, number>,
  ): void {
    return traceDebugFunction(
      'readGraphLinks',
      {
        input: input,
        modules: modules,
        subgraphs: subgraphs,
        subgraphIds: subgraphIds,
      },
      () => {
        const subgraphById = new Map(
          subgraphs.map(item => {
            return traceDebugFunction('callback@2406:21', {item: item}, () => [
              item['naturalId'] as number,
              item,
            ]);
          }),
        );
        const portId = (
          module: JsonRecord | undefined,
          name: string,
          direction: 'input' | 'output' | 'control',
        ): number => {
          return traceDebugFunction(
            'portId',
            {module: module, name: name, direction: direction},
            () => {
              if (/^(?:0x[\da-f]+|\d+)$/i.test(name))
                return naturalId(name, `Link port '${name}' id`);
              if (!module)
                throw new Error(
                  `Unresolved endpoint port '${name}' must be a raw numeric ID.`,
                );
              const definition = module['definition'] as JsonRecord;
              const portsInfo =
                direction === 'input'
                  ? getObject(definition['inputPort'])
                  : direction === 'output'
                    ? getObject(definition['outputPort'])
                    : getObject(definition['controlPort']);
              const ports =
                direction === 'control'
                  ? Array.isArray(portsInfo['staticPorts'])
                    ? (portsInfo['staticPorts'] as JsonRecord[])
                    : []
                  : Array.isArray(portsInfo['ports'])
                    ? (portsInfo['ports'] as JsonRecord[])
                    : [];
              const found = ports.find(item => {
                return traceDebugFunction(
                  'callback@2434:32',
                  {item: item},
                  () => item['name'] === name,
                );
              });
              if (!found)
                throw new Error(
                  `Link port '${name}' is not defined on module '${String(module['name'])}'.`,
                );
              return naturalId(found['id'], `Link port '${name}' id`);
            },
          );
        };
        const resolve = (
          raw: unknown,
          defaultSubgraph: string | undefined,
          direction: 'input' | 'output' | 'control',
        ) => {
          return traceDebugFunction(
            'resolve',
            {raw: raw, defaultSubgraph: defaultSubgraph, direction: direction},
            () => {
              const endpointValue = getObject(raw);
              const subgraphName =
                typeof endpointValue['subgraph'] === 'string'
                  ? endpointValue['subgraph']
                  : defaultSubgraph;
              if (!subgraphName)
                throw new Error(
                  'Qualified link endpoint is missing its subgraph.',
                );
              const subgraphId = subgraphIds.get(subgraphName);
              if (subgraphId === undefined)
                throw new Error(
                  `Link endpoint references unknown subgraph '${subgraphName}'.`,
                );
              const moduleName = String(endpointValue['module'] ?? '');
              const module = modules.get(`${subgraphName}\u0000${moduleName}`);
              const invalidId = /^InvalidIId_(.+)$/i.exec(moduleName)?.[1];
              if (!module && invalidId === undefined) {
                throw new Error(
                  `Link endpoint references unknown module '${moduleName}' in subgraph '${subgraphName}'.`,
                );
              }
              const instanceId = module
                ? naturalId(
                    module['instanceNaturalId'],
                    `Module '${moduleName}' instanceId`,
                  )
                : naturalId(
                    invalidId,
                    `Unknown module endpoint '${moduleName}' ID`,
                  );
              return {
                subgraphName,
                subgraphId,
                instanceId,
                portId: portId(
                  module,
                  String(endpointValue['port'] ?? ''),
                  direction,
                ),
              };
            },
          );
        };
        const append = (
          sourceRaw: unknown,
          destinationRaw: unknown,
          properties: unknown,
          kind: 'local' | 'pair' | 'inter-usecase',
          defaultSource?: string,
          defaultDestination?: string,
          control = false,
        ) => {
          return traceDebugFunction(
            'append',
            {
              sourceRaw: sourceRaw,
              destinationRaw: destinationRaw,
              properties: properties,
              kind: kind,
              defaultSource: defaultSource,
              defaultDestination: defaultDestination,
              control: control,
            },
            () => {
              const direction = control ? 'control' : 'output';
              const destinationDirection = control ? 'control' : 'input';
              const source = resolve(sourceRaw, defaultSource, direction);
              const destination = resolve(
                destinationRaw,
                defaultDestination ?? source.subgraphName,
                destinationDirection,
              );
              const owner = subgraphById.get(source.subgraphId);
              if (!owner)
                throw new Error(
                  `Link references unknown source subgraph '${source.subgraphName}'.`,
                );
              const isInterUsecase = kind === 'inter-usecase';
              const controlProperties = getObject(properties);
              if (control) {
                (owner['controlLinks'] as JsonRecord[]).push({
                  peer1InstanceNaturalId: source.instanceId,
                  peer1PortNaturalId: source.portId,
                  peer2InstanceNaturalId: destination.instanceId,
                  peer2PortNaturalId: destination.portId,
                  isInterGraph: isInterUsecase,
                  ...(controlProperties['heapId'] !== undefined
                    ? {
                        heapId: naturalId(
                          controlProperties['heapId'],
                          'Control-link heapId',
                        ),
                      }
                    : {}),
                  intentIds: [],
                  sourceSubgraphNaturalId: source.subgraphId,
                  destinationSubgraphNaturalId: destination.subgraphId,
                });
              } else {
                (owner['dataLinks'] as JsonRecord[]).push({
                  sourceInstanceNaturalId: source.instanceId,
                  sourcePortNaturalId: source.portId,
                  destinationInstanceNaturalId: destination.instanceId,
                  destinationPortNaturalId: destination.portId,
                  isInterGraph: isInterUsecase,
                  sourceSubgraphNaturalId: source.subgraphId,
                  destinationSubgraphNaturalId: destination.subgraphId,
                });
              }
            },
          );
        };

        for (const [file, document] of this.files(
          input,
          'graphData/subgraphs/',
        )) {
          const subgraphName = requiredString(
            document,
            'name',
            `Subgraph document '${file}'`,
          );
          for (const link of records(
            document['dataLinks'] ?? [],
            `Subgraph '${subgraphName}' dataLinks`,
          )) {
            append(
              link['src'],
              link['dst'],
              undefined,
              'local',
              subgraphName,
              subgraphName,
            );
          }
          for (const link of records(
            document['ControlLinks'] ?? [],
            `Subgraph '${subgraphName}' ControlLinks`,
          )) {
            append(
              link['src'],
              link['dst'],
              link['properties'],
              'local',
              subgraphName,
              subgraphName,
              true,
            );
          }
        }

        for (const [file, document] of this.files(
          input,
          'graphData/subgraphPairs/',
        )) {
          const separator = file.lastIndexOf('-PAIRD-');
          if (separator < 0)
            throw new Error(`Pair document '${file}' has an invalid filename.`);
          const sourceSubgraph = file.slice(
            'graphData/subgraphPairs/'.length,
            separator,
          );
          const destinationSubgraph = file
            .slice(separator + '-PAIRD-'.length)
            .replace(/\.json$/i, '');
          for (const link of records(
            document['dataLinks'] ?? [],
            `Pair '${file}' dataLinks`,
          )) {
            append(
              link['src'],
              link['dst'],
              undefined,
              'pair',
              sourceSubgraph,
              destinationSubgraph,
            );
          }
          for (const link of records(
            document['ControlLinks'] ?? [],
            `Pair '${file}' ControlLinks`,
          )) {
            append(
              link['src'],
              link['dst'],
              link['properties'],
              'pair',
              sourceSubgraph,
              destinationSubgraph,
              true,
            );
          }
        }

        for (const link of records(
          this.document(input, 'graphData/interUsecaseLinks.json')[
            'dataLinks'
          ] ?? [],
          'interUsecaseLinks dataLinks',
        )) {
          append(link['src'], link['dst'], undefined, 'inter-usecase');
        }
        for (const link of records(
          this.document(input, 'graphData/interUsecaseLinks.json')[
            'ControlLinks'
          ] ?? [],
          'interUsecaseLinks ControlLinks',
        )) {
          append(
            link['src'],
            link['dst'],
            link['properties'],
            'inter-usecase',
            undefined,
            undefined,
            true,
          );
        }
      },
    );
  }

  private readSpfCalibration(
    input: JsonTreeInput,
    subgraphIds: ReadonlyMap<string, number>,
    moduleReferences: ReadonlyMap<string, JsonRecord>,
    moduleDefinitions: JsonRecord[],
    tagDefinitions: JsonRecord[],
    keys: JsonRecord[],
    calibrationOutput: JsonRecord[],
    tagOutput: JsonRecord[],
    taggedOutput: JsonRecord[],
  ): void {
    return traceDebugFunction(
      'readSpfCalibration',
      {
        input: input,
        subgraphIds: subgraphIds,
        moduleReferences: moduleReferences,
        moduleDefinitions: moduleDefinitions,
        tagDefinitions: tagDefinitions,
        keys: keys,
        calibrationOutput: calibrationOutput,
        tagOutput: tagOutput,
        taggedOutput: taggedOutput,
      },
      () => {
        const calibrationBySubgraph = new Map<number, JsonRecord>();
        const parameterRows = (definition: JsonRecord) => {
          return traceDebugFunction(
            'parameterRows',
            {definition: definition},
            () =>
              records(
                definition['parameters'] ?? [],
                `Module '${String(definition['name'])}' parameters`,
              ),
          );
        };
        for (const [file, document] of this.files(input, 'SPFCalibration/')) {
          const pieces = file.split('/');
          if (pieces.length !== 3)
            throw new Error(
              `Calibration file '${file}' must be under SPFCalibration/<subgraph>/.`,
            );
          const subgraphName = pieces[1]!;
          const subgraphId = subgraphIds.get(subgraphName);
          if (subgraphId === undefined)
            throw new Error(
              `Calibration file '${file}' references unknown subgraph '${subgraphName}'.`,
            );
          const moduleName = requiredString(
            document,
            'name',
            `Calibration file '${file}'`,
          );
          const reference = moduleReferences.get(
            `${subgraphName}\u0000${moduleName}`,
          );
          if (!reference)
            throw new Error(
              `Calibration file '${file}' references unknown module '${moduleName}'.`,
            );
          const instanceId = naturalId(
            document['moduleInstanceId'] ?? reference['instanceNaturalId'],
            `Calibration file '${file}' module instance id`,
          );
          const definitionId = naturalId(
            document['moduleId'] ?? reference['definitionId'],
            `Calibration file '${file}' module id`,
          );
          if (
            instanceId !== reference['instanceNaturalId'] ||
            definitionId !== reference['definitionId']
          ) {
            throw new Error(
              `Calibration file '${file}' identity does not match its subgraph module.`,
            );
          }
          const definition = moduleDefinitions.find(item => {
            return traceDebugFunction(
              'callback@2696:9',
              {item: item},
              () => naturalId(item['id'], 'SPF module id') === definitionId,
            );
          });
          if (!definition)
            throw new Error(
              `Calibration file '${file}' module definition is missing.`,
            );
          const calibration = records(
            document['calibration'] ?? [],
            `Calibration file '${file}' calibration`,
          );
          for (const record of calibration) {
            const ckv = keyValuesFromText(
              requiredString(record, 'ckv', `Calibration file '${file}' entry`),
              keys,
              `Calibration file '${file}' CKV`,
            );
            const paramsObject = getObject(record['params']);
            const parameters = Object.entries(paramsObject).map(
              ([name, value]) => {
                return traceDebugFunction(
                  'callback@2713:61',
                  {name: name, value: value},
                  () => {
                    const parameter = parameterRows(definition).find(item => {
                      return traceDebugFunction(
                        'callback@2715:13',
                        {item: item},
                        () => item['name'] === name,
                      );
                    });
                    if (!parameter)
                      throw new Error(
                        `Calibration parameter '${name}' is not defined by module '${String(definition['name'])}'.`,
                      );
                    return {
                      naturalId: naturalId(
                        parameter['id'],
                        `Calibration parameter '${name}' id`,
                      ),
                      pidType: String(parameter['pidType'] ?? ''),
                      payload: encodePayload(
                        value,
                        JSON.stringify(parameter['elements'] ?? []),
                        `Calibration parameter '${name}'`,
                      ),
                    };
                  },
                );
              },
            );
            const owner = calibrationBySubgraph.get(subgraphId) ?? {
              naturalId: subgraphId,
              masterKeys: [],
              keyValueCombinations: [],
            };
            const combinations = owner['keyValueCombinations'] as JsonRecord[];
            const key = `${ckv.keyIds.join(',')}:${ckv.valueIds.join(',')}`;
            let combination = combinations.find(item => {
              return traceDebugFunction(
                'callback@2741:45',
                {item: item},
                () => item['__key'] === key,
              );
            });
            if (!combination) {
              combination = {
                __key: key,
                keyIds: ckv.keyIds,
                valueIds: ckv.valueIds,
                modules: [],
              };
              combinations.push(combination);
            }
            (combination['modules'] as JsonRecord[]).push({
              naturalId: instanceId,
              parameters,
            });
            owner['masterKeys'] = ckv.keyIds.map(id =>
              traceDebugFunction('masterKeys.map', {id}, () => ({
                keyNaturalId: id,
                isDynamic: Boolean(
                  keys.find(item =>
                    traceDebugFunction(
                      'masterKeys.findKey',
                      {item, id},
                      () => naturalId(item['id'], 'Key id') === id,
                    ),
                  )?.['isDynamic'],
                ),
              })),
            );
            calibrationBySubgraph.set(subgraphId, owner);
          }

          const tags = getObject(document['tags']);
          for (const [tagName, groupValue] of Object.entries(tags)) {
            const tagDefinition =
              tagDefinitions.find(item => {
                return traceDebugFunction(
                  'callback@2769:31',
                  {item: item},
                  () => item['name'] === tagName,
                );
              }) ??
              tagDefinitions.find(item => {
                return traceDebugFunction(
                  'callback@2771:13',
                  {item: item},
                  () =>
                    tagName === `tagid_${hex(naturalId(item['id'], 'Tag id'))}`,
                );
              });
            if (!tagDefinition)
              throw new Error(
                `Calibration tag '${tagName}' has no workspace definition.`,
              );
            const tagId = naturalId(tagDefinition['id'], `Tag '${tagName}' id`);
            const tagKeys = records(
              tagDefinition['keys'] ?? [],
              `Tag '${tagName}' keys`,
            ).map(item => {
              return traceDebugFunction('callback@2781:15', {item: item}, () =>
                naturalId(item['id'], `Tag '${tagName}' key id`),
              );
            });
            const tkvs = records(
              getObject(groupValue)['tkvs'] ?? [],
              `Tag '${tagName}' tkvs`,
            );
            const tagModel = tagOutput.find(item => {
              return traceDebugFunction(
                'callback@2787:11',
                {item: item},
                () =>
                  item['subgraphNaturalId'] === subgraphId &&
                  item['tagNaturalId'] === tagId,
              );
            }) ?? {
              subgraphNaturalId: subgraphId,
              tagNaturalId: tagId,
              numTagKeyValues: tagKeys.length,
              tkvs: [],
            };
            if (!tagOutput.includes(tagModel)) tagOutput.push(tagModel);
            const taggedModel = taggedOutput.find(item => {
              return traceDebugFunction(
                'callback@2798:11',
                {item: item},
                () =>
                  item['subgraphNaturalId'] === subgraphId &&
                  item['tagNaturalId'] === tagId,
              );
            }) ?? {
              subgraphNaturalId: subgraphId,
              tagNaturalId: tagId,
              isVoice: Boolean(tagDefinition['isVoice']),
              moduleInstances: [],
            };
            if (!taggedOutput.includes(taggedModel))
              taggedOutput.push(taggedModel);
            (taggedModel['moduleInstances'] as JsonRecord[]).push({
              moduleNaturalId: definitionId,
              instanceNaturalId: instanceId,
            });
            for (const tkv of tkvs) {
              const values = keyValuesFromText(
                requiredString(tkv, 'tkv', `Tag '${tagName}' TKV`),
                keys,
                `Tag '${tagName}' TKV`,
              );
              if (
                values.keyIds.length !== tagKeys.length ||
                values.keyIds.some((id, index) => {
                  return traceDebugFunction(
                    'callback@2820:32',
                    {id: id, index: index},
                    () => id !== tagKeys[index],
                  );
                })
              ) {
                throw new Error(
                  `Tag '${tagName}' TKV keys do not match its workspace definition.`,
                );
              }
              const parameters = Object.entries(getObject(tkv['params'])).map(
                ([name, value]) => {
                  return traceDebugFunction(
                    'callback@2827:13',
                    {name: name, value: value},
                    () => {
                      const parameter = parameterRows(definition).find(item => {
                        return traceDebugFunction(
                          'callback@2829:17',
                          {item: item},
                          () => item['name'] === name,
                        );
                      });
                      if (!parameter)
                        throw new Error(
                          `Tag parameter '${name}' is not defined by module '${String(definition['name'])}'.`,
                        );
                      return {
                        naturalId: naturalId(
                          parameter['id'],
                          `Tag parameter '${name}' id`,
                        ),
                        payload: encodePayload(
                          value,
                          JSON.stringify(parameter['elements'] ?? []),
                          `Tag parameter '${name}'`,
                        ),
                      };
                    },
                  );
                },
              );
              (tagModel['tkvs'] as JsonRecord[]).push({
                tagKeyValues: values.valueIds,
                modules: [{naturalId: instanceId, parameters}],
              });
            }
          }
        }
        for (const model of calibrationBySubgraph.values()) {
          for (const item of model['keyValueCombinations'] as JsonRecord[]) {
            delete item['__key'];
          }
          calibrationOutput.push(model);
        }
      },
    );
  }

  private readDriverCalibration(
    input: JsonTreeInput,
    definitions: JsonRecord[],
    keys: JsonRecord[],
  ): JsonRecord[] {
    return traceDebugFunction(
      'readDriverCalibration',
      {input: input, definitions: definitions, keys: keys},
      () => {
        const groups = new Map<string, JsonRecord>();
        for (const [, document] of this.files(input, 'driverCalibration/')) {
          const moduleId = naturalId(
            document['moduleId'],
            'Driver calibration moduleId',
          );
          const definition = definitions.find(item => {
            return traceDebugFunction(
              'callback@2875:9',
              {item: item},
              () => naturalId(item['id'], 'Driver module id') === moduleId,
            );
          });
          if (!definition)
            throw new Error(
              `Driver calibration module ${hex(moduleId)} has no workspace definition.`,
            );
          for (const instance of records(
            document['instances'],
            `Driver '${String(document['module'])}' instances`,
          )) {
            const kv = keyValuesFromText(
              requiredString(instance, 'kv', 'Driver instance'),
              keys,
              'Driver KV',
            );
            const groupKey = `${moduleId}:${kv.keyIds.join(',')}`;
            let group = groups.get(groupKey);
            if (!group) {
              group = {naturalId: moduleId, keyIds: kv.keyIds, ckvs: []};
              groups.set(groupKey, group);
            }
            const params = Object.entries(getObject(instance['params'])).map(
              ([name, value]) => {
                return traceDebugFunction(
                  'callback@2897:11',
                  {name: name, value: value},
                  () => {
                    const parameter = records(
                      definition['parameters'] ?? [],
                      `Driver '${String(definition['name'])}' parameters`,
                    ).find(item => {
                      return traceDebugFunction(
                        'callback@2901:20',
                        {item: item},
                        () => item['name'] === name,
                      );
                    });
                    if (!parameter)
                      throw new Error(
                        `Driver parameter '${name}' is not defined by '${String(definition['name'])}'.`,
                      );
                    return {
                      naturalId: naturalId(
                        parameter['id'],
                        `Driver parameter '${name}' id`,
                      ),
                      payload: encodePayload(
                        value,
                        JSON.stringify(parameter['elements'] ?? []),
                        `Driver parameter '${name}'`,
                      ),
                    };
                  },
                );
              },
            );
            (group['ckvs'] as JsonRecord[]).push({
              valueIds: kv.valueIds,
              parameters: params,
            });
          }
        }
        return [...groups.values()];
      },
    );
  }

  private readVcpmCalibration(
    files: Array<[string, JsonRecord]>,
    subgraphIds: ReadonlyMap<string, number>,
    definitions: JsonRecord[],
    keys: JsonRecord[],
  ): JsonRecord[] {
    return traceDebugFunction(
      'readVcpmCalibration',
      {
        files: files,
        subgraphIds: subgraphIds,
        definitions: definitions,
        keys: keys,
      },
      () => {
        const output = new Map<number, JsonRecord>();
        const defaultDefinition =
          definitions.find(item => {
            return traceDebugFunction(
              'callback@2936:24',
              {item: item},
              () => naturalId(item['id'], 'VCPM module id') === 4,
            );
          }) ?? definitions[0];
        for (const [, document] of files) {
          const config = getObject(document['vcpmConfig']);
          if (!Array.isArray(config['calibration'])) continue;
          const name = requiredString(document, 'name', 'Subgraph document');
          const subgraphId = subgraphIds.get(name);
          if (subgraphId === undefined) continue;
          const definition =
            config['moduleId'] !== undefined
              ? definitions.find(item => {
                  return traceDebugFunction(
                    'callback@2947:15',
                    {item: item},
                    () =>
                      naturalId(item['id'], 'VCPM module id') ===
                      naturalId(config['moduleId'], 'VCPM moduleId'),
                  );
                })
              : defaultDefinition;
          if (!definition)
            throw new Error(
              `Subgraph '${name}' has VCPM data without a VCPM workspace definition.`,
            );
          const combinations: JsonRecord[] = [];
          for (const record of records(
            config['calibration'],
            `Subgraph '${name}' VCPM calibration`,
          )) {
            const kv = keyValuesFromText(
              String(record['ckv'] ?? ''),
              keys,
              `Subgraph '${name}' VCPM CKV`,
            );
            const params = Object.entries(getObject(record['params'])).map(
              ([parameterName, value]) => {
                return traceDebugFunction(
                  'callback@2967:11',
                  {parameterName: parameterName, value: value},
                  () => {
                    const parameter = records(
                      definition['parameters'] ?? [],
                      `VCPM '${String(definition['name'])}' parameters`,
                    ).find(item => {
                      return traceDebugFunction(
                        'callback@2971:20',
                        {item: item},
                        () => item['name'] === parameterName,
                      );
                    });
                    if (!parameter)
                      throw new Error(
                        `VCPM parameter '${parameterName}' is not defined.`,
                      );
                    return {
                      naturalId: naturalId(
                        parameter['id'],
                        `VCPM parameter '${parameterName}' id`,
                      ),
                      payload: encodePayload(
                        value,
                        JSON.stringify(parameter['elements'] ?? []),
                        `VCPM parameter '${parameterName}'`,
                      ),
                      pidType: String(parameter['pidType'] ?? ''),
                    };
                  },
                );
              },
            );
            combinations.push({
              keyIds: kv.keyIds,
              valueIds: kv.valueIds,
              modules: [
                {
                  naturalId: naturalId(definition['id'], 'VCPM module id'),
                  parameters: params,
                },
              ],
            });
          }
          output.set(subgraphId, {
            naturalId: subgraphId,
            masterKeys: [],
            keyValueCombinations: combinations,
          });
        }
        return [...output.values()];
      },
    );
  }
}
