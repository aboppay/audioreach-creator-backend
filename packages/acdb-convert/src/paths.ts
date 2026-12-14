/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import {access, lstat, stat} from 'node:fs/promises';
import {constants} from 'node:fs';
import {createInterface} from 'node:readline/promises';
import path from 'node:path';
import type {PathRef} from '@arc/core';
import type {CliOptions} from './arguments.js';
import {getHeaderAcdbPath} from './workspace-documents.js';

export async function requireFile(
  filePath: string,
  label: string,
): Promise<void> {
  return traceDebugFunction(
    'requireFile',
    {filePath: filePath, label: label},
    async () => {
      let fileStat;
      try {
        await access(filePath, constants.R_OK);
        fileStat = await stat(filePath);
      } catch {
        throw new Error(
          `${label} does not exist or cannot be read: ${filePath}`,
        );
      }
      if (!fileStat.isFile()) {
        throw new Error(`${label} is not a file: ${filePath}`);
      }
    },
  );
}

export async function requireDirectory(
  directoryPath: string,
  label: string,
): Promise<void> {
  return traceDebugFunction(
    'requireDirectory',
    {directoryPath: directoryPath, label: label},
    async () => {
      let directoryStat;
      try {
        await access(directoryPath, constants.R_OK);
        directoryStat = await stat(directoryPath);
      } catch {
        throw new Error(
          `${label} does not exist or cannot be read: ${directoryPath}`,
        );
      }
      if (!directoryStat.isDirectory()) {
        throw new Error(`${label} is not a directory: ${directoryPath}`);
      }
    },
  );
}

export function toPathRef(filePath: string): PathRef {
  return traceDebugFunction('toPathRef', {filePath: filePath}, () => {
    const absolutePath = path.resolve(filePath);
    return {
      kind: 'path',
      name: path.basename(absolutePath),
      uri: absolutePath,
      mimeType: 'application/octet-stream',
    };
  });
}

export async function resolveAcdbPath(
  explicitPath: string | undefined,
  workspaceHeader: Record<string, unknown>,
  workspacePath: string,
): Promise<string> {
  return traceDebugFunction(
    'resolveAcdbPath',
    {
      explicitPath: explicitPath,
      workspaceHeader: workspaceHeader,
      workspacePath: workspacePath,
    },
    async () => {
      if (explicitPath) {
        const absolutePath = path.resolve(explicitPath);
        await requireFile(absolutePath, 'ACDB input');
        return absolutePath;
      }

      const headerPath = getHeaderAcdbPath(workspaceHeader);
      if (headerPath) {
        const resolvedHeaderPath = path.isAbsolute(headerPath)
          ? path.normalize(headerPath)
          : path.resolve(path.dirname(workspacePath), headerPath);
        try {
          await requireFile(
            resolvedHeaderPath,
            'ACDB path from workspace header',
          );
          return resolvedHeaderPath;
        } catch (error) {
          if (!process.stdin.isTTY) {
            throw new Error(
              `ACDB path from workspace header is unavailable. Provide --acdb <file.acdb>. ${error instanceof Error ? error.message : String(error)}`,
            );
          }
        }
      }

      if (!process.stdin.isTTY) {
        throw new Error(
          'Workspace header has no usable acdbFilePath. Provide --acdb <file.acdb>.',
        );
      }

      const readline = createInterface({
        input: process.stdin,
        output: process.stdout,
      });
      try {
        const answer = await readline.question(
          'Path to the paired .acdb file: ',
        );
        if (!answer.trim()) throw new Error('No ACDB path was provided.');
        const resolvedPath = path.resolve(answer.trim());
        await requireFile(resolvedPath, 'ACDB input');
        return resolvedPath;
      } finally {
        readline.close();
      }
    },
  );
}

export function resolveOutputPaths(
  options: CliOptions,
  acdbPath?: string,
):
  | {readonly kind: 'forward'; readonly directory: string}
  | {
      readonly kind: 'reverse';
      readonly directory: string;
      readonly acdbFile: string;
      readonly workspaceFile: string;
      readonly workspaceExtension: '.awsp' | '.qwsp';
    } {
  return traceDebugFunction(
    'resolveOutputPaths',
    {options: options, acdbPath: acdbPath},
    () => {
      if (options.operation !== 'json') {
        if (!acdbPath)
          throw new Error('Internal error: ACDB input was not resolved.');
        const stem = path.basename(acdbPath).replace(/\.acdb$/i, '');
        const suffix = options.debug ? '_json_debug' : '_json';
        return {
          kind: 'forward',
          directory: options.outputDir
            ? path.resolve(options.outputDir)
            : path.join(path.dirname(acdbPath), `${stem}${suffix}`),
        };
      }

      const treeDirectory = path.resolve(options.treeDir);
      const treeName = path.basename(treeDirectory);
      const treeStem = treeName.replace(/_json(?:_debug)?$/i, '') || treeName;
      const outputBase = options.outputDir
        ? path.resolve(options.outputDir)
        : path.dirname(treeDirectory);
      const directory = path.join(outputBase, treeStem);
      const workspaceExtension =
        options.workspaceFormat === 'qwsp' ? '.qwsp' : '.awsp';
      return {
        kind: 'reverse',
        directory,
        acdbFile: path.join(directory, 'audio_cal.acdb'),
        workspaceFile: path.join(
          directory,
          `workspacefile${workspaceExtension}`,
        ),
        workspaceExtension,
      };
    },
  );
}

export async function assertForwardOutputDoesNotExist(
  outputDirectory: string,
): Promise<void> {
  return traceDebugFunction(
    'assertForwardOutputDoesNotExist',
    {outputDirectory: outputDirectory},
    async () => {
      try {
        await access(outputDirectory);
        throw new Error(`Output directory already exists: ${outputDirectory}`);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.startsWith('Output directory')
        ) {
          throw error;
        }
      }
    },
  );
}

export async function assertReverseOutputsAvailable(
  outputDirectory: string,
  acdbFile: string,
  workspaceFile: string,
  force: boolean,
): Promise<void> {
  return traceDebugFunction(
    'assertReverseOutputsAvailable',
    {
      outputDirectory: outputDirectory,
      acdbFile: acdbFile,
      workspaceFile: workspaceFile,
      force: force,
    },
    async () => {
      const statIfPresent = async (filePath: string) => {
        return traceDebugFunction(
          'statIfPresent',
          {filePath: filePath},
          async () => {
            try {
              return await lstat(filePath);
            } catch (error) {
              if (
                typeof error === 'object' &&
                error !== null &&
                'code' in error &&
                error.code === 'ENOENT'
              ) {
                return undefined;
              }
              throw error;
            }
          },
        );
      };

      const directoryStat = await statIfPresent(outputDirectory);
      if (directoryStat && !directoryStat.isDirectory()) {
        throw new Error(`Output path is not a directory: ${outputDirectory}`);
      }

      const existing: string[] = [];
      for (const file of [acdbFile, workspaceFile]) {
        const metadata = await statIfPresent(file);
        if (!metadata) continue;
        if (!metadata.isFile()) {
          throw new Error(`Output path is not a regular file: ${file}`);
        }
        existing.push(file);
      }
      if (existing.length > 0 && !force) {
        throw new Error(
          `Output file already exists: ${existing.join(', ')}. Use --force to replace only these files.`,
        );
      }
    },
  );
}
