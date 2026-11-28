import { createHash, X509Certificate } from 'node:crypto';
import { createSecureContext } from 'node:tls';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, rmdir, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { isIP } from 'node:net';

const PRODUCT_ENTROPY = 'DR.Clinic.HostTlsIdentity.v1';
const MAX_IDENTITY_FILE_BYTES = 128 * 1024;
const IDENTITY_KEYS = ['certificatePem', 'certificateSha256', 'createdAt', 'protectedPfx', 'spkiPin', 'version'];

function powershellPath() {
  const root = process.env.SystemRoot || process.env.WINDIR || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function encodeScript(script) {
  return Buffer.from(script, 'utf16le').toString('base64');
}

function runPowerShell(script, input, { runner = spawnSync, executable = powershellPath() } = {}) {
  const result = runner(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeScript(script)], {
    input,
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30_000,
    maxBuffer: 256 * 1024,
  });
  if (result.error || result.status !== 0 || typeof result.stdout !== 'string') {
    throw new Error('Windows Host TLS identity operation failed.');
  }
  return result.stdout.trim();
}

function decodeBase64Strict(value, name, maxBytes) {
  if (typeof value !== 'string' || value.length < 4 || value.length > Math.ceil(maxBytes * 4 / 3) + 8
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) {
    throw new Error(`${name} is malformed.`);
  }
  const bytes = Buffer.from(value, 'base64');
  if (bytes.length < 1 || bytes.length > maxBytes || bytes.toString('base64') !== value) {
    throw new Error(`${name} is malformed.`);
  }
  return bytes;
}

function protectOrUnprotectLocalMachine(input, mode, options) {
  if (process.platform !== 'win32') throw new Error('Host TLS private-key protection requires Windows DPAPI LocalMachine.');
  if (!Buffer.isBuffer(input) || input.length < 1 || input.length > 96 * 1024) {
    throw new TypeError('Host TLS DPAPI payload is outside the allowed size.');
  }
  if (!['protect', 'unprotect'].includes(mode)) throw new TypeError('Unsupported Host TLS DPAPI operation.');
  const script = [
    "$ErrorActionPreference = 'Stop'",
    'try {',
    '  Add-Type -AssemblyName System.Security',
    '  $encoded = [Console]::In.ReadToEnd()',
    '  $payload = [Convert]::FromBase64String($encoded)',
    `  $entropy = [Text.Encoding]::UTF8.GetBytes('${PRODUCT_ENTROPY}')`,
    '  $scope = [System.Security.Cryptography.DataProtectionScope]::LocalMachine',
    `  if ('${mode}' -eq 'protect') {`,
    '    $result = [System.Security.Cryptography.ProtectedData]::Protect($payload, $entropy, $scope)',
    '  } else {',
    '    $result = [System.Security.Cryptography.ProtectedData]::Unprotect($payload, $entropy, $scope)',
    '  }',
    '  [Console]::Out.Write([Convert]::ToBase64String($result))',
    '} catch {',
    "  [Console]::Error.Write('DPAPI operation failed')",
    '  exit 1',
    '}',
  ].join('\n');
  const output = runPowerShell(script, input.toString('base64'), options);
  return decodeBase64Strict(output, 'DPAPI result', 96 * 1024);
}

export function defaultHostTlsIdentityFilePath(env = process.env) {
  const root = env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  return path.join(root, 'DR Clinic', 'Host', 'host-tls-identity.json');
}

function validateDnsNames(values) {
  if (!Array.isArray(values) || values.length < 1 || values.length > 16) {
    throw new TypeError('Provide between one and sixteen Host DNS names.');
  }
  const normalized = [...new Set(values.map((value) => {
    if (typeof value !== 'string') throw new TypeError('Host DNS names must be strings.');
    const name = value.trim().toLowerCase();
    if (name.length < 1 || name.length > 253 || name !== value.trim()
      || (isIP(name) === 0 && !/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/.test(name))) {
      throw new TypeError('A Host DNS name is invalid. Use DNS names without scheme, port or path.');
    }
    return name;
  }))];
  for (const required of ['localhost', '127.0.0.1', '::1']) {
    if (!normalized.includes(required)) normalized.push(required);
  }
  if (normalized.length > 16) throw new TypeError('Host DNS name list exceeds the sixteen-name limit after required loopback names are added.');
  return normalized;
}

const PROVISION_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
$payload = [Console]::In.ReadToEnd() | ConvertFrom-Json
$directory = [IO.Path]::GetFullPath([string]$payload.directory)
$currentSid = [Security.Principal.WindowsIdentity]::GetCurrent().User
$directoryAcl = New-Object System.Security.AccessControl.DirectorySecurity
$directoryAcl.SetAccessRuleProtection($true, $false)
$directoryAcl.SetOwner($currentSid)
foreach ($sidText in @($currentSid.Value, 'S-1-5-18', 'S-1-5-32-544')) {
  $sid = [Security.Principal.SecurityIdentifier]::new($sidText)
  $rule = [Security.AccessControl.FileSystemAccessRule]::new($sid, [Security.AccessControl.FileSystemRights]::FullControl, [Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [Security.AccessControl.InheritanceFlags]::ObjectInherit, [Security.AccessControl.PropagationFlags]::None, [Security.AccessControl.AccessControlType]::Allow)
  [void]$directoryAcl.AddAccessRule($rule)
}
Set-Acl -LiteralPath $directory -AclObject $directoryAcl
$certificate = $null
$tempDirectory = Join-Path $env:TEMP ('DR-Host-TLS-' + [guid]::NewGuid().ToString('N'))
$tempPfx = Join-Path $tempDirectory 'host.pfx'
try {
  [void][IO.Directory]::CreateDirectory($tempDirectory, $directoryAcl)
  $sanEntries = foreach ($name in @($payload.dnsNames)) {
    $parsedAddress = $null
    if ([Net.IPAddress]::TryParse([string]$name, [ref]$parsedAddress)) { 'IPAddress=' + $parsedAddress.ToString() }
    else { 'DNS=' + [string]$name }
  }
  $sanExtension = '2.5.29.17={text}' + ($sanEntries -join '&')
  $certificate = New-SelfSignedCertificate -Subject 'CN=DR Clinic Host' -TextExtension @($sanExtension) -CertStoreLocation 'Cert:\CurrentUser\My' -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256 -KeyExportPolicy Exportable -NotAfter (Get-Date).AddMonths(12) -Type SSLServerAuthentication
  $password = [guid]::NewGuid().ToString('N') + [guid]::NewGuid().ToString('N')
  $securePassword = ConvertTo-SecureString -String $password -AsPlainText -Force
  $null = Export-PfxCertificate -Cert $certificate -FilePath $tempPfx -Password $securePassword
  $pfxBytes = [IO.File]::ReadAllBytes($tempPfx)
  $certificateBytes = $certificate.Export([Security.Cryptography.X509Certificates.X509ContentType]::Cert)
  $sha = [Security.Cryptography.SHA256]::Create()
  $certificateHash = ([BitConverter]::ToString($sha.ComputeHash($certificateBytes))).Replace('-', '').ToLowerInvariant()
  $innerPayload = [ordered]@{ pfxBase64 = [Convert]::ToBase64String($pfxBytes); passphrase = $password; certificateSha256 = $certificateHash } | ConvertTo-Json -Compress
  Add-Type -AssemblyName System.Security
  $entropy = [Text.Encoding]::UTF8.GetBytes('DR.Clinic.HostTlsIdentity.v1')
  $protected = [Security.Cryptography.ProtectedData]::Protect([Text.Encoding]::UTF8.GetBytes($innerPayload), $entropy, [Security.Cryptography.DataProtectionScope]::LocalMachine)
  $certificateBase64 = [Convert]::ToBase64String($certificateBytes, [Base64FormattingOptions]::InsertLineBreaks)
  $certificatePem = [string]::Concat('-----BEGIN CERTIFICATE-----', [Environment]::NewLine, $certificateBase64, [Environment]::NewLine, '-----END CERTIFICATE-----', [Environment]::NewLine)
  $record = [ordered]@{ certificatePem = $certificatePem; certificateSha256 = $certificateHash; protectedPfx = [Convert]::ToBase64String($protected) }
  [Console]::Out.Write(($record | ConvertTo-Json -Depth 4 -Compress))
} finally {
  if (Test-Path -LiteralPath $tempPfx) { Remove-Item -LiteralPath $tempPfx -Force }
  if (Test-Path -LiteralPath $tempDirectory) { Remove-Item -LiteralPath $tempDirectory -Recurse -Force }
  if ($null -ne $certificate) { Remove-Item -LiteralPath ('Cert:\CurrentUser\My\' + $certificate.Thumbprint) -Force -ErrorAction SilentlyContinue }
}`;

export async function provisionHostTlsIdentity({
  filePath = defaultHostTlsIdentityFilePath(),
  dnsNames = ['localhost', '127.0.0.1'],
  platform = process.platform,
  runner = spawnSync,
  executable = powershellPath(),
} = {}) {
  if (platform !== 'win32') throw new Error('Host TLS identity provisioning is supported on Windows only.');
  if (typeof filePath !== 'string' || filePath.trim() === '') throw new TypeError('A Host TLS identity path is required.');
  const names = validateDnsNames(dnsNames);
  const absoluteFilePath = path.resolve(filePath);
  const directory = path.dirname(absoluteFilePath);
  try {
    await stat(absoluteFilePath);
    throw new Error('A host TLS identity already exists; refusing to overwrite it.');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  try {
    await stat(directory);
    throw new Error('The Host TLS identity directory already exists; refusing to change its ACL.');
  } catch (error) {
    if (error?.code !== 'ENOENT') throw error;
  }
  await mkdir(path.dirname(directory), { recursive: true });
  await mkdir(directory, { recursive: false, mode: 0o700 });
  try {
    const result = runner(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', encodeScript(PROVISION_SCRIPT)], {
      input: JSON.stringify({ directory, dnsNames: names }),
      encoding: 'utf8',
      windowsHide: true,
      timeout: 60_000,
      maxBuffer: 64 * 1024,
    });
    if (result.error || result.status !== 0 || typeof result.stdout !== 'string') {
      throw new Error('Windows could not provision the Host TLS certificate and protected identity.');
    }
    let publicRecord;
    try { publicRecord = JSON.parse(result.stdout.trim()); }
    catch { throw new Error('Windows returned an invalid Host TLS certificate record.'); }
    const certificate = new X509Certificate(publicRecord.certificatePem);
    const spkiPin = 'sha256/' + createHash('sha256').update(certificate.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
    const record = { version: 1, createdAt: new Date().toISOString(), certificatePem: publicRecord.certificatePem, certificateSha256: publicRecord.certificateSha256, spkiPin, protectedPfx: publicRecord.protectedPfx };
    await readHostTlsIdentityMetadataFromRecord(record);
    await writeFile(absoluteFilePath, JSON.stringify(record) + '\n', { encoding: 'utf8', flag: 'wx', mode: 0o600 });
    return Object.freeze({ filePath: absoluteFilePath, certificateSha256: record.certificateSha256, spkiPin, dnsNames: names });
  } catch (error) {
    try { await rmdir(directory); } catch { /* Keep non-empty directories and any successfully written identity intact. */ }
    throw error;
  }
}

async function readHostTlsIdentityMetadata(filePath) {
  const fileStat = await stat(filePath);
  if (!fileStat.isFile() || fileStat.size < 1 || fileStat.size > MAX_IDENTITY_FILE_BYTES) {
    throw new Error('Host TLS identity file is missing or has an invalid size.');
  }
  let record;
  try { record = JSON.parse(await readFile(filePath, 'utf8')); }
  catch { throw new Error('Host TLS identity file is invalid JSON.'); }
  return readHostTlsIdentityMetadataFromRecord(record);
}

async function readHostTlsIdentityMetadataFromRecord(record) {
  if (!record || typeof record !== 'object' || Array.isArray(record)
    || Object.keys(record).sort().join(',') !== IDENTITY_KEYS.join(',')
    || record.version !== 1
    || typeof record.createdAt !== 'string' || !Number.isFinite(Date.parse(record.createdAt))
    || typeof record.certificateSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(record.certificateSha256)
    || typeof record.protectedPfx !== 'string' || record.protectedPfx.length < 100 || record.protectedPfx.length > 100_000
    || typeof record.spkiPin !== 'string' || !/^sha256\/[A-Za-z0-9+/]{43}=$/.test(record.spkiPin)) {
    throw new Error('Host TLS identity file has an unsupported or malformed structure.');
  }
  let certificate;
  try { certificate = new X509Certificate(record.certificatePem); }
  catch { throw new Error('Host TLS identity certificate is invalid.'); }
  const expectedSpkiPin = `sha256/${createHash('sha256').update(certificate.publicKey.export({ type: 'spki', format: 'der' })).digest('base64')}`;
  if (hashHex(certificate.raw) !== record.certificateSha256 || expectedSpkiPin !== record.spkiPin) {
    throw new Error('Host TLS identity certificate fingerprint or public-key pin does not match its file.');
  }
  return { record, certificate };
}

function hashHex(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}


export function assertHostTlsCertificateName(certificate, serverName) {
  if (!(certificate instanceof X509Certificate)
    || typeof serverName !== 'string'
    || serverName.length < 1
    || serverName.length > 253
    || serverName !== serverName.trim()) {
    throw new TypeError('A parsed Host certificate and a valid server name are required.');
  }
  const normalized = serverName.toLowerCase();
  const validDnsName = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:\.(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$/.test(normalized);
  const isIpAddress = isIP(normalized) !== 0;
  if (!isIpAddress && !validDnsName) {
    throw new TypeError('A parsed Host certificate and a valid server name are required.');
  }
  const matches = isIpAddress
    ? certificate.checkIP(normalized)
    : certificate.checkHost(normalized);
  if (!matches) throw new Error('Host TLS certificate does not cover the configured server name.');
  return true;
}

export async function loadHostTlsIdentity({
  filePath = defaultHostTlsIdentityFilePath(),
  expectedServerName = '127.0.0.1',
  options,
} = {}) {
  const { record, certificate } = await readHostTlsIdentityMetadata(filePath);
  const protectedBytes = decodeBase64Strict(record.protectedPfx, 'Protected Host PFX', 96 * 1024);
  const plaintext = protectOrUnprotectLocalMachine(protectedBytes, 'unprotect', options);
  let payload;
  try { payload = JSON.parse(plaintext.toString('utf8')); }
  catch { throw new Error('Protected Host TLS identity payload is invalid.'); }
  if (!payload || typeof payload !== 'object'
    || typeof payload.passphrase !== 'string' || payload.passphrase.length < 32 || payload.passphrase.length > 256
    || typeof payload.certificateSha256 !== 'string' || payload.certificateSha256 !== record.certificateSha256) {
    throw new Error('Protected Host TLS identity does not match its public certificate.');
  }
  const pfx = decodeBase64Strict(payload.pfxBase64, 'Host TLS PFX', 80 * 1024);
  try {
    createSecureContext({ pfx, passphrase: payload.passphrase, minVersion: 'TLSv1.2', maxVersion: 'TLSv1.3' });
  } catch {
    throw new Error('Protected Host TLS private key could not be loaded.');
  }
  // Validate that the trust material is still a currently-valid certificate before startup.
  const now = Date.now();
  if (now < Date.parse(certificate.validFrom) || now > Date.parse(certificate.validTo)) {
    throw new Error('Host TLS certificate is not currently valid.');
  }
  if (!certificate.checkHost('localhost') || !certificate.checkIP('127.0.0.1') || !certificate.checkIP('::1')) {
    throw new Error('Host TLS certificate must retain localhost, 127.0.0.1 and ::1 SAN entries for local administration and single-PC mode.');
  }
  assertHostTlsCertificateName(certificate, expectedServerName);
  return Object.freeze({ pfx, passphrase: payload.passphrase, certificatePem: record.certificatePem, certificateSha256: record.certificateSha256, spkiPin: record.spkiPin });
}
