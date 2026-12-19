const {
  createProcessOutputDecoder,
  environmentTools,
  execFile,
  normalizeBuiltinEnvironmentToolOverride,
  normalizeCustomEnvironmentTool,
  parseEnvironmentArguments,
  path,
  resolveGitExecutionEnvironment,
  spawn,
} = require("./foundation.js");

const windowsNativeCommandPattern = /\.(?:com|exe)$/i;
const windowsCommandShimPattern = /\.(?:bat|cmd)$/i;
const windowsCommandShimUnsafePattern = /["&|<>^%!()\r\n]/;
const makeTargetPattern = /^[A-Za-z0-9][A-Za-z0-9_.@/+-]*$/;

function shellCommandInvocation(command) {
  if (process.platform === "win32") {
    return {
      executable: process.env.ComSpec || "cmd.exe",
      args: ["/d", "/s", "/c", command],
    };
  }

  const shellPath = process.env.SHELL || (process.platform === "darwin" ? "/bin/zsh" : "/bin/sh");
  const shellName = path.basename(shellPath);
  return {
    executable: shellPath,
    args: [shellName === "sh" ? "-lc" : "-ilc", command],
  };
}

function resolveWindowsDirectCommand(command) {
  if (process.platform !== "win32" || path.extname(command)) return Promise.resolve(command);
  return new Promise((resolve) => {
    execFile("where.exe", [command], { encoding: "buffer", windowsHide: true, timeout: 5000 }, (error, stdout) => {
      if (error) {
        resolve(command);
        return;
      }
      const decode = createProcessOutputDecoder();
      const output = Buffer.isBuffer(stdout) ? decode(stdout) + decode() : String(stdout || "");
      const candidates = output
        .split(/\r?\n/)
        .map((candidate) => candidate.trim())
        .filter(Boolean);
      resolve(
        candidates.find((candidate) => windowsNativeCommandPattern.test(candidate)) ||
          candidates.find((candidate) => windowsCommandShimPattern.test(candidate)) ||
          command,
      );
    });
  });
}

function firstExecutablePath(output) {
  const candidates = String(output || "")
    .split(/\r?\n/)
    .map((candidate) => candidate.trim())
    .filter(Boolean);
  if (process.platform !== "win32") return candidates[0] || "";
  return (
    candidates.find((candidate) => windowsNativeCommandPattern.test(candidate)) ||
    candidates.find((candidate) => windowsCommandShimPattern.test(candidate)) ||
    candidates[0] ||
    ""
  );
}

function runToolCommand(command, args, direct = false) {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let timeout = null;
    let timedOut = false;
    let settled = false;
    const decodeStdout = createProcessOutputDecoder();
    const decodeStderr = createProcessOutputDecoder();

    const finish = (result) => {
      if (settled) {
        return;
      }
      settled = true;
      if (timeout) {
        clearTimeout(timeout);
      }
      resolve(result);
    };

    const flushOutput = () => {
      stdout += decodeStdout();
      stderr += decodeStderr();
    };

    const start = async () => {
      try {
        const resolvedCommand = direct ? await resolveWindowsDirectCommand(command) : command;
        const spawnOptions = { stdio: ["ignore", "pipe", "pipe"], windowsHide: true };
        // GUI hosts do not inherit the login shell's PATH on macOS/Linux, so a direct
        // spawn would miss nvm, pyenv and Homebrew tools. Pass the environment resolved
        // for Git; the command itself still runs as argv and never through a shell.
        if (process.platform !== "win32") spawnOptions.env = resolveGitExecutionEnvironment();
        const usesWindowsShim =
          direct && process.platform === "win32" && windowsCommandShimPattern.test(resolvedCommand);
        if (
          usesWindowsShim &&
          [resolvedCommand, ...args].some((token) => windowsCommandShimUnsafePattern.test(token))
        ) {
          finish({ error: new Error("Windows command shim contains unsupported shell characters."), stdout, stderr });
          return;
        }
        const child = usesWindowsShim
          ? spawn(process.env.ComSpec || "cmd.exe", ["/d", "/c", resolvedCommand, ...args], spawnOptions)
          : spawn(resolvedCommand, args, spawnOptions);
        timeout = setTimeout(() => {
          timedOut = true;
          child.kill();
        }, 5000);

        child.stdout?.on("data", (chunk) => {
          stdout += decodeStdout(chunk);
        });
        child.stderr?.on("data", (chunk) => {
          stderr += decodeStderr(chunk);
        });
        child.on("error", (error) => {
          flushOutput();
          finish({ error, stdout, stderr });
        });
        child.on("close", (status) => {
          flushOutput();
          finish({
            status,
            stdout,
            stderr,
            error: timedOut ? new Error(`Command timed out after 5000ms: ${command}`) : undefined,
          });
        });
      } catch (error) {
        finish({ error, stdout, stderr });
      }
    };
    void start();
  });
}

async function detectEnvironmentTool(request) {
  const custom = request?.kind === "custom" ? normalizeCustomEnvironmentTool({ ...request, enabled: true }) : null;
  const override = request?.kind === "builtin-override" ? normalizeBuiltinEnvironmentToolOverride(request) : null;
  const builtin =
    request?.kind === "builtin" && Object.prototype.hasOwnProperty.call(environmentTools, request.key)
      ? environmentTools[request.key]
      : null;
  const builtinDefinition = builtin || (override ? environmentTools[override.key] : null);
  const key = builtinDefinition ? request.key : custom?.id || String(request?.id || request?.key || "invalid");
  const name = builtinDefinition?.name || custom?.name || String(request?.name || key);
  const checkedAt = new Date().toISOString();
  if (!builtinDefinition && !custom) {
    return {
      key,
      name,
      status: "error",
      version: "",
      executablePath: "",
      checkedAt,
      error: "Invalid environment tool configuration.",
    };
  }
  const command = override?.command || builtin?.command || custom.command;
  const commandArguments = parseEnvironmentArguments(command);
  if (!commandArguments?.length || !commandArguments[0]) {
    return {
      key,
      name,
      status: "error",
      version: "",
      executablePath: "",
      checkedAt,
      error: "Invalid environment tool configuration.",
    };
  }
  const [executable, ...versionArgs] = commandArguments;
  const direct = true;
  const versionResult = await runToolCommand(executable, versionArgs, direct);
  if (versionResult.error || versionResult.status !== 0) {
    return {
      key,
      name,
      status: "missing",
      version: "",
      executablePath: "",
      checkedAt,
      error: versionResult.error?.message || String(versionResult.stderr || "Command not found").trim(),
    };
  }
  const [pathCommand, ...pathArgs] = builtin?.pathArgs || [
    process.platform === "win32" ? "where" : "which",
    executable,
  ];
  const pathResult = await runToolCommand(pathCommand, pathArgs, direct);
  const versionOutput = [versionResult.stdout, versionResult.stderr]
    .map((output) => String(output || "").trim())
    .filter(Boolean)
    .join("\n");
  return {
    key,
    name,
    status: "available",
    version: versionOutput || "OK",
    executablePath: pathResult.status === 0 ? firstExecutablePath(pathResult.stdout) : "",
    checkedAt,
  };
}

Object.assign(module.exports, { detectEnvironmentTool, makeTargetPattern, shellCommandInvocation });
