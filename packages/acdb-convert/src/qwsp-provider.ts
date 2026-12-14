/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import type {QwspCodecPort} from '@arc/core';

export interface QwspProviderStatus {
  readonly available: boolean;
  readonly codec?: QwspCodecPort;
}

function isOptionalProviderMissing(error: unknown): boolean {
  return traceDebugFunction('isOptionalProviderMissing', {error: error}, () => {
    if (typeof error !== 'object' || error === null) return false;
    const candidate = error as {code?: unknown; message?: unknown};
    return (
      candidate.code === 'ERR_MODULE_NOT_FOUND' &&
      typeof candidate.message === 'string' &&
      candidate.message.includes('@arc/qwsp-codec')
    );
  });
}

export async function detectQwspProvider(): Promise<QwspProviderStatus> {
  return traceDebugFunction('detectQwspProvider', {}, async () => {
    try {
      const provider = await import('@arc/qwsp-codec');
      if (typeof provider.createQwspCodecPort !== 'function') {
        throw new Error(
          '@arc/qwsp-codec is installed but does not export createQwspCodecPort().',
        );
      }
      const codec = provider.createQwspCodecPort();
      if (
        typeof codec.decryptToAwsp !== 'function' ||
        typeof codec.encryptToQwsp !== 'function'
      ) {
        throw new Error(
          '@arc/qwsp-codec has an incompatible QWSP codec interface.',
        );
      }
      return {available: true, codec};
    } catch (error) {
      if (isOptionalProviderMissing(error)) return {available: false};
      throw error;
    }
  });
}
