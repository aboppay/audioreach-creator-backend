/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

/** Parsed AWSP/QWSP envelope. The payload is the complete ZIP byte sequence. */
import {traceDebugFunction} from '../../../shared/types/logger.interface.js';
export interface AwspFileEnvelope {
  readonly header: Record<string, unknown>;
  readonly payload: Uint8Array;
}

const MAGIC = new Uint8Array([0x41, 0x57, 0x53, 0x50]);
const UINT32_SIZE = 4;

/**
 * Reads and writes the shared AWSP/QWSP binary envelope without depending on
 * Node.js APIs. QWSP differs by encrypting the ZIP payload and setting the
 * workspaceFileInfo.isEncrypted header flag.
 */
export class AwspFileEnvelopeCodec {
  static decode(bytes: Uint8Array): AwspFileEnvelope {
    return traceDebugFunction('decode', {bytes: bytes}, () => {
      if (bytes.byteLength < MAGIC.byteLength + UINT32_SIZE * 2) {
        throw new Error(
          'Workspace file is truncated before its envelope header.',
        );
      }

      for (let index = 0; index < MAGIC.byteLength; index += 1) {
        if (bytes[index] !== MAGIC[index]) {
          throw new Error('Workspace file has invalid AWSP magic bytes.');
        }
      }

      const view = new DataView(
        bytes.buffer,
        bytes.byteOffset,
        bytes.byteLength,
      );
      let offset = MAGIC.byteLength;
      const headerLength = view.getUint32(offset, true);
      offset += UINT32_SIZE;

      if (headerLength > bytes.byteLength - offset - UINT32_SIZE) {
        throw new Error('Workspace file header length exceeds the file size.');
      }

      let headerValue: unknown;
      try {
        headerValue = JSON.parse(
          new TextDecoder('utf-8', {fatal: true}).decode(
            bytes.subarray(offset, offset + headerLength),
          ),
        ) as unknown;
      } catch (error) {
        throw new Error(
          `Workspace file header is not valid UTF-8 JSON: ${error instanceof Error ? error.message : String(error)}`,
        );
      }

      if (
        typeof headerValue !== 'object' ||
        headerValue === null ||
        Array.isArray(headerValue)
      ) {
        throw new Error('Workspace file header must be a JSON object.');
      }
      offset += headerLength;

      const payloadLength = view.getUint32(offset, true);
      offset += UINT32_SIZE;
      if (payloadLength !== bytes.byteLength - offset) {
        throw new Error(
          `Workspace file payload length mismatch (header says ${payloadLength}, found ${bytes.byteLength - offset}).`,
        );
      }

      return {
        header: headerValue as Record<string, unknown>,
        payload: bytes.slice(offset),
      };
    });
  }

  static encode(
    header: Record<string, unknown>,
    payload: Uint8Array,
  ): Uint8Array {
    return traceDebugFunction(
      'encode',
      {header: header, payload: payload},
      () => {
        const headerBytes = new TextEncoder().encode(JSON.stringify(header));
        if (
          headerBytes.byteLength > 0xffffffff ||
          payload.byteLength > 0xffffffff
        ) {
          throw new Error(
            'Workspace file header or payload exceeds the format limit.',
          );
        }

        const result = new Uint8Array(
          MAGIC.byteLength +
            UINT32_SIZE +
            headerBytes.byteLength +
            UINT32_SIZE +
            payload.byteLength,
        );
        const view = new DataView(result.buffer);
        let offset = 0;
        result.set(MAGIC, offset);
        offset += MAGIC.byteLength;
        view.setUint32(offset, headerBytes.byteLength, true);
        offset += UINT32_SIZE;
        result.set(headerBytes, offset);
        offset += headerBytes.byteLength;
        view.setUint32(offset, payload.byteLength, true);
        offset += UINT32_SIZE;
        result.set(payload, offset);
        return result;
      },
    );
  }

  static getEncrypted(header: Record<string, unknown>): boolean {
    return traceDebugFunction('getEncrypted', {header: header}, () => {
      const fileInfo = header['workspaceFileInfo'];
      if (typeof fileInfo !== 'object' || fileInfo === null) {
        throw new Error('Workspace file header is missing workspaceFileInfo.');
      }
      const value = (fileInfo as Record<string, unknown>)['isEncrypted'];
      if (typeof value !== 'boolean') {
        throw new Error(
          'Workspace file header has an invalid isEncrypted flag.',
        );
      }
      return value;
    });
  }

  static withEncryptedFlag(
    header: Record<string, unknown>,
    isEncrypted: boolean,
  ): Record<string, unknown> {
    return traceDebugFunction(
      'withEncryptedFlag',
      {header: header, isEncrypted: isEncrypted},
      () => {
        const fileInfo = header['workspaceFileInfo'];
        if (
          typeof fileInfo !== 'object' ||
          fileInfo === null ||
          Array.isArray(fileInfo)
        ) {
          throw new Error(
            'Workspace file header is missing workspaceFileInfo.',
          );
        }
        return {
          ...header,
          workspaceFileInfo: {
            ...(fileInfo as Record<string, unknown>),
            isEncrypted,
          },
        };
      },
    );
  }
}

/** Optional Node-backed capability for QWSP ZIP-payload encryption. */
export interface QwspCodecPort {
  decryptToAwsp(qwspEnvelope: Uint8Array): Uint8Array;
  encryptToQwsp(awspEnvelope: Uint8Array): Uint8Array;
}
