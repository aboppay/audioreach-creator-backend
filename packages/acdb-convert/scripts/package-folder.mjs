#!/usr/bin/env node
/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {spawnSync} from 'node:child_process';
import {
  access,
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {traceDebugFunction, withFunctionTraceLogger} from '@arc/core';
import {ConsoleTransport, LoggerFactory, PinoLogService} from '@arc/logger';

const debugLogger = new PinoLogService(
  new LoggerFactory().createLogger({
    level: 'trace',
    transports: [{transport: new ConsoleTransport(), level: 'debug'}],
  }),
);

const packageRoot = path.dirname(fileURLToPath(import.meta.url));
const workspaceRoot = path.resolve(packageRoot, '../..');

async function assertNoSymbolicLinks(root, directory = root) {
  return traceDebugFunction(
    'assertNoSymbolicLinks',
    {root, directory},
    async () => {
      for (const name of await readdir(directory)) {
        const entryPath = path.join(directory, name);
        const entryStats = await lstat(entryPath);
        if (entryStats.isSymbolicLink()) {
          throw new Error(
            'Distributable contains a symbolic link: ' +
              path.relative(root, entryPath),
          );
        }
        if (entryStats.isDirectory()) {
          await assertNoSymbolicLinks(root, entryPath);
        }
      }
    },
  );
}

async function packageFolderMain(args) {
  return traceDebugFunction('packageFolderMain', {args}, async () => {
    let outputArgument;
    for (const value of args) {
      if (value !== '--') {
        outputArgument = value;
        break;
      }
    }
    if (!outputArgument) {
      throw new Error('Usage: package:folder -- <output-directory>');
    }

    const output = path.resolve(outputArgument);
    const parent = path.dirname(output);
    const nodeRuntime = process.env['ACDB_CONVERT_NODE_RUNTIME'];
    if (!nodeRuntime) {
      throw new Error(
        'Set ACDB_CONVERT_NODE_RUNTIME to the target Node.js 22 executable.',
      );
    }
    await access(nodeRuntime);

    try {
      await access(output);
      throw new Error('Output directory already exists: ' + output);
    } catch (error) {
      if (
        error instanceof Error &&
        error.message.startsWith('Output directory')
      ) {
        throw error;
      }
    }

    await mkdir(parent, {recursive: true});
    const staging = path.join(
      parent,
      '.acdb-convert-deploy-' + process.pid + '-' + Date.now(),
    );
    try {
      const runtimeInfo = spawnSync(
        nodeRuntime,
        [
          '-p',
          'JSON.stringify({execPath:process.execPath,platform:process.platform,arch:process.arch,version:process.versions.node})',
        ],
        {encoding: 'utf8'},
      );
      if (runtimeInfo.error || runtimeInfo.status !== 0) {
        throw (
          runtimeInfo.error ??
          new Error('Unable to inspect the supplied Node.js runtime.')
        );
      }
      const runtimeTarget = JSON.parse(runtimeInfo.stdout.trim());
      if (
        typeof runtimeTarget.execPath !== 'string' ||
        runtimeTarget.execPath.length === 0
      ) {
        throw new Error('Unable to resolve the target Node.js executable.');
      }
      await access(runtimeTarget.execPath);

      const runtimeMajor = Number.parseInt(
        String(runtimeTarget.version).split('.')[0] ?? '',
        10,
      );
      if (!Number.isSafeInteger(runtimeMajor) || runtimeMajor < 22) {
        throw new Error('The distributable must use Node.js 22 or newer.');
      }
      if (
        runtimeTarget.platform !== process.platform ||
        runtimeTarget.arch !== process.arch
      ) {
        throw new Error(
          `The supplied Node.js runtime targets ${runtimeTarget.platform}-${runtimeTarget.arch}; ` +
            `build dependencies on a matching runner (${process.platform}-${process.arch}).`,
        );
      }

      const command = process.platform === 'win32' ? 'pnpm.cmd' : 'pnpm';
      const deployment = spawnSync(
        command,
        [
          '--config.node-linker=hoisted',
          '--filter',
          'acdb-convert',
          'deploy',
          '--prod',
          '--legacy',
          staging,
        ],
        {
          cwd: workspaceRoot,
          stdio: 'inherit',
          shell: process.platform === 'win32',
        },
      );
      if (deployment.error || deployment.status !== 0) {
        throw (
          deployment.error ??
          new Error(
            'pnpm deploy failed with exit code ' + deployment.status + '.',
          )
        );
      }

      const executableName = process.platform === 'win32' ? 'node.exe' : 'node';
      await copyFile(
        runtimeTarget.execPath,
        path.join(staging, executableName),
      );
      if (process.platform === 'win32') {
        await writeFile(
          path.join(staging, 'acdb-convert.cmd'),
          '@echo off\r\n"%~dp0node.exe" "%~dp0dist\\bin.js" %*\r\n',
        );
      } else {
        const launcher = path.join(staging, 'acdb-convert');
        await writeFile(
          launcher,
          '#!/bin/sh\nexec "$(dirname "$0")/node" "$(dirname "$0")/dist/bin.js" "$@"\n',
        );
        await chmod(launcher, 0o755);
      }

      await assertNoSymbolicLinks(staging);

      try {
        await access(output);
        throw new Error('Output directory already exists: ' + output);
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.startsWith('Output directory')
        ) {
          throw error;
        }
      }
      await rename(staging, output);
    } catch (error) {
      await rm(staging, {recursive: true, force: true});
      throw error;
    }
  });
}

await withFunctionTraceLogger(debugLogger, () =>
  traceDebugFunction(
    'packageFolderMainInvocation',
    {args: process.argv.slice(2)},
    () => packageFolderMain(process.argv.slice(2)),
  ),
);
