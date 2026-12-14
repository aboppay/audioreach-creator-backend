/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import 'reflect-metadata';
import type {
  CommandBus as CommandBusType,
  Logger,
  NaturalIdGenerationPort,
  QueryBus as QueryBusType,
  QueryServices,
  UnitOfWorkFactory,
} from '@arc/core';
import type {UnitOfWorkContext} from '@arc/core';
import {
  CommandBus,
  CommandHandlerRegistry,
  NaturalIdRegistry,
  QueryBus,
  QueryHandlerRegistry,
} from '@arc/core';
import {
  createWorkerPool,
  NodeFileSystemAdapter,
  NodeProfilerAdapter,
} from '@arc/fs';
import {
  DbQueryServices,
  EntityIdServiceRegistry,
  TypeOrmNaturalIdEntriesLoader,
} from '@arc/persistence';
import type {DataSource} from 'typeorm';
import {createTypeOrmUnitOfWorkFactory} from '@arc/api/dist/infrastructure-wrapper/persistence/unit-of-work/typeorm-unit-of-work.factory.js';
import {DataSourceProvider} from '@arc/api/dist/infrastructure-wrapper/database/providers/data-source-provider.js';
import {getDatabasePath} from '@arc/api/dist/infrastructure-wrapper/database/database-path.js';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';

export interface CliRuntime {
  readonly commandBus: CommandBusType;
  readonly queryBus: QueryBusType;
  readonly queryServices: QueryServices;
  readonly fileSystem: NodeFileSystemAdapter;
  readonly dataSource: DataSource;
  createUnitOfWork(): Promise<UnitOfWorkContext>;
  deleteProject(projectId: number): Promise<void>;
  close(): Promise<void>;
}

export async function createCliRuntime(logger: Logger): Promise<CliRuntime> {
  return traceDebugFunction('createCliRuntime', {logger: logger}, async () => {
    await mkdir(path.dirname(getDatabasePath('database.db')), {
      recursive: true,
    });

    const dataSourceProvider = new DataSourceProvider(logger);
    let workerPool: ReturnType<typeof createWorkerPool> | undefined;
    let dataSource: DataSource | undefined;

    try {
      dataSource = await dataSourceProvider.getDataSource();
      const idGeneration = new EntityIdServiceRegistry(dataSource);
      const naturalIdGeneration: NaturalIdGenerationPort =
        new NaturalIdRegistry(
          new TypeOrmNaturalIdEntriesLoader(dataSource.manager),
        );
      const unitOfWorkFactory: UnitOfWorkFactory =
        createTypeOrmUnitOfWorkFactory(dataSource, idGeneration, logger);
      const fileSystem = new NodeFileSystemAdapter();
      const profiler = new NodeProfilerAdapter();
      workerPool = createWorkerPool(undefined, logger);
      const queryServices = new DbQueryServices(dataSource, logger);
      const commandBus = new CommandBus(
        CommandHandlerRegistry.Instance,
        idGeneration,
        naturalIdGeneration,
        fileSystem,
        unitOfWorkFactory,
        workerPool,
        logger,
        profiler,
      );
      const queryBus = new QueryBus(
        queryServices,
        QueryHandlerRegistry.Instance,
        fileSystem,
        workerPool,
        logger,
        profiler,
      );

      return {
        commandBus,
        queryBus,
        queryServices,
        fileSystem,
        dataSource,
        createUnitOfWork: unitOfWorkFactory,
        deleteProject: async (projectId: number) => {
          return traceDebugFunction(
            'deleteProject',
            {projectId: projectId},
            async () => {
              const {uow, release} = await unitOfWorkFactory();
              try {
                await uow.getProjectRepository().deleteProject(projectId);
              } finally {
                await release();
              }
            },
          );
        },
        close: async () => {
          return traceDebugFunction('close', {}, async () => {
            await workerPool?.dispose();
            await dataSourceProvider.onModuleDestroy();
          });
        },
      };
    } catch (error) {
      await workerPool?.dispose();
      await dataSourceProvider.onModuleDestroy();
      throw error;
    }
  });
}
