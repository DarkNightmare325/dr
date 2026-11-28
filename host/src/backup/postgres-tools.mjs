import { execFile as defaultExecFile } from 'node:child_process';
import { lstat, realpath } from 'node:fs/promises';
import path from 'node:path';

const TOOL_TIMEOUT_MS = 5_000;
const MAX_TOOL_OUTPUT_BYTES = 8 * 1024;

function postgresMajorFromServerVersion(value) {
  if (!Number.isSafeInteger(value) || value < 100_000 || value > 999_999) {
    throw new TypeError('PostgreSQL server_version_num must identify PostgreSQL 10 or later.');
  }
  return Math.floor(value / 10_000);
}

function parseClientMajor(output, toolName) {
  if (typeof output !== 'string' || Buffer.byteLength(output, 'utf8') > MAX_TOOL_OUTPUT_BYTES) {
    throw new Error(toolName + ' returned invalid version output.');
  }
  const match = output.match(new RegExp('(?:^|\\r?\\n)' + toolName
    + ' \\(PostgreSQL\\) (\\d+)(?:\\.\\d+)?(?:\\s|$)', 'i'));
  if (!match) throw new Error('Could not parse the PostgreSQL client version for ' + toolName + '.');
  const major = Number(match[1]);
  if (!Number.isSafeInteger(major) || major < 10 || major > 99) {
    throw new Error(toolName + ' reports an unsupported PostgreSQL major version.');
  }
  return major;
}

function safeChildEnvironment({ directory, platform, environment }) {
  if (platform === 'win32') {
    const windowsRoot = environment.SystemRoot || environment.WINDIR;
    if (typeof windowsRoot !== 'string' || !path.win32.isAbsolute(windowsRoot)) {
      throw new Error('A valid Windows SystemRoot is required to run PostgreSQL client tools.');
    }
    const result = {
      SystemRoot: windowsRoot,
      WINDIR: windowsRoot,
      PATH: directory + ';' + windowsRoot.replace(/[\\/]+$/, '') + '\\System32',
    };
    if (typeof environment.SystemDrive === 'string') result.SystemDrive = environment.SystemDrive;
    if (typeof environment.ComSpec === 'string' && path.win32.isAbsolute(environment.ComSpec)) {
      result.ComSpec = environment.ComSpec;
    }
    return result;
  }

  return {
    PATH: directory + ':' + (typeof environment.PATH === 'string' ? environment.PATH : '/usr/bin:/bin'),
    LANG: typeof environment.LANG === 'string' ? environment.LANG : 'C',
  };
}

function runVersion(binaryPath, toolName, options, execFileImpl) {
  return new Promise((resolve, reject) => {
    execFileImpl(binaryPath, ['--version'], options, (error, stdout, stderr) => {
      if (error) {
        reject(new Error(toolName + ' could not be executed or did not finish within the allowed time.', { cause: error }));
        return;
      }
      const output = [stdout, stderr].filter((part) => typeof part === 'string' && part.length > 0).join('\n');
      try {
        resolve(parseClientMajor(output, toolName));
      } catch (parseError) {
        reject(parseError);
      }
    });
  });
}

async function resolveTool(directory, fileName, platform) {
  const filePath = path.join(directory, fileName);
  const info = await lstat(filePath);
  if (!info.isFile() || info.isSymbolicLink()) {
    throw new Error('PostgreSQL tool must be a regular file inside the approved tools directory: ' + fileName);
  }
  const canonicalPath = await realpath(filePath);
  const canonicalDirectory = await realpath(directory);
  const parent = path.dirname(canonicalPath);
  const sameDirectory = platform === 'win32'
    ? parent.toLowerCase() === canonicalDirectory.toLowerCase()
    : parent === canonicalDirectory;
  if (!sameDirectory) {
    throw new Error('PostgreSQL tool resolved outside the approved tools directory: ' + fileName);
  }
  return canonicalPath;
}

/**
 * Inspect only trusted, explicitly located PostgreSQL binaries.
 *
 * The caller must pass the PostgreSQL server_version_num read from the intended
 * database. No database credentials are passed to these --version subprocesses.
 */
export async function inspectPostgresToolchain({
  binDirectory,
  serverVersionNum,
  platform = process.platform,
  environment = process.env,
  timeoutMs = TOOL_TIMEOUT_MS,
  execFileImpl = defaultExecFile,
} = {}) {
  const serverMajor = postgresMajorFromServerVersion(serverVersionNum);
  if (platform !== 'win32' && platform !== 'linux' && platform !== 'darwin') {
    throw new TypeError('Unsupported operating system for PostgreSQL client tools.');
  }
  if (typeof binDirectory !== 'string' || !path.isAbsolute(binDirectory)) {
    throw new TypeError('PostgreSQL tools directory must be an absolute path.');
  }
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 250 || timeoutMs > 15_000) {
    throw new RangeError('PostgreSQL tool version timeout must be between 250 and 15000 milliseconds.');
  }
  if (typeof execFileImpl !== 'function') throw new TypeError('A trusted execFile implementation is required.');

  const requestedDirectory = path.resolve(binDirectory);
  const directoryInfo = await lstat(requestedDirectory);
  if (!directoryInfo.isDirectory() || directoryInfo.isSymbolicLink()) {
    throw new Error('PostgreSQL tools directory must be a real directory, not a symbolic link.');
  }
  const directory = await realpath(requestedDirectory);
  const extension = platform === 'win32' ? '.exe' : '';
  const pgDumpPath = await resolveTool(directory, 'pg_dump' + extension, platform);
  const pgRestorePath = await resolveTool(directory, 'pg_restore' + extension, platform);
  const env = safeChildEnvironment({ directory, platform, environment });
  const executeOptions = {
    cwd: directory,
    env,
    encoding: 'utf8',
    timeout: timeoutMs,
    maxBuffer: MAX_TOOL_OUTPUT_BYTES,
    windowsHide: true,
    shell: false,
  };

  const [pgDumpMajor, pgRestoreMajor] = await Promise.all([
    runVersion(pgDumpPath, 'pg_dump', executeOptions, execFileImpl),
    runVersion(pgRestorePath, 'pg_restore', executeOptions, execFileImpl),
  ]);

  if (pgDumpMajor !== serverMajor || pgRestoreMajor !== serverMajor) {
    throw new Error('PostgreSQL client tools must match the database server major version.');
  }

  return Object.freeze({
    directory,
    pgDumpPath,
    pgRestorePath,
    serverMajor,
    pgDumpMajor,
    pgRestoreMajor,
  });
}
