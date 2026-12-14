/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {randomUUID} from 'node:crypto';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {traceDebugFunction, withFunctionTraceLogger} from '@arc/core';
import type {Logger, LogData} from '@arc/core';
import {
  AsyncLocalStorageLogContextProvider,
  ConsoleTransport,
  FileTransport,
  LoggerFactory,
  PinoLogService,
} from '@arc/logger';
import type {LogProducerIdentity} from '@arc/logger';
import {getDatabasePath} from '@arc/api/dist/infrastructure-wrapper/database/database-path.js';

const CLI_SERVICE_NAME = 'acdb-convert';

const cliProducerIdentity: LogProducerIdentity = Object.freeze({
  serviceName: CLI_SERVICE_NAME,
  serviceInstanceId: randomUUID(),
});

const cliLogContext = new AsyncLocalStorageLogContextProvider();

class CliLogger implements Logger {
  constructor(private readonly inner: PinoLogService) {
    traceDebugFunction('CliLogger.constructor', {inner}, () => this, inner);
  }

  logVerbose(data: LogData): void {
    traceDebugFunction(
      'CliLogger.logVerbose',
      {data},
      () => this.inner.logVerbose(this.withSource(data)),
      this.inner,
    );
  }

  logDebug(data: LogData): void {
    traceDebugFunction(
      'CliLogger.logDebug',
      {data},
      () => this.inner.logDebug(this.withSource(data)),
      this.inner,
    );
  }

  logInfo(data: LogData): void {
    traceDebugFunction(
      'CliLogger.logInfo',
      {data},
      () => this.inner.logInfo(this.withSource(data)),
      this.inner,
    );
  }

  logWarn(data: LogData): void {
    traceDebugFunction(
      'CliLogger.logWarn',
      {data},
      () => this.inner.logWarn(this.withSource(data)),
      this.inner,
    );
  }

  logError(data: LogData): void {
    traceDebugFunction(
      'CliLogger.logError',
      {data},
      () => this.inner.logError(this.withSource(data)),
      this.inner,
    );
  }

  logCritical(data: LogData): void {
    traceDebugFunction(
      'CliLogger.logCritical',
      {data},
      () => this.inner.logCritical(this.withSource(data)),
      this.inner,
    );
  }

  private withSource(data: LogData): LogData & {action: string} {
    return traceDebugFunction(
      'CliLogger.withSource',
      {data},
      () => ({...data, source: 'CLI', action: data.eventName}),
      this.inner,
    );
  }
}

export interface CliLogging {
  readonly logger: Logger;
  readonly traceLogger: Logger;
  readonly logFilePath: string;
  flush(): Promise<void>;
}

const bootstrapLogger = new PinoLogService(
  new LoggerFactory().createLogger({
    level: 'trace',
    transports: [{transport: new ConsoleTransport(), level: 'debug'}],
  }),
  cliProducerIdentity,
  cliLogContext,
);

function formatTimestamp(date: Date): string {
  return traceDebugFunction(
    'formatTimestamp',
    {date},
    () => {
      const twoDigits = (value: number): string =>
        traceDebugFunction(
          'formatTimestamp.twoDigits',
          {value},
          () => String(value).padStart(2, '0'),
          bootstrapLogger,
        );
      const year = twoDigits(date.getFullYear() % 100);
      return `${twoDigits(date.getMonth() + 1)}${twoDigits(date.getDate())}${year}-${twoDigits(date.getHours())}${twoDigits(date.getMinutes())}${twoDigits(date.getSeconds())}`;
    },
    bootstrapLogger,
  );
}

export function createCliLogging(): Promise<CliLogging> {
  return traceDebugFunction(
    'createCliLogging',
    {},
    () => withFunctionTraceLogger(bootstrapLogger, createCliLoggingInternal),
    bootstrapLogger,
  );
}

async function createCliLoggingInternal(): Promise<CliLogging> {
  return traceDebugFunction(
    'createCliLoggingInternal',
    {},
    async () => {
      const startedAt = new Date();
      const timestamp = formatTimestamp(startedAt);
      const logRoot = path.join(
        path.dirname(getDatabasePath('database.db')),
        'logs',
        'acdb-convert',
      );
      const runDirectory = path.join(
        logRoot,
        `${timestamp}-${process.pid}-${randomUUID()}`,
      );
      await mkdir(runDirectory, {recursive: true});

      const consoleTransport = new ConsoleTransport();
      const fileTransport = new FileTransport();
      const pinoLogger = new LoggerFactory().createLogger({
        level: 'trace',
        transports: [
          {transport: consoleTransport, level: 'info'},
          {
            transport: fileTransport,
            level: 'trace',
            options: {
              logsDir: runDirectory,
              filename: `acdb-convert-log-${timestamp}.log`,
            },
          },
        ],
      });

      const logFilePath = path.join(
        runDirectory,
        `acdb-convert-log-${timestamp}.log`,
      );
      const traceLogger = new PinoLogService(
        pinoLogger,
        cliProducerIdentity,
        cliLogContext,
      );
      const logger = new CliLogger(traceLogger);
      logger.logInfo({
        eventName: 'cli_started',
        component: 'acdb-convert',
        tag: 'cli-lifecycle',
        description: 'ACDB Converter CLI started',
        timestamp: startedAt,
      });

      const result: CliLogging = {
        logger,
        traceLogger,
        logFilePath,
        flush: () =>
          traceDebugFunction(
            'CliLogging.flush',
            {},
            () =>
              new Promise<void>((resolve, reject) =>
                traceDebugFunction(
                  'CliLogging.flush.promiseExecutor',
                  {
                    resolve: resolve.name || '[Promise resolve function]',
                    reject: reject.name || '[Promise reject function]',
                  },
                  () => {
                    pinoLogger.flush(error =>
                      traceDebugFunction(
                        'CliLogging.flush.callback',
                        {error},
                        () => (error ? reject(error) : resolve()),
                        bootstrapLogger,
                      ),
                    );
                  },
                  bootstrapLogger,
                ),
              ),
            bootstrapLogger,
          ),
      };

      return result;
    },
    bootstrapLogger,
  );
}
