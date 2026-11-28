using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Security.Cryptography;
using System.Security.Principal;
using System.ServiceProcess;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

internal sealed class HostServiceConfiguration
{
    private const string Entropy = "DR.Clinic.HostServiceConfig.v1";
    private static readonly string[] BaseKeys = new string[] {
        "nodeExePath", "hostDirectory", "hostTlsIdentityFile", "logDirectory",
        "pgHost", "pgPort", "pgDatabase", "pgUser", "pgPassword", "hostPort"
    };
    private static readonly string[] LanKeys = new string[] {
        "hostBindAddress", "hostTlsServerName", "hostLanEnabled", "hostAllowedClientSubnet"
    };

    public string NodeExePath;
    public string HostDirectory;
    public string HostTlsIdentityFile;
    public string LogDirectory;
    public string PgHost;
    public string PgPort;
    public string PgDatabase;
    public string PgUser;
    public string PgPassword;
    public string HostPort;
    public string HostBindAddress;
    public string HostTlsServerName;
    public string HostLanEnabled;
    public string HostAllowedClientSubnet;

    private static bool IsPrivateIpv4(string value)
    {
        IPAddress address;
        if (!IPAddress.TryParse(value, out address)
            || address.AddressFamily != AddressFamily.InterNetwork
            || address.ToString() != value)
            return false;
        byte[] bytes = address.GetAddressBytes();
        return bytes[0] == 10
            || (bytes[0] == 172 && bytes[1] >= 16 && bytes[1] <= 31)
            || (bytes[0] == 192 && bytes[1] == 168);
    }

    private static bool IsCanonicalPrivateSubnet(string value)
    {
        if (String.IsNullOrWhiteSpace(value)) return false;
        string[] pieces = value.Split('/');
        if (pieces.Length != 2) return false;
        IPAddress address;
        int prefix;
        if (!IPAddress.TryParse(pieces[0], out address)
            || address.AddressFamily != AddressFamily.InterNetwork
            || address.ToString() != pieces[0]
            || !IsPrivateIpv4(pieces[0])
            || !Int32.TryParse(pieces[1], NumberStyles.None, CultureInfo.InvariantCulture, out prefix)
            || prefix < 16 || prefix > 32
            || prefix.ToString(CultureInfo.InvariantCulture) != pieces[1])
            return false;
        byte[] bytes = address.GetAddressBytes();
        for (int bit = prefix; bit < 32; bit++)
        {
            int byteIndex = bit / 8;
            int mask = 1 << (7 - (bit % 8));
            if ((bytes[byteIndex] & mask) != 0) return false;
        }
        return true;
    }

    private static bool IsValidLanServerName(string value)
    {
        if (String.IsNullOrWhiteSpace(value) || value != value.Trim())
            return false;
        IPAddress address;
        if (IPAddress.TryParse(value, out address))
            return address.AddressFamily == AddressFamily.InterNetwork && IsPrivateIpv4(value);
        return !String.Equals(value, "localhost", StringComparison.OrdinalIgnoreCase)
            && !value.StartsWith("localhost.", StringComparison.OrdinalIgnoreCase)
            && Regex.IsMatch(value,
                @"^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)(?:[.](?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?))*$",
                RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);
    }

    public static HostServiceConfiguration Load(string path)
    {
        FileInfo info = new FileInfo(path);
        if (!info.Exists || info.Length < 1 || info.Length > 65536)
            throw new InvalidDataException("Protected Host service configuration is missing or has an invalid size.");

        byte[] protectedBytes = File.ReadAllBytes(path);
        byte[] plainBytes = ProtectedData.Unprotect(
            protectedBytes,
            Encoding.UTF8.GetBytes(Entropy),
            DataProtectionScope.LocalMachine
        );
        string plain = new UTF8Encoding(false, true).GetString(plainBytes);
        Dictionary<string, string> values = new Dictionary<string, string>(StringComparer.Ordinal);
        string[] lines = plain.Replace("\r\n", "\n").Split(new char[] { '\n' }, StringSplitOptions.RemoveEmptyEntries);
        bool versionTwo = lines.Length > 0 && lines[0] == "version=2";
        string[] allowedKeys = versionTwo ? new string[BaseKeys.Length + LanKeys.Length] : BaseKeys;
        if (versionTwo) Array.Copy(BaseKeys, allowedKeys, BaseKeys.Length);
        if (versionTwo) Array.Copy(LanKeys, 0, allowedKeys, BaseKeys.Length, LanKeys.Length);
        if (lines.Length != allowedKeys.Length + 1 || (lines[0] != "version=1" && !versionTwo))
            throw new InvalidDataException("Host service configuration version or field count is invalid.");

        for (int i = 1; i < lines.Length; i++)
        {
            int separator = lines[i].IndexOf('=');
            if (separator < 1) throw new InvalidDataException("Host service configuration is malformed.");
            string key = lines[i].Substring(0, separator);
            string encoded = lines[i].Substring(separator + 1);
            if (Array.IndexOf(allowedKeys, key) < 0 || values.ContainsKey(key))
                throw new InvalidDataException("Host service configuration contains an unknown or duplicate field.");
            byte[] decoded = Convert.FromBase64String(encoded);
            values.Add(key, new UTF8Encoding(false, true).GetString(decoded));
        }

        foreach (string key in allowedKeys)
            if (!values.ContainsKey(key) || String.IsNullOrWhiteSpace(values[key]))
                throw new InvalidDataException("Host service configuration is missing a required field.");

        HostServiceConfiguration config = new HostServiceConfiguration();
        config.NodeExePath = Path.GetFullPath(values["nodeExePath"]);
        config.HostDirectory = Path.GetFullPath(values["hostDirectory"]);
        config.HostTlsIdentityFile = Path.GetFullPath(values["hostTlsIdentityFile"]);
        config.LogDirectory = Path.GetFullPath(values["logDirectory"]);
        config.PgHost = values["pgHost"];
        config.PgPort = values["pgPort"];
        config.PgDatabase = values["pgDatabase"];
        config.PgUser = values["pgUser"];
        config.PgPassword = values["pgPassword"];
        config.HostPort = values["hostPort"];
        config.HostBindAddress = versionTwo ? values["hostBindAddress"] : "127.0.0.1";
        config.HostTlsServerName = versionTwo ? values["hostTlsServerName"] : "127.0.0.1";
        config.HostLanEnabled = versionTwo ? values["hostLanEnabled"] : "0";
        config.HostAllowedClientSubnet = versionTwo ? values["hostAllowedClientSubnet"] : "none";

        if (config.HostLanEnabled == "1")
        {
            if (config.HostBindAddress != "0.0.0.0" && !IsPrivateIpv4(config.HostBindAddress))
                throw new InvalidDataException("LAN Host bind address must be 0.0.0.0 or a private IPv4 address.");
            if (!IsValidLanServerName(config.HostTlsServerName))
                throw new InvalidDataException("LAN Host TLS server name must be a non-loopback DNS name or private IPv4 address.");
            if (!IsCanonicalPrivateSubnet(config.HostAllowedClientSubnet))
                throw new InvalidDataException("LAN Host configuration must contain one canonical RFC1918 client subnet.");
        }
        else if (config.HostLanEnabled != "0"
            || config.HostBindAddress != "127.0.0.1"
            || config.HostTlsServerName != "127.0.0.1"
            || config.HostAllowedClientSubnet != "none")
        {
            throw new InvalidDataException("Loopback-only Host service configuration contains inconsistent LAN settings.");
        }

        if (config.PgHost != "127.0.0.1" && config.PgHost != "::1" && config.PgHost != "localhost")
            throw new InvalidDataException("The POC PostgreSQL endpoint must remain loopback-only.");
        if (config.PgUser != "dr_host_runtime")
            throw new InvalidDataException("The Host service must use the restricted Runtime PostgreSQL role.");
        if (config.PgDatabase == "dr_host_integration_poc"
            || (!config.PgDatabase.EndsWith("_poc", StringComparison.Ordinal)
                && !config.PgDatabase.EndsWith("_test", StringComparison.Ordinal)))
            throw new InvalidDataException("The Host service can only target a disposable _poc or _test database.");
        if (config.PgPort != "5432" || config.HostPort != "48321")
            throw new InvalidDataException("The POC service ports differ from the approved loopback defaults.");
        if (!File.Exists(config.NodeExePath)
            || !Directory.Exists(config.HostDirectory)
            || !File.Exists(Path.Combine(config.HostDirectory, "src", "main.mjs"))
            || !File.Exists(Path.Combine(config.HostDirectory, "src", "load-env.mjs"))
            || !Directory.Exists(Path.Combine(config.HostDirectory, "node_modules"))
            || !File.Exists(config.HostTlsIdentityFile))
            throw new FileNotFoundException("A required Host service runtime, source, dependency or TLS identity file is missing.");

        return config;
    }
}

internal sealed class DrClinicHostService : ServiceBase
{
    [System.Runtime.InteropServices.DllImport("bcrypt.dll", EntryPoint = "BCryptGenRandom")]
    private static extern int BCryptGenRandom(
        IntPtr algorithm,
        byte[] buffer,
        int bufferLength,
        uint flags
    );

    private void LogCryptoEnvironment()
    {
        SecurityIdentifier sid = WindowsIdentity.GetCurrent().User;
        WriteLog("Service identity: " + WindowsIdentity.GetCurrent().Name
            + "; SID: " + (sid == null ? "unknown" : sid.Value));
        WriteLog("Service profile: " + (Environment.GetEnvironmentVariable("USERPROFILE") ?? "<unset>"));
        WriteLog("OPENSSL_CONF process: " + (Environment.GetEnvironmentVariable("OPENSSL_CONF") ?? "<unset>"));
        WriteLog("OPENSSL_CONF machine: " + (Environment.GetEnvironmentVariable("OPENSSL_CONF", EnvironmentVariableTarget.Machine) ?? "<unset>"));
        WriteLog("OPENSSL_MODULES machine: " + (Environment.GetEnvironmentVariable("OPENSSL_MODULES", EnvironmentVariableTarget.Machine) ?? "<unset>"));
        WriteLog("NODE_OPTIONS machine: " + (Environment.GetEnvironmentVariable("NODE_OPTIONS", EnvironmentVariableTarget.Machine) ?? "<unset>"));

        byte[] probe = new byte[32];
        int status = BCryptGenRandom(IntPtr.Zero, probe, probe.Length, 0x00000002);
        Array.Clear(probe, 0, probe.Length);
        WriteLog("Windows CNG system RNG preflight NTSTATUS: 0x" + status.ToString("X8"));
        if (status != 0)
            throw new InvalidOperationException("Windows CNG system RNG preflight failed with NTSTATUS 0x" + status.ToString("X8") + ".");
    }
    private readonly string _configurationPath;
    private readonly object _logLock = new object();
    private readonly ManualResetEvent _ready = new ManualResetEvent(false);
    private Process _hostProcess;
    private HostServiceConfiguration _configuration;
    private volatile bool _stopping;

    public DrClinicHostService(string configurationPath)
    {
        _configurationPath = configurationPath;
        ServiceName = "DRClinicHostPoc";
        CanStop = true;
        CanShutdown = true;
        AutoLog = false;
    }

    protected override void OnStart(string[] args)
    {
        _configuration = HostServiceConfiguration.Load(_configurationPath);
        Directory.CreateDirectory(_configuration.LogDirectory);
        WriteLog("SCM start requested.");
        LogCryptoEnvironment();

        ProcessStartInfo start = new ProcessStartInfo();
        start.FileName = _configuration.NodeExePath;
        start.WorkingDirectory = _configuration.HostDirectory;
        start.UseShellExecute = false;
        start.CreateNoWindow = true;
        start.RedirectStandardInput = true;
        start.RedirectStandardOutput = true;
        start.RedirectStandardError = true;

        string preload = new Uri(Path.GetFullPath(Path.Combine(_configuration.HostDirectory, "src", "load-env.mjs"))).AbsoluteUri;
        string entry = Path.GetFullPath(Path.Combine(_configuration.HostDirectory, "src", "main.mjs"));
        start.Arguments = "--import " + Quote(preload) + " " + Quote(entry);

        start.EnvironmentVariables.Clear();

        // Build an explicit service environment without losing Windows' mandatory
        // SystemRoot. Machine-scope lookup alone is insufficient: service processes
        // can receive SystemRoot in their process block even when the registry
        // Machine scope lookup does not return it.
        string windowsDirectory = Environment.GetFolderPath(Environment.SpecialFolder.Windows);
        if (String.IsNullOrWhiteSpace(windowsDirectory) || !Directory.Exists(windowsDirectory))
            throw new InvalidOperationException("The Windows directory could not be resolved for the Host child environment.");
        windowsDirectory = Path.GetFullPath(windowsDirectory);
        start.EnvironmentVariables["SystemRoot"] = windowsDirectory;
        start.EnvironmentVariables["WINDIR"] = windowsDirectory;

        CopyHostEnvironment(start, "SystemDrive");
        CopyHostEnvironment(start, "ComSpec");
        CopyHostEnvironment(start, "PATH");

        string temporaryDirectory = Path.Combine(_configuration.LogDirectory, "Temp");
        Directory.CreateDirectory(temporaryDirectory);
        start.EnvironmentVariables["TEMP"] = temporaryDirectory;
        start.EnvironmentVariables["TMP"] = temporaryDirectory;
        start.EnvironmentVariables["DR_HOST_SERVICE_MODE"] = "1";
        start.EnvironmentVariables["PGHOST"] = _configuration.PgHost;
        start.EnvironmentVariables["PGPORT"] = _configuration.PgPort;
        start.EnvironmentVariables["PGDATABASE"] = _configuration.PgDatabase;
        start.EnvironmentVariables["PGUSER"] = _configuration.PgUser;
        start.EnvironmentVariables["PGPASSWORD"] = _configuration.PgPassword;
        start.EnvironmentVariables["PGSSLMODE"] = "disable";
        start.EnvironmentVariables["DR_HOST_BIND_ADDRESS"] = _configuration.HostBindAddress;
        start.EnvironmentVariables["DR_HOST_LAN_ENABLED"] = _configuration.HostLanEnabled;
        start.EnvironmentVariables["DR_HOST_PORT"] = _configuration.HostPort;
        start.EnvironmentVariables["DR_HOST_TLS_SERVER_NAME"] = _configuration.HostTlsServerName;
        start.EnvironmentVariables["DR_HOST_TLS_IDENTITY_FILE"] = _configuration.HostTlsIdentityFile;

        WriteLog("Node child SystemRoot: " + start.EnvironmentVariables["SystemRoot"]);
        WriteLog("Node child PATH present: " + (!String.IsNullOrWhiteSpace(start.EnvironmentVariables["PATH"])).ToString());
        VerifyNodeCsprng(start);

        _stopping = false;
        _ready.Reset();
        _hostProcess = new Process();
        _hostProcess.StartInfo = start;
        _hostProcess.EnableRaisingEvents = true;
        _hostProcess.OutputDataReceived += OnHostOutput;
        _hostProcess.ErrorDataReceived += OnHostError;
        _hostProcess.Exited += OnHostExited;

        if (!_hostProcess.Start())
            throw new InvalidOperationException("The Node.js Host child process could not be started.");

        _hostProcess.BeginOutputReadLine();
        _hostProcess.BeginErrorReadLine();
        if (!_ready.WaitOne(TimeSpan.FromSeconds(20)))
        {
            StopChildProcess();
            throw new InvalidOperationException("The Host did not report HTTPS listening within 20 seconds.");
        }
        if (_hostProcess.HasExited)
            throw new InvalidOperationException("The Host child process exited during service startup.");

        WriteLog("Host HTTPS listener is ready.");
    }

    protected override void OnStop()
    {
        _stopping = true;
        WriteLog("SCM stop requested.");
        StopChildProcess();
        WriteLog("Host service stopped.");
    }

    protected override void OnShutdown()
    {
        OnStop();
    }

    private void OnHostOutput(object sender, DataReceivedEventArgs e)
    {
        if (e.Data == null) return;
        WriteLog("[host] " + e.Data);
        if (e.Data.IndexOf("[host] HTTPS listening on " + _configuration.HostBindAddress + ":", StringComparison.Ordinal) >= 0)
            _ready.Set();
    }

    private void OnHostError(object sender, DataReceivedEventArgs e)
    {
        if (e.Data != null) WriteLog("[host-error] " + e.Data);
    }

    private void OnHostExited(object sender, EventArgs e)
    {
        Process exitedProcess = sender as Process;
        if (exitedProcess == null)
        {
            WriteLog("Host child process exit event did not include a Process instance.");
            return;
        }

        // Exited events can be dispatched after a previous child has been stopped and
        // a replacement child has already been assigned to _hostProcess. Only the
        // currently supervised child may trigger SCM recovery.
        if (!Object.ReferenceEquals(exitedProcess, _hostProcess))
        {
            WriteLog("Ignoring exit event from a superseded Host child process.");
            return;
        }

        int exitCode = -1;
        try { exitCode = exitedProcess.ExitCode; } catch { }
        WriteLog("Host child process exited. Exit code: " + exitCode.ToString());
        _ready.Set();
        if (!_stopping)
        {
            WriteLog("Unexpected Host exit; handing recovery to Windows Service Control Manager.");
            ThreadPool.QueueUserWorkItem(delegate { Environment.Exit(1); });
        }
    }

    private void StopChildProcess()
    {
        Process child = _hostProcess;
        if (child == null) return;
        try
        {
            if (!child.HasExited)
            {
                try
                {
                    child.StandardInput.WriteLine("DR_HOST_STOP");
                    child.StandardInput.Flush();
                }
                catch { }
                if (!child.WaitForExit(20000))
                {
                    WriteLog("Graceful Host shutdown timed out; terminating the child process.");
                    child.Kill();
                    child.WaitForExit(5000);
                }
            }
        }
        catch (Exception error)
        {
            WriteLog("Host shutdown error: " + error.GetType().Name);
        }
        finally
        {
            child.Dispose();
            _hostProcess = null;
        }
    }

    private void WriteLog(string message)
    {
        if (_configuration == null || String.IsNullOrWhiteSpace(_configuration.LogDirectory)) return;
        lock (_logLock)
        {
            try
            {
                Directory.CreateDirectory(_configuration.LogDirectory);
                string logPath = Path.Combine(_configuration.LogDirectory, "host-service.log");
                FileInfo existing = new FileInfo(logPath);
                if (existing.Exists && existing.Length > 5 * 1024 * 1024)
                {
                    string previous = logPath + ".1";
                    if (File.Exists(previous)) File.Delete(previous);
                    File.Move(logPath, previous);
                }
                File.AppendAllText(
                    logPath,
                    DateTime.UtcNow.ToString("o") + " " + message + Environment.NewLine,
                    new UTF8Encoding(false)
                );
            }
            catch { }
        }
    }

    private static void CopyHostEnvironment(ProcessStartInfo start, string name)
    {
        string value = Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.Process);
        if (String.IsNullOrEmpty(value))
            value = Environment.GetEnvironmentVariable(name, EnvironmentVariableTarget.Machine);
        if (!String.IsNullOrEmpty(value))
            start.EnvironmentVariables[name] = value;
    }

    private void VerifyNodeCsprng(ProcessStartInfo hostStart)
    {
        ProcessStartInfo probeStart = new ProcessStartInfo();
        probeStart.FileName = hostStart.FileName;
        probeStart.WorkingDirectory = hostStart.WorkingDirectory;
        probeStart.UseShellExecute = false;
        probeStart.CreateNoWindow = true;
        probeStart.RedirectStandardOutput = true;
        probeStart.RedirectStandardError = true;
        probeStart.Arguments = "-e " + Quote(
            "const c=require('node:crypto');c.randomBytes(32);process.stdout.write('NODE_CSPRNG_OK');"
        );
        foreach (string name in hostStart.EnvironmentVariables.Keys)
            probeStart.EnvironmentVariables[name] = hostStart.EnvironmentVariables[name];

        using (Process probe = new Process())
        {
            probe.StartInfo = probeStart;
            if (!probe.Start())
                throw new InvalidOperationException("The Node CSPRNG preflight process could not start.");

            if (!probe.WaitForExit(15000))
            {
                try { probe.Kill(); } catch { }
                try { probe.WaitForExit(5000); } catch { }
                throw new InvalidOperationException("The Node CSPRNG preflight timed out.");
            }

            string output = probe.StandardOutput.ReadToEnd();
            string errorOutput = probe.StandardError.ReadToEnd();
            if (probe.ExitCode != 0 || output.Trim() != "NODE_CSPRNG_OK")
            {
                string diagnostic = errorOutput ?? String.Empty;
                if (diagnostic.Length > 1200) diagnostic = diagnostic.Substring(0, 1200);
                WriteLog("Node CSPRNG preflight failed; exit=" + probe.ExitCode.ToString()
                    + "; SystemRoot=" + (probeStart.EnvironmentVariables["SystemRoot"] ?? "<missing>")
                    + "; stderr=" + diagnostic.Replace(Environment.NewLine, " "));
                throw new InvalidOperationException(
                    "The Node CSPRNG preflight failed under the exact Host service environment. See host-service.log."
                );
            }
        }

        WriteLog("Node CSPRNG preflight passed under the exact Host service environment.");
    }

    private static string Quote(string value)
    {
        StringBuilder result = new StringBuilder();
        result.Append('"');
        int backslashes = 0;
        for (int i = 0; i < value.Length; i++)
        {
            char character = value[i];
            if (character == '\\')
            {
                backslashes++;
                continue;
            }
            if (character == '"')
            {
                result.Append('\\', backslashes * 2 + 1);
                result.Append('"');
                backslashes = 0;
                continue;
            }
            result.Append('\\', backslashes);
            result.Append(character);
            backslashes = 0;
        }
        result.Append('\\', backslashes * 2);
        result.Append('"');
        return result.ToString();
    }
}

internal static class Program
{
    private static void WriteBootstrapFailure(string configurationPath, Exception error)
    {
        try
        {
            string serviceDirectory = Path.GetDirectoryName(Path.GetFullPath(configurationPath));
            string hostDirectory = Directory.GetParent(serviceDirectory).FullName;
            string logDirectory = Path.Combine(hostDirectory, "Logs");
            Directory.CreateDirectory(logDirectory);
            string logPath = Path.Combine(logDirectory, "service-bootstrap.log");
            string message = DateTime.UtcNow.ToString("o")
                + " Startup failure: " + error.GetType().FullName
                + ": " + error.Message + Environment.NewLine;
            File.AppendAllText(logPath, message, new UTF8Encoding(false));
        }
        catch
        {
            // Bootstrap diagnostics must never mask the original service failure.
        }
    }

    private static int Main(string[] args)
    {
        if (args.Length != 1)
            return 2;
        try
        {
            ServiceBase.Run(new DrClinicHostService(args[0]));
            return 0;
        }
        catch (Exception error)
        {
            WriteBootstrapFailure(args[0], error);
            return 1;
        }
    }
}
