/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
import {createCipheriv, createDecipheriv} from 'node:crypto';
import {AwspFileEnvelopeCodec} from '@arc/core';
import type {QwspCodecPort} from '@arc/core';

const QWSP_PASSWORD = 'Qact235!';
const QWSP_KEY_AND_IV = Buffer.from(QWSP_PASSWORD, 'utf16le');

export class QwspCodec implements QwspCodecPort {
  decryptToAwsp(qwspEnvelope: Uint8Array): Uint8Array {
    return traceDebugFunction(
      'decryptToAwsp',
      {qwspEnvelope: qwspEnvelope},
      () => {
        const envelope = AwspFileEnvelopeCodec.decode(qwspEnvelope);
        if (!AwspFileEnvelopeCodec.getEncrypted(envelope.header)) {
          throw new Error('QWSP input is marked as unencrypted in its header.');
        }

        try {
          const decipher = createDecipheriv(
            'aes-128-cbc',
            QWSP_KEY_AND_IV,
            QWSP_KEY_AND_IV,
          );
          const decrypted = Buffer.concat([
            decipher.update(envelope.payload),
            decipher.final(),
          ]);
          const header = AwspFileEnvelopeCodec.withEncryptedFlag(
            envelope.header,
            false,
          );
          return AwspFileEnvelopeCodec.encode(header, decrypted);
        } catch (error) {
          throw new Error(
            `Unable to decrypt QWSP ZIP payload: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      },
    );
  }

  encryptToQwsp(awspEnvelope: Uint8Array): Uint8Array {
    return traceDebugFunction(
      'encryptToQwsp',
      {awspEnvelope: awspEnvelope},
      () => {
        const envelope = AwspFileEnvelopeCodec.decode(awspEnvelope);
        if (AwspFileEnvelopeCodec.getEncrypted(envelope.header)) {
          throw new Error('AWSP input is unexpectedly marked as encrypted.');
        }

        try {
          const cipher = createCipheriv(
            'aes-128-cbc',
            QWSP_KEY_AND_IV,
            QWSP_KEY_AND_IV,
          );
          const encrypted = Buffer.concat([
            cipher.update(envelope.payload),
            cipher.final(),
          ]);
          const header = AwspFileEnvelopeCodec.withEncryptedFlag(
            envelope.header,
            true,
          );
          return AwspFileEnvelopeCodec.encode(header, encrypted);
        } catch (error) {
          throw new Error(
            `Unable to encrypt AWSP ZIP payload as QWSP: ${error instanceof Error ? error.message : String(error)}`,
          );
        }
      },
    );
  }
}

export function createQwspCodecPort(): QwspCodecPort {
  return traceDebugFunction('createQwspCodecPort', {}, () => {
    return new QwspCodec();
  });
}
