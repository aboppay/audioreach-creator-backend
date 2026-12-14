/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import type {DownloadEntities} from '../../../ports/persistence/query-services/bulk-read/bulk-read-query-service.js';
import type {FileSystemPort} from '../../../ports/file-system/file-system.port.js';
import {AwspFileEnvelopeCodec} from '../../shared/awsp-file-envelope-codec.js';
import {
  FILE_NAMES,
  FILE_EXTENSIONS,
  DEFINITION_BLOCK_NAMES,
} from '../../shared/constants/definition-block-names.js';
import type {AwspFileHeader} from '../../shared/awsp-serializers/headers/index.js';
import type {WorkspaceFileVersion} from '../../shared/awsp-serializers/version.js';
import {AwspDefinitionsMapper} from './awsp-definitions-mapper.js';
import {UiMetadataBuilder} from './ui-metadata-builder.js';
import type {Logger} from '../../../../shared/types/logger.interface.js';
import {withFunctionTraceLogger} from '../../../../shared/types/logger.interface.js';
import type {WorkspaceJsonDocuments} from '../download-file.query.js';

/**
 * Serializes domain entities to AWSP format.
 *
 * AWSP file binary layout:
 *   [4]  Magic "AWSP"
 *   [4]  Header length (uint32 little-endian)
 *   [N]  Header JSON (UTF-8)
 *   [4]  Raw data length (uint32 little-endian)
 *   [M]  ZIP archive containing:
 *          definitions.json, configuration.json, ui-metadata.json
 */
export class AwspFileSerializer {
  constructor(
    private readonly fileSystem: FileSystemPort,
    private readonly logger?: Logger,
  ) {}

  /**
   * Serialize entities to AWSP file format.
   *
   * @param _entities - Domain entities from database (unused in empty file implementation)
   * @param options - Optional metadata written into the binary header
   * @returns AWSP file as Uint8Array
   * @throws Error if ZIP creation or binary wrapping fails
   */
  async serialize(
    entities: DownloadEntities,
    options?: {
      acdbFilePath?: string;
      eacFilePath?: string;
      version?: WorkspaceFileVersion;
      workspaceDocuments?: WorkspaceJsonDocuments;
    },
  ): Promise<Uint8Array> {
    try {
      const workspaceDocuments = options?.workspaceDocuments;
      let definitionsContent: string | Uint8Array;
      let configurationContent: string | Uint8Array;
      let uiMetadataContent: string | Uint8Array;
      if (workspaceDocuments) {
        definitionsContent = workspaceDocuments.definitions;
        configurationContent = workspaceDocuments.configuration;
        uiMetadataContent = workspaceDocuments.uiMetadata;
      } else {
        const mapper = new AwspDefinitionsMapper();
        const keyDefs = entities.keyDefinitions
          ? mapper.toAwspKeyDefinitions(entities.keyDefinitions)
          : [];
        const tagDefs = entities.tagDefinitions
          ? mapper.toAwspTagDefinitions(entities.tagDefinitions)
          : [];
        const spfModDefs = entities.spfModuleDefinitions
          ? mapper.toAwspSpfModuleDefinitions(entities.spfModuleDefinitions)
          : [];
        const driverModDefs = entities.driverModuleDefinitions
          ? mapper.toDriverModuleDefinitions(entities.driverModuleDefinitions)
          : [];
        const spfPropDefs = entities.spfPropertyDefinitions
          ? mapper.toSpfPropertyDefinitions(entities.spfPropertyDefinitions)
          : [];
        const driverPropDefs = entities.driverPropertyDefinitions
          ? mapper.toDriverPropertyDefinitions(
              entities.driverPropertyDefinitions,
            )
          : [];
        const processorDefs = entities.processorDefinitions
          ? mapper.toProcessorDefinitions(entities.processorDefinitions)
          : [];
        const containerTypeDefs = entities.containerTypeDefinitions
          ? mapper.toContainerTypeDefinitions(entities.containerTypeDefinitions)
          : [];
        const vcpmModDefs = entities.vcpmModuleDefinitions
          ? mapper.toVcpmModuleDefinitions(entities.vcpmModuleDefinitions)
          : [];
        const definitions = {
          [DEFINITION_BLOCK_NAMES.KEY_DEFINITIONS]: keyDefs.map(k =>
            k.toJSON(),
          ),
          [DEFINITION_BLOCK_NAMES.TAG_DEFINITIONS]: tagDefs.map(t =>
            t.toJSON(),
          ),
          [DEFINITION_BLOCK_NAMES.SPF_MODULE_DEFINITIONS]: spfModDefs.map(m =>
            m.toJSON(),
          ),
          [DEFINITION_BLOCK_NAMES.DRIVER_MODULE_DEFINITIONS]: driverModDefs.map(
            m => m.toJSON(),
          ),
          [DEFINITION_BLOCK_NAMES.SPF_PROPERTY_DEFINITIONS]: spfPropDefs.map(
            p => p.toJSON(),
          ),
          [DEFINITION_BLOCK_NAMES.DRIVER_PROPERTY_DEFINITIONS]:
            driverPropDefs.map(p => p.toJSON()),
          [DEFINITION_BLOCK_NAMES.SUPPORTED_PROCESSORS]: processorDefs.map(p =>
            p.toJSON(),
          ),
          [DEFINITION_BLOCK_NAMES.SUPPORTED_CONTAINER_TYPES]:
            containerTypeDefs.map(ct => ct.toJSON()),
          [DEFINITION_BLOCK_NAMES.VCPM_MODULE_DEFINITIONS]: vcpmModDefs.map(m =>
            m.toJSON(),
          ),
        };
        definitionsContent = JSON.stringify(definitions);
        configurationContent = this.buildConfigurationJson(entities);
        uiMetadataContent = JSON.stringify(
          new UiMetadataBuilder(this.logger).build(entities).toJSON(),
        );
      }

      const files = new Map<string, string | Uint8Array>([
        [FILE_NAMES.DEFINITIONS_JSON, definitionsContent],
        [FILE_NAMES.CONFIGURATION_JSON, configurationContent],
        [FILE_NAMES.UI_METADATA_JSON, uiMetadataContent],
      ]);

      const zipBuffer = await this.fileSystem.zipToBuffer(files);

      const header: AwspFileHeader = {
        version: options?.version ?? {major: 9, minor: 0},
        acdbFilePath: options?.acdbFilePath ?? '',
        eacFilePath: options?.eacFilePath ?? '',
        workspaceFileInfo: {type: 'JSON', isZipped: true, isEncrypted: false},
      };

      return withFunctionTraceLogger(this.logger, () =>
        AwspFileEnvelopeCodec.encode(
          header as unknown as Record<string, unknown>,
          zipBuffer,
        ),
      );
    } catch (error) {
      throw new Error(
        `Failed to serialize ${FILE_EXTENSIONS.AWSP} file: ${error instanceof Error ? error.message : String(error)}`,
      );
    }
  }

  /**
   * Build the wire-format configuration.json string from persisted configuration data.
   * Re-wraps portStrategy and defaultProcessorDomain into the object shapes that
   * PortStrategySchema and ProcessorDomainIdSchema expect during upload parsing.
   */
  private buildConfigurationJson(entities: DownloadEntities): string {
    const config = entities.configurationData;
    if (!config) return '{}';

    const hexId = `0x${config.defaultProcessorDomain.toString(16).toUpperCase()}`;
    const configJson: Record<string, unknown> = {
      version: JSON.parse(config.versionConfig) as unknown,
      portStrategy: {strategy: config.portStrategy},
      defaultProcessorDomain: {id: hexId},
      rtc: JSON.parse(config.rtcConfig) as Record<string, unknown>,
      alsaLib: JSON.parse(config.alsaLibConfig) as Record<string, unknown>,
      ...(config.validationConfig
        ? {
            validation: JSON.parse(config.validationConfig) as Record<
              string,
              unknown
            >,
          }
        : {}),
      ...(config.alsaMetaData
        ? {alsaMetaData: JSON.parse(config.alsaMetaData) as unknown[]}
        : {}),
      ...(config.alsaTagData
        ? {alsaTagData: JSON.parse(config.alsaTagData) as unknown[]}
        : {}),
    };
    return JSON.stringify(configJson);
  }
}
