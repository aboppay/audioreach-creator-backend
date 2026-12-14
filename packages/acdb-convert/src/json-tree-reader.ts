/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import {lstat, readFile, readdir} from 'node:fs/promises';
import path from 'node:path';
import type {JsonTreeInput} from '@arc/core';
import {readWorkspaceDocumentsFromTree} from './workspace-documents.js';

async function enumerateJsonFiles(
  root: string,
  directory: string,
): Promise<string[]> {
  return traceDebugFunction(
    'enumerateJsonFiles',
    {root: root, directory: directory},
    async () => {
      const entries = await readdir(directory, {withFileTypes: true});
      const files: string[] = [];
      for (const entry of entries) {
        const absolute = path.join(directory, entry.name);
        const metadata = await lstat(absolute);
        if (metadata.isSymbolicLink()) {
          throw new Error(
            `JSON tree must not contain symbolic links: ${absolute}`,
          );
        }
        if (entry.isDirectory()) {
          files.push(...(await enumerateJsonFiles(root, absolute)));
        } else if (entry.isFile()) {
          if (path.extname(entry.name).toLowerCase() !== '.json') {
            throw new Error(`JSON tree contains a non-JSON file: ${absolute}`);
          }
          files.push(path.relative(root, absolute).split(path.sep).join('/'));
        } else {
          throw new Error(
            `JSON tree contains an unsupported filesystem entry: ${absolute}`,
          );
        }
      }
      return files;
    },
  );
}

function parseObject(source: Uint8Array, relativePath: string): unknown {
  return traceDebugFunction(
    'parseObject',
    {source: source, relativePath: relativePath},
    () => {
      let result: unknown;
      try {
        result = JSON.parse(
          new TextDecoder('utf-8', {fatal: true}).decode(source),
        ) as unknown;
      } catch (error) {
        throw new Error(
          `${relativePath} is not valid UTF-8 JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
      if (
        typeof result !== 'object' ||
        result === null ||
        Array.isArray(result)
      ) {
        throw new Error(`${relativePath} must contain a JSON object.`);
      }
      return result;
    },
  );
}

export class JsonTreeReader {
  async read(treeDirectory: string): Promise<JsonTreeInput> {
    return traceDebugFunction(
      'read',
      {treeDirectory: treeDirectory},
      async () => {
        const root = path.resolve(treeDirectory);
        const relativeFiles = (await enumerateJsonFiles(root, root)).sort();
        if (!relativeFiles.includes('acdb_header.json')) {
          throw new Error('JSON tree is missing acdb_header.json.');
        }

        const workspaceFiles = relativeFiles
          .filter(file => {
            return traceDebugFunction('callback@65:15', {file: file}, () =>
              file.startsWith('workspace/'),
            );
          })
          .sort();
        const expectedWorkspaceFiles = [
          'workspace/configuration.json',
          'workspace/definitions.json',
          'workspace/ui-metadata.json',
        ];
        if (
          workspaceFiles.length !== expectedWorkspaceFiles.length ||
          expectedWorkspaceFiles.some(file => {
            return traceDebugFunction(
              'callback@74:35',
              {file: file},
              () => !workspaceFiles.includes(file),
            );
          })
        ) {
          throw new Error(
            'workspace/ must contain exactly definitions.json, configuration.json, and ui-metadata.json.',
          );
        }

        const documents = new Map<string, unknown>();
        for (const relativePath of relativeFiles) {
          const fileBytes = new Uint8Array(
            await readFile(path.join(root, ...relativePath.split('/'))),
          );
          documents.set(relativePath, parseObject(fileBytes, relativePath));
        }

        const header = documents.get('acdb_header.json') as Record<
          string,
          unknown
        >;
        const headerInfo = header['headerInfo'];
        if (
          typeof headerInfo !== 'object' ||
          headerInfo === null ||
          Array.isArray(headerInfo)
        ) {
          throw new Error(
            'acdb_header.json must contain an object named headerInfo.',
          );
        }

        const workspaceDocuments = await readWorkspaceDocumentsFromTree(root);
        return {documents, workspaceDocuments};
      },
    );
  }
}
