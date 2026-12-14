/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {BaseQuery} from '../../shared/base-query.js';

export interface WorkspaceJsonDocuments {
  readonly definitions: Uint8Array;
  readonly configuration: Uint8Array;
  readonly uiMetadata: Uint8Array;
}

/**
 * Query to download the .acdb and .awsp files for a project.
 * Dispatched via QueryBus — read-only operation.
 */
export class DownloadFileQuery extends BaseQuery {
  constructor(
    public readonly projectId: number,
    clientId: string,
    public readonly options?: {
      workspaceDocuments?: WorkspaceJsonDocuments;
      acdbFilePath?: string;
    },
  ) {
    super(clientId);
  }
}
