/*
 * Copyright (c) Qualcomm Technologies, Inc. and/or its subsidiaries.
 * SPDX-License-Identifier: BSD-3-Clause
 */

import {traceDebugFunction} from '@arc/core';
export type HelpTopic = 'qwsp' | 'awsp' | 'json';

export type CliOptions =
  | {
      readonly operation: 'qwsp' | 'awsp';
      readonly workspacePath: string;
      readonly acdbPath?: string;
      readonly outputDir?: string;
      readonly debug: boolean;
    }
  | {
      readonly operation: 'json';
      readonly treeDir: string;
      readonly workspaceFormat: 'qwsp' | 'awsp';
      readonly outputDir?: string;
      readonly force: boolean;
    };

export type ParsedArguments =
  | {readonly kind: 'help'; readonly topic?: HelpTopic}
  | {readonly kind: 'convert'; readonly options: CliOptions};

export class CliUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CliUsageError';
    traceDebugFunction('CliUsageError.constructor', {message}, () => this);
  }
}

function isHelpTopic(value: string | undefined): value is HelpTopic {
  return traceDebugFunction('isHelpTopic', {value: value}, () => {
    return value === 'qwsp' || value === 'awsp' || value === 'json';
  });
}

export function parseArguments(argv: readonly string[]): ParsedArguments {
  return traceDebugFunction('parseArguments', {argv: argv}, () => {
    // pnpm forwards its run separator to the command as an argument.
    while (argv[0] === '--') {
      argv = argv.slice(1);
    }

    const helpIndex = argv.indexOf('--help');
    if (helpIndex >= 0) {
      const topic = argv[helpIndex + 1];
      if (topic !== undefined && topic.startsWith('--')) {
        return {kind: 'help'};
      }
      if (topic !== undefined && !isHelpTopic(topic)) {
        throw new CliUsageError(
          `Unknown help topic '${topic}'. Choose qwsp, awsp, or json.`,
        );
      }
      return {kind: 'help', ...(topic ? {topic} : {})};
    }

    const values = new Map<string, string>();
    const switches = new Set<string>();
    const valuedOptions = new Set([
      '--qwsp',
      '--awsp',
      '--json2qact',
      '--json2arc',
      '--acdb',
      '--output-dir',
    ]);
    const booleanOptions = new Set(['--debug', '--force']);

    for (let index = 0; index < argv.length; index += 1) {
      const argument = argv[index]!;
      if (valuedOptions.has(argument)) {
        const value = argv[index + 1];
        if (!value || value.startsWith('--')) {
          throw new CliUsageError(`Option ${argument} requires a value.`);
        }
        if (values.has(argument)) {
          throw new CliUsageError(
            `Option ${argument} may be supplied only once.`,
          );
        }
        values.set(argument, value);
        index += 1;
        continue;
      }
      if (booleanOptions.has(argument)) {
        const possibleValue = argv[index + 1];
        if (possibleValue && !possibleValue.startsWith('--')) {
          throw new CliUsageError(
            `${argument} is a switch and takes no value.`,
          );
        }
        if (switches.has(argument)) {
          throw new CliUsageError(
            `Option ${argument} may be supplied only once.`,
          );
        }
        switches.add(argument);
        continue;
      }
      throw new CliUsageError(`Unknown option or argument '${argument}'.`);
    }

    const selectors = ['--qwsp', '--awsp', '--json2qact', '--json2arc'].filter(
      option => {
        return traceDebugFunction('callback@104:5', {option: option}, () =>
          values.has(option),
        );
      },
    );
    if (selectors.length !== 1) {
      throw new CliUsageError(
        'Supply exactly one input option: --qwsp, --awsp, --json2qact, or --json2arc.',
      );
    }

    const reverseSelector = values.has('--json2qact')
      ? '--json2qact'
      : values.has('--json2arc')
        ? '--json2arc'
        : undefined;
    const outputDir = values.get('--output-dir');
    if (reverseSelector) {
      if (values.has('--acdb') || switches.has('--debug')) {
        throw new CliUsageError(
          '--acdb and --debug are valid only for forward conversion.',
        );
      }
      return {
        kind: 'convert',
        options: {
          operation: 'json',
          treeDir: values.get(reverseSelector)!,
          workspaceFormat: reverseSelector === '--json2qact' ? 'qwsp' : 'awsp',
          ...(outputDir ? {outputDir} : {}),
          force: switches.has('--force'),
        },
      };
    }

    if (switches.has('--force')) {
      throw new CliUsageError(
        '--force is valid only with --json2qact or --json2arc.',
      );
    }

    const operation = values.has('--qwsp') ? 'qwsp' : 'awsp';
    const workspacePath = values.get(`--${operation}`)!;
    const expectedExtension = `.${operation}`;
    if (!workspacePath.toLowerCase().endsWith(expectedExtension)) {
      throw new CliUsageError(
        `Expected a ${expectedExtension} input for --${operation}.`,
      );
    }

    const acdbPath = values.get('--acdb');
    if (acdbPath && !acdbPath.toLowerCase().endsWith('.acdb')) {
      throw new CliUsageError('--acdb input must have the .acdb extension.');
    }

    return {
      kind: 'convert',
      options: {
        operation,
        workspacePath,
        ...(acdbPath ? {acdbPath} : {}),
        ...(outputDir ? {outputDir} : {}),
        debug: switches.has('--debug'),
      },
    };
  });
}

export function renderHelp(
  topic: HelpTopic | undefined,
  qwspAvailable: boolean,
): string {
  return traceDebugFunction(
    'renderHelp',
    {topic: topic, qwspAvailable: qwspAvailable},
    () => {
      const providerText = qwspAvailable ? 'available' : 'not available';
      if (topic === 'qwsp') {
        return [
          'Usage: acdb-convert --qwsp <file.qwsp> [--acdb <file.acdb>] [--output-dir <dir>] [--debug]',
          '',
          'Convert an encrypted QWSP workspace and its paired ACDB file to a JSON tree.',
          `The optional QWSP provider is ${providerText}. This operation requires it.`,
          'If --acdb is omitted, acdbFilePath in the workspace header is used.',
          '--output-dir names the JSON output directory. --debug emits debug JSON.',
        ].join('\n');
      }
      if (topic === 'awsp') {
        return [
          'Usage: acdb-convert --awsp <file.awsp> [--acdb <file.acdb>] [--output-dir <dir>] [--debug]',
          '',
          'Convert an AWSP workspace and its paired ACDB file to a JSON tree.',
          `QWSP provider status: ${providerText}; it is not needed for AWSP input.`,
          'If --acdb is omitted, acdbFilePath in the workspace header is used.',
          '--output-dir names the JSON output directory. --debug emits debug JSON.',
        ].join('\n');
      }
      if (topic === 'json') {
        return [
          'Usage: acdb-convert --json2qact <tree-dir> [--output-dir <dir>] [--force]',
          '       acdb-convert --json2arc <tree-dir> [--output-dir <dir>] [--force]',
          '',
          'Convert a JSON tree to audio_cal.acdb and a workspace file.',
          `--json2qact always writes QWSP and requires the optional provider (${providerText}).`,
          '--json2arc always writes AWSP and does not require the QWSP provider.',
          '--output-dir selects the parent directory for the <tree-stem> output folder.',
          '--force replaces only existing audio_cal.acdb and workspacefile files.',
        ].join('\n');
      }
      return [
        'Usage:',
        '  acdb-convert --qwsp <file.qwsp> [--acdb <file.acdb>] [--output-dir <dir>] [--debug]',
        '  acdb-convert --awsp <file.awsp> [--acdb <file.acdb>] [--output-dir <dir>] [--debug]',
        '  acdb-convert --json2qact <tree-dir> [--output-dir <dir>] [--force]',
        '  acdb-convert --json2arc <tree-dir> [--output-dir <dir>] [--force]',
        '  acdb-convert --help [qwsp|awsp|json]',
        '',
        `QWSP provider: ${providerText}. --json2qact requires it; --json2arc always writes AWSP.`,
        '--force replaces only reverse-conversion output files.',
      ].join('\n');
    },
  );
}
