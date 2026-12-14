#!/usr/bin/env node
/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {traceDebugFunction, withFunctionTraceLogger} from '@arc/core';
import {parseArguments, renderHelp, CliUsageError} from './arguments.js';
import {createCliLogging} from './logging.js';
import {detectQwspProvider} from './qwsp-provider.js';
import {convertForward, convertReverse} from './conversion.js';

export async function main(argv: readonly string[] = process.argv.slice(2)) {
  let logging: Awaited<ReturnType<typeof createCliLogging>>;
  try {
    logging = await createCliLogging();
  } catch (error) {
    const normalized =
      error instanceof Error ? error : new Error(String(error));
    process.stderr.write(
      `Unable to initialize acdb-convert logging: ${normalized.message}\n`,
    );
    return 1;
  }
  const exitCode = await withFunctionTraceLogger(logging.traceLogger, () =>
    traceDebugFunction('main', {argv}, async () => {
      let conversionExitCode = 0;

      try {
        const parsed = parseArguments(argv);
        let provider: Awaited<ReturnType<typeof detectQwspProvider>> = {
          available: false,
        };
        const needsQwspProvider =
          parsed.kind === 'help' ||
          parsed.options.operation === 'qwsp' ||
          (parsed.options.operation === 'json' &&
            parsed.options.workspaceFormat === 'qwsp');
        if (needsQwspProvider) {
          provider = await detectQwspProvider();
        }
        if (parsed.kind === 'help') {
          process.stdout.write(
            `${renderHelp(parsed.topic, provider.available)}\n`,
          );
          logging.logger.logInfo({
            eventName: 'help_displayed',
            component: 'acdb-convert',
            tag: 'cli-lifecycle',
            timestamp: new Date(),
            description: 'Displayed command usage information.',
          });
          return 0;
        }

        if (parsed.options.operation === 'json') {
          await convertReverse(parsed.options, provider, logging.logger);
        } else {
          await convertForward(parsed.options, provider, logging.logger);
        }

        logging.logger.logInfo({
          eventName: 'conversion_succeeded',
          component: 'acdb-convert',
          tag: 'conversion',
          timestamp: new Date(),
          description: 'Conversion completed successfully.',
        });
      } catch (error) {
        conversionExitCode = error instanceof CliUsageError ? 2 : 1;
        const normalized =
          error instanceof Error ? error : new Error(String(error));
        logging.logger.logError({
          eventName: 'conversion_failed',
          component: 'acdb-convert',
          tag: 'conversion',
          timestamp: new Date(),
          description: normalized.message,
          error: normalized,
        });
        if (error instanceof CliUsageError) {
          process.stderr.write(
            `${normalized.message}\nUse --help for usage.\n`,
          );
        }
      }
      return conversionExitCode;
    }),
  );
  await logging.flush();
  return exitCode;
}

const invokedPath = process.argv[1];
if (
  invokedPath &&
  import.meta.url === pathToFileURL(path.resolve(invokedPath)).href
) {
  process.exitCode = await main();
}
