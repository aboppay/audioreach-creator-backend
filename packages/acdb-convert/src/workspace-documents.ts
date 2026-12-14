/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {AwspFileEnvelopeCodec} from '@arc/core';
import type {QwspCodecPort, WorkspaceJsonDocuments} from '@arc/core';
import {NodeFileSystemAdapter} from '@arc/fs';

const WORKSPACE_FILES = {
  definitions: 'definitions.json',
  configuration: 'configuration.json',
  uiMetadata: 'ui-metadata.json',
} as const;

export interface ReadWorkspaceResult {
  readonly awspEnvelope: Uint8Array;
  readonly header: Record<string, unknown>;
  readonly documents: WorkspaceJsonDocuments;
}

function requireJsonObject(bytes: Uint8Array, relativePath: string): unknown {
  return traceDebugFunction(
    'requireJsonObject',
    {bytes: bytes, relativePath: relativePath},
    () => {
      let parsed: unknown;
      try {
        const source = new TextDecoder('utf-8', {fatal: true}).decode(bytes);
        parsed = JSON.parse(source) as unknown;
      } catch (error) {
        throw new Error(
          `${relativePath} is not valid UTF-8 JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (
        typeof parsed !== 'object' ||
        parsed === null ||
        Array.isArray(parsed)
      ) {
        throw new Error(`${relativePath} must contain a JSON object.`);
      }
      return parsed;
    },
  );
}

function validateWorkspaceDocuments(documents: WorkspaceJsonDocuments): void {
  return traceDebugFunction(
    'validateWorkspaceDocuments',
    {documents: documents},
    () => {
      const definitions = requireJsonObject(
        documents.definitions,
        'workspace/definitions.json',
      ) as Record<string, unknown>;
      for (const key of [
        'keys',
        'tags',
        'spfProperties',
        'driverProperties',
        'spfModules',
        'driverModules',
        'vcpmModules',
        'processors',
        'containerTypes',
      ]) {
        if (!Array.isArray(definitions[key])) {
          throw new Error(
            `workspace/definitions.json is missing the required array '${key}'.`,
          );
        }
      }
      requireJsonObject(
        documents.configuration,
        'workspace/configuration.json',
      );
      requireJsonObject(documents.uiMetadata, 'workspace/ui-metadata.json');
    },
  );
}

async function readArchiveDocuments(
  payload: Uint8Array,
  fileSystem: NodeFileSystemAdapter,
): Promise<WorkspaceJsonDocuments> {
  return traceDebugFunction(
    'readArchiveDocuments',
    {payload: payload, fileSystem: fileSystem},
    async () => {
      const extractionRoot = await mkdtemp(
        path.join(tmpdir(), 'acdb-convert-workspace-'),
      );
      try {
        await fileSystem.unzipBuffer(payload, extractionRoot);
        const entries = await Promise.all([
          readFile(path.join(extractionRoot, WORKSPACE_FILES.definitions)),
          readFile(path.join(extractionRoot, WORKSPACE_FILES.configuration)),
          readFile(path.join(extractionRoot, WORKSPACE_FILES.uiMetadata)),
        ]);
        const documents: WorkspaceJsonDocuments = {
          definitions: new Uint8Array(entries[0]),
          configuration: new Uint8Array(entries[1]),
          uiMetadata: new Uint8Array(entries[2]),
        };
        validateWorkspaceDocuments(documents);
        return documents;
      } catch (error) {
        throw new Error(
          `Workspace archive must contain valid definitions.json, configuration.json, and ui-metadata.json entries: ${error instanceof Error ? error.message : String(error)}`,
        );
      } finally {
        await rm(extractionRoot, {recursive: true, force: true});
      }
    },
  );
}

export async function readWorkspaceInput(
  workspacePath: string,
  kind: 'awsp' | 'qwsp',
  qwspCodec: QwspCodecPort | undefined,
  fileSystem = new NodeFileSystemAdapter(),
): Promise<ReadWorkspaceResult> {
  return traceDebugFunction(
    'readWorkspaceInput',
    {
      workspacePath: workspacePath,
      kind: kind,
      qwspCodec: qwspCodec,
      fileSystem: fileSystem,
    },
    async () => {
      const sourceBytes = new Uint8Array(await readFile(workspacePath));
      let awspEnvelopeBytes: Uint8Array<ArrayBufferLike> = sourceBytes;

      if (kind === 'qwsp') {
        if (!qwspCodec) {
          throw new Error(
            'QWSP conversion requires the optional @arc/qwsp-codec provider, which is unavailable.',
          );
        }
        awspEnvelopeBytes = qwspCodec.decryptToAwsp(sourceBytes);
      }

      const envelope = AwspFileEnvelopeCodec.decode(awspEnvelopeBytes);
      if (AwspFileEnvelopeCodec.getEncrypted(envelope.header)) {
        throw new Error(
          'Workspace is marked encrypted but was not converted to an AWSP representation.',
        );
      }

      const documents = await readArchiveDocuments(
        envelope.payload,
        fileSystem,
      );
      return {
        awspEnvelope: awspEnvelopeBytes,
        header: envelope.header,
        documents,
      };
    },
  );
}

export async function readWorkspaceDocumentsFromTree(
  treeDirectory: string,
): Promise<WorkspaceJsonDocuments> {
  return traceDebugFunction(
    'readWorkspaceDocumentsFromTree',
    {treeDirectory: treeDirectory},
    async () => {
      const workspaceDirectory = path.join(treeDirectory, 'workspace');
      let documents: WorkspaceJsonDocuments;
      try {
        const [definitions, configuration, uiMetadata] = await Promise.all([
          readFile(path.join(workspaceDirectory, WORKSPACE_FILES.definitions)),
          readFile(
            path.join(workspaceDirectory, WORKSPACE_FILES.configuration),
          ),
          readFile(path.join(workspaceDirectory, WORKSPACE_FILES.uiMetadata)),
        ]);
        documents = {
          definitions: new Uint8Array(definitions),
          configuration: new Uint8Array(configuration),
          uiMetadata: new Uint8Array(uiMetadata),
        };
      } catch (error) {
        throw new Error(
          `JSON tree is missing a required workspace document: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      validateWorkspaceDocuments(documents);
      return documents;
    },
  );
}

export function getHeaderAcdbPath(
  header: Record<string, unknown>,
): string | undefined {
  return traceDebugFunction('getHeaderAcdbPath', {header: header}, () => {
    const value = header['acdbFilePath'];
    return typeof value === 'string' && value.trim().length > 0
      ? value.trim()
      : undefined;
  });
}
