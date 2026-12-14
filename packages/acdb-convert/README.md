# acdb-convert

acdb-convert converts AudioReach ACDB files paired with AWSP or QWSP workspace
files to the documented JSON tree, and converts a JSON tree back to an
ACDB/workspace pair.

## Usage

    acdb-convert --qwsp <file.qwsp> [--acdb <file.acdb>] [--output-dir <dir>] [--debug]
    acdb-convert --awsp <file.awsp> [--acdb <file.acdb>] [--output-dir <dir>] [--debug]
    acdb-convert --json2qact <tree-dir> [--output-dir <dir>] [--force]
    acdb-convert --json2arc <tree-dir> [--output-dir <dir>] [--force]
    acdb-convert --help [qwsp|awsp|json]

Forward conversion gets the ACDB path from the workspace header unless
--acdb is supplied. Reverse conversion uses the format named by its selector:
`--json2qact` always writes QWSP and requires the optional `@arc/qwsp-codec`
package; `--json2arc` always writes AWSP and works without the codec. The old
`--json` and `--arc-format` flags are no longer accepted. `--help json`
documents both reverse-conversion selectors.

The CLI uses the same per-user ARC database location as the API. It creates a
new timestamped log for every invocation under that location and writes logs
to the console and file only.

## Build

From the package directory, start the CLI with:

    pnpm start -- --help

The start script builds `acdb-convert` and its workspace dependencies before
launching it. You can pass any CLI options after `--`, for example:

    pnpm start -- --json2arc <tree-dir>

## Platform folders

The portable distribution is a self-contained folder containing the CLI,
production dependencies, and a Node.js 22 runtime. It contains no symbolic
links or junctions, so it can be copied or moved as an ordinary directory.
Build each target on a native CI runner so native dependencies such as SQLite
match the target:

| Target | Runner architecture |
| --- | --- |
| Windows x64 | win32-x64 |
| Windows ARM64 | win32-arm64 |
| macOS x64 | darwin-x64 |
| macOS ARM64 | darwin-arm64 |
| Linux x64 | linux-x64 |
| Linux ARM64 | linux-arm64 |

After building the workspace, set ACDB_CONVERT_NODE_RUNTIME to the target's
Node executable path. When using a Node version manager, resolve the actual
runtime path through `process.execPath` rather than copying the manager shim:

PowerShell:

    $env:ACDB_CONVERT_NODE_RUNTIME = (node -p "process.execPath")

macOS or Linux:

    export ACDB_CONVERT_NODE_RUNTIME="$(node -p 'process.execPath')"

Then run:

    pnpm --filter acdb-convert package:folder -- <output-directory>

The output directory must not already exist. On Windows the folder contains
acdb-convert.cmd; on macOS and Linux it contains an executable acdb-convert
launcher. The QWSP codec is included in this folder when present in the
workspace production dependencies.

Single-file executables are not currently produced. The folder layout avoids
embedding TypeORM and the platform-specific SQLite native module into a single
binary.
