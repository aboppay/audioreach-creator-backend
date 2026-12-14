/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import {mkdtemp, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import type {DownloadEntities, Logger} from '@arc/core';
import {
  AcdbFileSerializer,
  AwspFileSerializer,
  DownloadFileQuery,
  JsonTreeEntityBuilder,
  JsonTreeWriter,
  NaturalIdRegistry,
  UploadFileCommand,
} from '@arc/core';
import {NodeFileSystemAdapter} from '@arc/fs';
import type {CliOptions} from './arguments.js';
import type {QwspProviderStatus} from './qwsp-provider.js';
import {readWorkspaceInput} from './workspace-documents.js';
import {
  assertForwardOutputDoesNotExist,
  assertReverseOutputsAvailable,
  requireFile,
  resolveAcdbPath,
  resolveOutputPaths,
  toPathRef,
} from './paths.js';
import {publishBinaryPair, publishTreeDirectory} from './output-publisher.js';
import {createCliRuntime} from './runtime.js';
import {JsonTreeReader} from './json-tree-reader.js';

type CliRuntime = Awaited<ReturnType<typeof createCliRuntime>>;

interface UploadedProject {
  projectId: string;
  openStatus: string;
  issues?: readonly {message?: string}[];
}

interface SerializedFiles {
  readonly acdbFile: {readonly content: Uint8Array};
  readonly workspaceFile: {readonly content: Uint8Array};
}

// Natural IDs are scoped to a real file system ID in ARC. The reverse mapper
// uses this reserved in-memory scope before the temporary project is uploaded.
const JSON_TREE_ID_GENERATION_SCOPE = -1;

async function uploadBinaryPair(
  runtime: CliRuntime,
  acdbPath: string,
  awspPath: string,
  logger: Logger,
  onProjectCreated: (projectId: number) => void,
): Promise<number> {
  return traceDebugFunction(
    'uploadBinaryPair',
    {
      runtime: runtime,
      acdbPath: acdbPath,
      awspPath: awspPath,
      logger: logger,
      onProjectCreated: onProjectCreated,
    },
    async () => {
      const upload = await runtime.commandBus.execute<UploadedProject>(
        new UploadFileCommand(toPathRef(acdbPath), toPathRef(awspPath)),
      );
      const projectId = Number(upload.projectId);
      if (!Number.isSafeInteger(projectId) || projectId < 0) {
        throw new Error('ARC upload returned an invalid temporary project ID.');
      }
      onProjectCreated(projectId);
      if (upload.openStatus !== 'READY') {
        const issueSummary = (upload.issues ?? [])
          .map(issue => {
            return traceDebugFunction(
              'callback@69:12',
              {issue: issue},
              () => issue.message,
            );
          })
          .filter((message): message is string => {
            return traceDebugFunction(
              'callback@70:15',
              {message: message},
              () => Boolean(message),
            );
          })
          .join('; ');
        throw new Error(
          `ARC upload completed with status ${upload.openStatus}; refusing to continue with incomplete data.${
            issueSummary ? ` ${issueSummary}` : ''
          }`,
        );
      }
      if (upload.issues?.length) {
        const issueSummary = upload.issues
          .map(issue => {
            return traceDebugFunction(
              'callback@80:12',
              {issue: issue},
              () => issue.message,
            );
          })
          .filter((message): message is string => {
            return traceDebugFunction(
              'callback@81:15',
              {message: message},
              () => Boolean(message),
            );
          })
          .join('; ');
        if (issueSummary) {
          logger.logWarn({
            eventName: 'upload_reported_issues',
            component: 'acdb-convert',
            tag: 'conversion',
            description: issueSummary,
            timestamp: new Date(),
          });
        }
      }
      return projectId;
    },
  );
}

async function cleanupConversion(
  temporaryDirectory: string,
  runtime: CliRuntime | undefined,
  projectId: number | undefined,
  logger: Logger,
  conversionError: unknown,
): Promise<void> {
  return traceDebugFunction(
    'cleanupConversion',
    {
      temporaryDirectory: temporaryDirectory,
      runtime: runtime,
      projectId: projectId,
      logger: logger,
      conversionError: conversionError,
    },
    async () => {
      const cleanupErrors: Array<{label: string; error: unknown}> = [];
      const attempt = async (label: string, action: () => Promise<void>) => {
        return traceDebugFunction(
          'attempt',
          {label: label, action: action},
          async () => {
            try {
              await action();
            } catch (error) {
              cleanupErrors.push({label, error});
              logger.logWarn({
                eventName: 'conversion_cleanup_failed',
                component: 'acdb-convert',
                tag: 'conversion',
                description: `${label}: ${error instanceof Error ? error.message : String(error)}`,
                timestamp: new Date(),
              });
            }
          },
        );
      };

      if (runtime && projectId !== undefined) {
        await attempt('Temporary project deletion', () => {
          return traceDebugFunction('callback@120:49', {}, () =>
            runtime.deleteProject(projectId),
          );
        });
      }
      if (runtime)
        await attempt('Runtime shutdown', () => {
          return traceDebugFunction('callback@124:50', {}, () =>
            runtime.close(),
          );
        });
      await attempt('Temporary file cleanup', () => {
        return traceDebugFunction('callback@125:43', {}, () =>
          rm(temporaryDirectory, {recursive: true, force: true}),
        );
      });

      if (cleanupErrors.length > 0) {
        const messages = cleanupErrors
          .map(item => {
            return traceDebugFunction(
              'callback@132:9',
              {item: item},
              () =>
                `${item.label}: ${item.error instanceof Error ? item.error.message : String(item.error)}`,
            );
          })
          .join('; ');
        const conversionMessage =
          conversionError instanceof Error
            ? ` Original conversion error: ${conversionError.message}.`
            : '';
        throw new Error(
          `Conversion cleanup failed: ${messages}.${conversionMessage}`,
          {
            cause: new AggregateError([
              ...(conversionError === undefined ? [] : [conversionError]),
              ...cleanupErrors.map(item => {
                return traceDebugFunction(
                  'callback@145:32',
                  {item: item},
                  () => item.error,
                );
              }),
            ]),
          },
        );
      }
    },
  );
}

export async function convertForward(
  options: Extract<CliOptions, {operation: 'qwsp' | 'awsp'}>,
  provider: QwspProviderStatus,
  logger: Logger,
): Promise<void> {
  return traceDebugFunction(
    'convertForward',
    {options: options, provider: provider, logger: logger},
    async () => {
      const workspacePath = path.resolve(options.workspacePath);
      await requireFile(workspacePath, 'Workspace input');
      const workspace = await readWorkspaceInput(
        workspacePath,
        options.operation,
        provider.codec,
      );
      const acdbPath = await resolveAcdbPath(
        options.acdbPath,
        workspace.header,
        workspacePath,
      );
      if (!acdbPath.toLowerCase().endsWith('.acdb')) {
        throw new Error(
          `ACDB input must have the .acdb extension: ${acdbPath}`,
        );
      }
      const output = resolveOutputPaths(options, acdbPath);
      if (output.kind !== 'forward')
        throw new Error('Internal output path error.');
      await assertForwardOutputDoesNotExist(output.directory);

      const temporaryDirectory = await mkdtemp(
        path.join(tmpdir(), 'acdb-convert-forward-'),
      );
      const awspPath = path.join(temporaryDirectory, 'workspace.awsp');
      let runtime: CliRuntime | undefined;
      let projectId: number | undefined;
      let conversionError: unknown;
      try {
        await writeFile(awspPath, workspace.awspEnvelope);
        runtime = await createCliRuntime(logger);
        projectId = await uploadBinaryPair(
          runtime,
          acdbPath,
          awspPath,
          logger,
          createdProjectId => {
            return traceDebugFunction(
              'callback@191:7',
              {createdProjectId: createdProjectId},
              () => {
                projectId = createdProjectId;
              },
            );
          },
        );

        const fileSystemId =
          await runtime.queryServices.projectQueryService.getFileIdByProjectId(
            projectId,
          );
        const entities: DownloadEntities =
          await runtime.queryServices.bulkReadQueryService.readAllEntitiesForFile(
            fileSystemId,
          );
        const treeDocuments = new JsonTreeWriter().write(
          entities,
          options.debug,
        );
        const outputDocuments = new Map<string, string | Uint8Array>(
          treeDocuments,
        );
        outputDocuments.set(
          'workspace/definitions.json',
          workspace.documents.definitions,
        );
        outputDocuments.set(
          'workspace/configuration.json',
          workspace.documents.configuration,
        );
        outputDocuments.set(
          'workspace/ui-metadata.json',
          workspace.documents.uiMetadata,
        );
        await publishTreeDirectory(output.directory, outputDocuments);
      } catch (error) {
        conversionError = error;
        throw error;
      } finally {
        await cleanupConversion(
          temporaryDirectory,
          runtime,
          projectId,
          logger,
          conversionError,
        );
      }
    },
  );
}

export async function convertReverse(
  options: Extract<CliOptions, {operation: 'json'}>,
  provider: QwspProviderStatus,
  logger: Logger,
): Promise<void> {
  return traceDebugFunction(
    'convertReverse',
    {options: options, provider: provider, logger: logger},
    async () => {
      if (options.workspaceFormat === 'qwsp' && !provider.codec) {
        throw new Error(
          '--json2qact requires the optional @arc/qwsp-codec provider. Use --json2arc to write AWSP.',
        );
      }

      const input = await new JsonTreeReader().read(options.treeDir);
      const output = resolveOutputPaths(options);
      if (output.kind !== 'reverse')
        throw new Error('Internal output path error.');
      await assertReverseOutputsAvailable(
        output.directory,
        output.acdbFile,
        output.workspaceFile,
        options.force,
      );

      const naturalIdGeneration = new NaturalIdRegistry();
      const entities = new JsonTreeEntityBuilder(
        naturalIdGeneration,
        JSON_TREE_ID_GENERATION_SCOPE,
      ).build(input);
      const temporaryDirectory = await mkdtemp(
        path.join(tmpdir(), 'acdb-convert-reverse-'),
      );
      const intermediateAcdbPath = path.join(
        temporaryDirectory,
        'audio_cal.acdb',
      );
      const intermediateAwspPath = path.join(
        temporaryDirectory,
        'workspacefile.awsp',
      );
      let runtime: CliRuntime | undefined;
      let projectId: number | undefined;
      let conversionError: unknown;
      try {
        const [intermediateAcdb, intermediateAwsp] = await Promise.all([
          new AcdbFileSerializer(undefined, logger).serialize(entities),
          new AwspFileSerializer(new NodeFileSystemAdapter(), logger).serialize(
            entities,
            {
              acdbFilePath: path.basename(output.acdbFile),
              workspaceDocuments: input.workspaceDocuments,
            },
          ),
        ]);
        await Promise.all([
          writeFile(intermediateAcdbPath, intermediateAcdb),
          writeFile(intermediateAwspPath, intermediateAwsp),
        ]);

        runtime = await createCliRuntime(logger);
        projectId = await uploadBinaryPair(
          runtime,
          intermediateAcdbPath,
          intermediateAwspPath,
          logger,
          createdProjectId => {
            return traceDebugFunction(
              'callback@292:7',
              {createdProjectId: createdProjectId},
              () => {
                projectId = createdProjectId;
              },
            );
          },
        );
        const serialized = await runtime.queryBus.execute<SerializedFiles>(
          new DownloadFileQuery(projectId, 'acdb-convert', {
            acdbFilePath: path.basename(output.acdbFile),
            workspaceDocuments: input.workspaceDocuments,
          }),
        );
        const workspaceBytes =
          output.workspaceExtension === '.qwsp'
            ? provider.codec!.encryptToQwsp(serialized.workspaceFile.content)
            : serialized.workspaceFile.content;
        await publishBinaryPair(
          output.directory,
          serialized.acdbFile.content,
          workspaceBytes,
          {
            acdbPath: output.acdbFile,
            workspacePath: output.workspaceFile,
            force: options.force,
          },
        );
      } catch (error) {
        conversionError = error;
        throw error;
      } finally {
        await cleanupConversion(
          temporaryDirectory,
          runtime,
          projectId,
          logger,
          conversionError,
        );
      }
    },
  );
}
