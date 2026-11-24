const {
  crypto,
  execFile,
  expandPath,
  fs,
  http,
  https,
  path,
  pluginLocalDataDirectory,
  projectLaunchServiceAllowedDownloadHosts,
  projectLaunchServiceDownloadRedirectLimit,
  projectLaunchServiceDownloadTimeoutMs,
  projectLaunchServiceEventPollIntervalMs,
  projectLaunchServiceExecutableLimitBytes,
  projectLaunchServiceMetadataLimitBytes,
  projectLaunchServiceProtocolVersion,
  projectLaunchServiceReleaseApiUrl,
  projectLaunchServiceRequestTimeoutMs,
  projectLaunchServiceStartupTimeoutMs,
  projectLaunchServiceSyncResponseLimitBytes,
  projectLaunchServiceSyncWaitMs,
  projectLaunchServiceUpcomingLimit,
  shell,
  spawn,
  spawnSync,
} = require("./foundation.js");
const { emit } = require("./git.js");
const preferencesModule = require("./preferences.js");
const { appendRuntimeDiagnostic, runtimeRecordsDirectory } = require("./runtime-records.js");

let projectLaunchServiceProcess = null;
let verifiedServiceExecutable = null;
let projectLaunchServiceEventCursor = 0;
let projectLaunchServiceEventPollTimer = null;
let projectLaunchServiceEventPollInFlight = false;
let projectLaunchServiceStatusQueue = Promise.resolve();
let projectLaunchServiceSyncRevision = '';
let projectLaunchServiceSyncInstance = '';
let projectLaunchServiceCancelSync = null;
let projectLaunchServiceRetryDelayMs = 0;
let projectLaunchServicePollUnavailable = false;
let projectLaunchServiceForegroundRevision = 0;
let projectLaunchServiceLastBroadcastSignature = "";

function applyProjectLaunchServiceEnabled(enabled) {
  if (!enabled) {
    projectLaunchServiceLastBroadcastSignature = "";
    projectLaunchServiceCancelSync?.();
    projectLaunchServiceSyncRevision = '';
    projectLaunchServiceRetryDelayMs = 0;
  }
  if (enabled && pluginLocalDataDirectory() && fs.existsSync(projectLaunchServiceDiscoveryPath())) {
    scheduleProjectLaunchServiceEventPoll(0);
  } else if (projectLaunchServiceEventPollTimer) {
    clearTimeout(projectLaunchServiceEventPollTimer);
    projectLaunchServiceEventPollTimer = null;
  }
}

function projectLaunchServiceTarget() {
  const architecture =
    process.arch === 'x64' ? 'amd64' : process.arch === 'arm64' ? 'arm64' : process.arch || 'unknown';
  const platform = process.platform === 'win32' ? 'windows' : process.platform;
  const supported =
    (platform === 'windows' || platform === 'linux' || platform === 'darwin') &&
    (architecture === 'amd64' || architecture === 'arm64');
  const assetName = supported
    ? `project-launch-service-${platform}-${architecture}${platform === 'windows' ? '.exe' : ''}`
    : '';
  return { platform, architecture, supported, assetName };
}

function projectLaunchServiceDirectoryPath() {
  return path.join(pluginLocalDataDirectory(), 'service');
}

function projectLaunchServiceExecutablePath() {
  return path.join(
    projectLaunchServiceDirectoryPath(),
    `project-launch-service${process.platform === 'win32' ? '.exe' : ''}`,
  );
}

function projectLaunchServiceDiscoveryPath() {
  return path.join(projectLaunchServiceDirectoryPath(), 'discovery.json');
}

function projectLaunchServiceInstallMetadataPath() {
  return path.join(projectLaunchServiceDirectoryPath(), 'install.json');
}

function projectLaunchServiceTokenPath() {
  return path.join(projectLaunchServiceDirectoryPath(), 'token');
}

function appendProjectLaunchServiceDiagnostic(event, fields = {}) {
  appendRuntimeDiagnostic(JSON.stringify({ event, source: 'preload', hostPid: process.pid, ...fields }));
}

function projectLaunchServiceReleaseUrl() {
  return 'https://github.com/Wwyxa/utools-project-launch/releases';
}

function projectLaunchServiceBaseStatus() {
  const target = projectLaunchServiceTarget();
  const directoryPath = projectLaunchServiceDirectoryPath();
  return {
    state: target.supported ? 'not-installed' : 'unavailable',
    installed: false,
    running: false,
    platform: target.platform,
    architecture: target.architecture,
    expectedAssetName: target.assetName,
    directoryPath,
    executablePath: projectLaunchServiceExecutablePath(),
    releaseUrl: projectLaunchServiceReleaseUrl(),
    message: target.supported ? '项目启动服务尚未安装。' : '当前系统或 CPU 架构暂不支持项目启动服务。',
  };
}

function isAllowedProjectLaunchServiceUrl(value) {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'https:' && projectLaunchServiceAllowedDownloadHosts.has(parsed.hostname.toLowerCase());
  } catch (error) {
    return false;
  }
}

function fetchProjectLaunchServiceBytes(url, options = {}, redirectCount = 0) {
  const maxBytes = Number.isFinite(options.maxBytes) ? options.maxBytes : projectLaunchServiceMetadataLimitBytes;
  const expectedTotalBytes =
    Number.isFinite(options.totalBytes) && options.totalBytes > 0 ? Math.floor(options.totalBytes) : undefined;
  if (!isAllowedProjectLaunchServiceUrl(url)) {
    const error = new Error('项目启动服务下载地址不受支持。');
    error.code = 'invalid-download-url';
    return Promise.reject(error);
  }
  if (redirectCount > projectLaunchServiceDownloadRedirectLimit) {
    const error = new Error('项目启动服务下载重定向次数过多。');
    error.code = 'too-many-redirects';
    return Promise.reject(error);
  }

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (callback, value) => {
      if (settled) return;
      settled = true;
      callback(value);
    };
    let parsedUrl;
    try {
      parsedUrl = new URL(url);
    } catch (error) {
      finish(reject, error);
      return;
    }

    const request = https.get(
      {
        protocol: parsedUrl.protocol,
        hostname: parsedUrl.hostname,
        port: parsedUrl.port || 443,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        timeout: projectLaunchServiceDownloadTimeoutMs,
        headers: {
          Accept: 'application/octet-stream, application/json',
          'User-Agent': 'utools-project-launch',
        },
      },
      (response) => {
        const statusCode = response.statusCode || 0;
        if (statusCode >= 300 && statusCode < 400 && response.headers.location) {
          const nextUrl = new URL(response.headers.location, url).toString();
          response.resume();
          fetchProjectLaunchServiceBytes(nextUrl, options, redirectCount + 1).then(
            (value) => finish(resolve, value),
            (error) => finish(reject, error),
          );
          return;
        }
        if (statusCode < 200 || statusCode >= 300) {
          response.resume();
          const error = new Error(`项目启动服务下载请求失败（HTTP ${statusCode}）。`);
          error.code = `http-${statusCode}`;
          finish(reject, error);
          return;
        }

        const contentLength = Number(response.headers['content-length']);
        if (Number.isFinite(contentLength) && contentLength > maxBytes) {
          response.resume();
          const error = new Error('项目启动服务响应超过大小限制。');
          error.code = 'response-too-large';
          finish(reject, error);
          return;
        }
        const progressTotalBytes =
          Number.isFinite(contentLength) && contentLength > 0 ? contentLength : expectedTotalBytes;

        const chunks = [];
        let totalBytes = 0;
        response.on('data', (chunk) => {
          totalBytes += Buffer.byteLength(chunk);
          if (totalBytes > maxBytes) {
            response.destroy();
            const error = new Error('项目启动服务响应超过大小限制。');
            error.code = 'response-too-large';
            finish(reject, error);
            return;
          }
          chunks.push(chunk);
          if (
            typeof options.onProgress === 'function' &&
            Number.isFinite(progressTotalBytes) &&
            progressTotalBytes > 0
          ) {
            options.onProgress(totalBytes, progressTotalBytes);
          }
        });
        response.on('end', () => finish(resolve, Buffer.concat(chunks)));
        response.on('error', (error) => finish(reject, error));
      },
    );
    request.on('timeout', () => {
      const error = new Error('项目启动服务下载超时。');
      error.code = 'download-timeout';
      request.destroy(error);
    });
    request.on('error', (error) => finish(reject, error));
  });
}

function projectLaunchServiceReleaseAsset(release, assetName) {
  const assets = Array.isArray(release?.assets) ? release.assets : [];
  const asset = assets.find((candidate) => candidate?.name === assetName);
  if (
    !asset ||
    typeof asset.browser_download_url !== 'string' ||
    !isAllowedProjectLaunchServiceUrl(asset.browser_download_url)
  ) {
    return null;
  }
  if (Number.isFinite(asset.size) && asset.size > projectLaunchServiceExecutableLimitBytes) {
    const error = new Error('项目启动服务文件超过 12 MiB 大小限制。');
    error.code = 'asset-too-large';
    throw error;
  }
  return asset;
}

function projectLaunchServiceChecksum(checksumContents, assetName) {
  const match = String(checksumContents)
    .split(/\r?\n/)
    .map((line) => line.trim())
    .map((line) => line.match(/^([0-9a-f]{64})\s+\*?(.+)$/i))
    .find((candidate) => candidate && candidate[2].replace(/^\.\//, '') === assetName);
  if (!match) {
    const error = new Error(`checksums.txt 中缺少 ${assetName} 的校验值。`);
    error.code = 'checksum-not-found';
    throw error;
  }
  return match[1].toLowerCase();
}

function projectLaunchServiceInstallVerificationError(message) {
  const error = new Error(message);
  error.code = 'unverified-install';
  return error;
}

function projectLaunchServiceInstallMetadata(expectedHash) {
  const target = projectLaunchServiceTarget();
  if (!target.supported || !/^[0-9a-f]{64}$/i.test(expectedHash)) {
    throw projectLaunchServiceInstallVerificationError('项目启动服务安装元数据无效。');
  }
  return {
    schemaVersion: 1,
    assetName: target.assetName,
    sha256: expectedHash.toLowerCase(),
  };
}

function readProjectLaunchServiceInstallMetadata() {
  const directoryPath = projectLaunchServiceDirectoryPath();
  const metadataPath = projectLaunchServiceInstallMetadataPath();
  if (!isPathWithin(directoryPath, metadataPath)) {
    throw projectLaunchServiceInstallVerificationError('项目启动服务安装元数据路径无效。');
  }

  let metadata;
  try {
    metadata = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
  } catch (error) {
    throw projectLaunchServiceInstallVerificationError('项目启动服务缺少可信安装记录。请重新下载，或在设置中确认信任本地安装。');
  }

  const target = projectLaunchServiceTarget();
  if (
    !metadata ||
    metadata.schemaVersion !== 1 ||
    metadata.assetName !== target.assetName ||
    typeof metadata.sha256 !== 'string' ||
    !/^[0-9a-f]{64}$/i.test(metadata.sha256)
  ) {
    throw projectLaunchServiceInstallVerificationError('项目启动服务安装记录无效。请重新下载，或在设置中确认信任本地安装。');
  }
  return metadata;
}

function verifyProjectLaunchServiceInstalledExecutable(onlyIfChanged = false) {
  const metadata = readProjectLaunchServiceInstallMetadata();
  const executablePath = projectLaunchServiceExecutablePath();
  const expectedHash = metadata.sha256.toLowerCase();
  let fingerprint;
  let actualHash;
  try {
    const stats = fs.lstatSync(executablePath);
    if (!stats.isFile() || stats.size > projectLaunchServiceExecutableLimitBytes) {
      throw new Error('Invalid service executable.');
    }
    fingerprint = JSON.stringify([executablePath, expectedHash, stats.dev, stats.ino, stats.size, stats.mtimeMs, stats.ctimeMs]);
    if (onlyIfChanged && verifiedServiceExecutable === fingerprint) return;
    verifiedServiceExecutable = null;
    actualHash = crypto.createHash('sha256').update(fs.readFileSync(executablePath)).digest('hex');
  } catch (error) {
    throw projectLaunchServiceInstallVerificationError('服务文件不可读或无效，请重新安装。');
  }
  if (actualHash !== expectedHash) {
    throw projectLaunchServiceInstallVerificationError('服务文件已变更，请重新下载或信任本地安装。');
  }
  verifiedServiceExecutable = fingerprint;
}

function recordManualProjectLaunchServiceTrust() {
  const directoryPath = projectLaunchServiceDirectoryPath();
  const metadataPath = projectLaunchServiceInstallMetadataPath();
  const metadataPartialPath = `${metadataPath}.partial`;
  const executablePath = projectLaunchServiceExecutablePath();
  const target = projectLaunchServiceTarget();
  const releaseAssetPath = target.assetName ? path.join(directoryPath, target.assetName) : '';
  if (
    !isPathWithin(directoryPath, metadataPath) ||
    !isPathWithin(directoryPath, metadataPartialPath) ||
    !isPathWithin(directoryPath, executablePath) ||
    (releaseAssetPath && !isPathWithin(directoryPath, releaseAssetPath))
  ) {
    throw new Error('项目启动服务安装路径无效。');
  }

  let sourcePath = '';
  for (const candidatePath of [executablePath, releaseAssetPath]) {
    if (!candidatePath || sourcePath) continue;
    try {
      const stats = fs.lstatSync(candidatePath);
      if (stats.isFile() && !stats.isSymbolicLink()) sourcePath = candidatePath;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
  }
  if (!sourcePath) {
    throw projectLaunchServiceInstallVerificationError('无法读取项目启动服务文件。请先放置可执行文件后重试。');
  }

  let contents;
  try {
    contents = fs.readFileSync(sourcePath);
  } catch (error) {
    throw projectLaunchServiceInstallVerificationError('无法读取项目启动服务文件。请先放置可执行文件后重试。');
  }
  if (contents.length > projectLaunchServiceExecutableLimitBytes) {
    const error = new Error('项目启动服务文件超过 12 MiB 大小限制。');
    error.code = 'asset-too-large';
    throw error;
  }

  const installMetadata = projectLaunchServiceInstallMetadata(
    crypto.createHash('sha256').update(contents).digest('hex'),
  );
  let movedReleaseAsset = false;
  try {
    fs.mkdirSync(directoryPath, { recursive: true });
    if (sourcePath !== executablePath) {
      fs.renameSync(sourcePath, executablePath);
      movedReleaseAsset = true;
    }
    if (process.platform !== 'win32') fs.chmodSync(executablePath, 0o755);
    fs.writeFileSync(metadataPartialPath, `${JSON.stringify(installMetadata)}\n`, { mode: 0o600 });
    fs.renameSync(metadataPartialPath, metadataPath);
  } catch (error) {
    try {
      fs.unlinkSync(metadataPartialPath);
    } catch (cleanupError) {
      if (cleanupError?.code !== 'ENOENT')
        console.warn('[utools-project-launch] failed to clean service metadata partial file');
    }
    if (movedReleaseAsset) {
      try {
        fs.renameSync(executablePath, sourcePath);
      } catch (restoreError) {
        console.warn('[utools-project-launch] failed to restore manually placed service asset');
      }
    }
    throw error;
  }
}

async function fetchProjectLaunchServiceRelease() {
  const releaseContents = await fetchProjectLaunchServiceBytes(projectLaunchServiceReleaseApiUrl, {
    maxBytes: projectLaunchServiceMetadataLimitBytes,
  });
  let releases;
  try {
    releases = JSON.parse(releaseContents.toString('utf8'));
  } catch (error) {
    const parseError = new Error('GitHub Release 响应不是有效 JSON。');
    parseError.code = 'invalid-release-metadata';
    throw parseError;
  }
  if (!Array.isArray(releases)) {
    releases = releases && typeof releases === 'object' ? [releases] : null;
  }
  if (!Array.isArray(releases)) {
    const metadataError = new Error('GitHub Release 响应格式无效。');
    metadataError.code = 'invalid-release-metadata';
    throw metadataError;
  }

  const candidates = releases.filter((release) => !release?.draft && !release?.prerelease);
  candidates.sort((left, right) => {
    const leftDate = Date.parse(left?.published_at || left?.created_at || '');
    const rightDate = Date.parse(right?.published_at || right?.created_at || '');
    return (Number.isFinite(rightDate) ? rightDate : 0) - (Number.isFinite(leftDate) ? leftDate : 0);
  });

  const assetName = projectLaunchServiceTarget().assetName;
  for (const release of candidates) {
    const binaryAsset = projectLaunchServiceReleaseAsset(release, assetName);
    const checksumAsset = projectLaunchServiceReleaseAsset(release, 'checksums.txt');
    if (!binaryAsset || !checksumAsset) continue;
    const checksumContents = await fetchProjectLaunchServiceBytes(checksumAsset.browser_download_url, {
      maxBytes: projectLaunchServiceMetadataLimitBytes,
    });
    return {
      release,
      binaryAsset,
      expectedHash: projectLaunchServiceChecksum(checksumContents.toString('utf8'), binaryAsset.name),
    };
  }

  const assetError = new Error(`当前发布未提供兼容的项目启动服务文件：${assetName}`);
  assetError.code = 'asset-not-found';
  throw assetError;
}

function projectLaunchServiceReleaseVersion(release) {
  const tagName = typeof release?.tag_name === 'string' ? release.tag_name.trim() : '';
  return tagName || undefined;
}

async function checkProjectLaunchServiceUpdate() {
  const status = await readProjectLaunchServiceStatus({ includeState: true });
  if (!status.installed) {
    return { ...status, updateCheckError: false, message: '项目启动服务尚未安装，无法检查更新。' };
  }

  try {
    const { release, expectedHash } = await fetchProjectLaunchServiceRelease();
    const currentHash = crypto
      .createHash('sha256')
      .update(fs.readFileSync(projectLaunchServiceExecutablePath()))
      .digest('hex');
    const updateAvailable = currentHash !== expectedHash;
    const latestServiceVersion = projectLaunchServiceReleaseVersion(release);
    return {
      ...status,
      updateAvailable,
      updateCheckError: false,
      ...(latestServiceVersion ? { latestServiceVersion } : {}),
      message: updateAvailable
        ? status.running
          ? '发现项目启动服务更新。请先停止正在运行的项目，再下载并安装。'
          : '发现项目启动服务更新，可以下载并安装。'
        : status.running
          ? ''
          : '项目启动服务已是最新版本。',
    };
  } catch (error) {
    return {
      ...status,
      updateCheckError: true,
      message: error instanceof Error ? error.message : '项目启动服务更新检查失败。',
    };
  }
}

function installProjectLaunchServiceExecutable(contents, expectedHash) {
  const directoryPath = projectLaunchServiceDirectoryPath();
  const downloadsPath = path.join(directoryPath, 'downloads');
  const executablePath = projectLaunchServiceExecutablePath();
  const installMetadataPath = projectLaunchServiceInstallMetadataPath();
  const backupPath = path.join(directoryPath, 'update.backup');
  const partialPath = path.join(downloadsPath, `${path.basename(executablePath)}.partial`);
  const metadataPartialPath = `${installMetadataPath}.partial`;
  if (
    !isPathWithin(directoryPath, downloadsPath) ||
    !isPathWithin(directoryPath, executablePath) ||
    !isPathWithin(directoryPath, installMetadataPath) ||
    !isPathWithin(directoryPath, metadataPartialPath)
  ) {
    throw new Error('项目启动服务安装路径无效。');
  }

  let backupCreated = false;
  let executableInstalled = false;
  try {
    fs.mkdirSync(downloadsPath, { recursive: true });
    fs.writeFileSync(partialPath, contents, { mode: process.platform === 'win32' ? 0o700 : 0o755 });
    const actualHash = crypto.createHash('sha256').update(contents).digest('hex');
    if (actualHash !== expectedHash) {
      const error = new Error('项目启动服务校验失败，文件未安装。');
      error.code = 'checksum-mismatch';
      throw error;
    }
    if (contents.length > projectLaunchServiceExecutableLimitBytes) {
      const error = new Error('项目启动服务文件超过 12 MiB 大小限制。');
      error.code = 'asset-too-large';
      throw error;
    }
    const installMetadata = projectLaunchServiceInstallMetadata(expectedHash);

    try {
      fs.unlinkSync(backupPath);
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    try {
      fs.renameSync(executablePath, backupPath);
      backupCreated = true;
    } catch (error) {
      if (error?.code !== 'ENOENT') throw error;
    }
    fs.renameSync(partialPath, executablePath);
    executableInstalled = true;
    const installedHash = crypto.createHash('sha256').update(fs.readFileSync(executablePath)).digest('hex');
    if (installedHash !== installMetadata.sha256) {
      const error = new Error('项目启动服务校验失败，文件未安装。');
      error.code = 'checksum-mismatch';
      throw error;
    }
    if (process.platform !== 'win32') {
      fs.chmodSync(executablePath, 0o755);
    }
    fs.writeFileSync(metadataPartialPath, `${JSON.stringify(installMetadata)}\n`, { mode: 0o600 });
    fs.renameSync(metadataPartialPath, installMetadataPath);
    if (backupCreated) {
      fs.unlinkSync(backupPath);
    }
  } catch (error) {
    [partialPath, metadataPartialPath].forEach((candidatePath) => {
      try {
        fs.unlinkSync(candidatePath);
      } catch (cleanupError) {
        if (cleanupError?.code !== 'ENOENT')
          console.warn('[utools-project-launch] failed to clean service partial file');
      }
    });
    if (backupCreated) {
      try {
        if (executableInstalled) fs.unlinkSync(executablePath);
        fs.renameSync(backupPath, executablePath);
      } catch (restoreError) {
        console.warn('[utools-project-launch] failed to restore service executable backup');
      }
    } else if (executableInstalled) {
      try {
        fs.unlinkSync(executablePath);
      } catch (cleanupError) {
        if (cleanupError?.code !== 'ENOENT')
          console.warn('[utools-project-launch] failed to remove unverified service executable');
      }
    }
    throw error;
  }
}

async function downloadProjectLaunchService() {
  const target = projectLaunchServiceTarget();
  if (!target.supported) {
    const error = new Error('当前系统或 CPU 架构暂不支持项目启动服务。');
    error.code = 'unsupported-platform';
    throw error;
  }
  const current = await readProjectLaunchServiceStatus();
  if (current.running) {
    const error = new Error('请先停止项目启动服务，再更新服务文件。');
    error.code = 'service-running';
    throw error;
  }

  const { binaryAsset, expectedHash } = await fetchProjectLaunchServiceRelease();
  let lastProgress = -1;
  const reportProgress = (receivedBytes, totalBytes) => {
    if (!Number.isFinite(totalBytes) || totalBytes <= 0) return;
    const percent = Math.max(0, Math.min(100, Math.floor((receivedBytes / totalBytes) * 100)));
    if (percent === lastProgress) return;
    lastProgress = percent;
    emit({
      type: 'service-download-progress',
      receivedBytes: Math.max(0, Math.floor(receivedBytes)),
      totalBytes: Math.floor(totalBytes),
      percent,
      timestamp: new Date().toISOString(),
    });
  };
  reportProgress(0, binaryAsset.size);
  const binaryContents = await fetchProjectLaunchServiceBytes(binaryAsset.browser_download_url, {
    maxBytes: projectLaunchServiceExecutableLimitBytes,
    totalBytes: binaryAsset.size,
    onProgress: reportProgress,
  });
  installProjectLaunchServiceExecutable(binaryContents, expectedHash);
  return readProjectLaunchServiceStatus();
}

async function verifyProjectLaunchServiceInstall() {
  const status = await readProjectLaunchServiceStatus({ includeState: true });
  if (!status.expectedAssetName) return status;
  try {
    verifyProjectLaunchServiceInstalledExecutable();
    return status;
  } catch (error) {
    return serviceStatusWithError(status, error);
  }
}

async function trustProjectLaunchServiceInstall(options) {
  const status = await readProjectLaunchServiceStatus();
  if (options?.confirmed !== true) {
    return serviceStatusWithError(status, new Error('请确认信任本地项目启动服务文件。'));
  }
  if (status.running || projectLaunchServiceProcess) {
    return serviceStatusWithError(status, new Error('请先停止项目启动服务，再信任本地安装。'));
  }
  try {
    recordManualProjectLaunchServiceTrust();
    return verifyProjectLaunchServiceInstall();
  } catch (error) {
    return serviceStatusWithError(status, error);
  }
}

function isPathWithin(parentPath, childPath) {
  const parent = path.resolve(parentPath) + path.sep;
  const child = path.resolve(childPath);
  return child === path.resolve(parentPath) || child.startsWith(parent);
}

function readProjectLaunchServiceDiscovery(directoryPath = projectLaunchServiceDirectoryPath(), allowOtherProtocol = false) {
  const discoveryPath = path.join(directoryPath, 'discovery.json');
  if (!isPathWithin(directoryPath, discoveryPath)) {
    throw new Error('服务发现路径无效。');
  }
  const discovery = JSON.parse(fs.readFileSync(discoveryPath, 'utf8'));
  if (
    !discovery ||
    !Number.isInteger(discovery.protocolVersion) || discovery.protocolVersion <= 0 ||
    typeof discovery.serviceVersion !== 'string' ||
    !discovery.serviceVersion.trim() ||
    typeof discovery.instanceId !== 'string' ||
    !discovery.instanceId.trim() ||
    typeof discovery.processIdentity !== 'string' ||
    !discovery.processIdentity.trim() ||
    !Number.isInteger(discovery.pid) ||
    discovery.pid <= 0 ||
    typeof discovery.startedAt !== 'string' ||
    !Number.isFinite(Date.parse(discovery.startedAt)) ||
    discovery.host !== '127.0.0.1' ||
    !Number.isInteger(discovery.port) ||
    discovery.port < 1 ||
    discovery.port > 65535 ||
    typeof discovery.tokenPath !== 'string' ||
    path.resolve(discovery.tokenPath) !== path.resolve(path.join(directoryPath, 'token'))
  ) {
    const error = new Error('服务发现信息无效或协议不兼容。');
    error.code =
      discovery?.protocolVersion && discovery.protocolVersion !== projectLaunchServiceProtocolVersion
        ? 'protocol-mismatch'
        : 'invalid-discovery';
    throw error;
  }
  if (!allowOtherProtocol && discovery.protocolVersion !== projectLaunchServiceProtocolVersion) {
    const error = new Error('服务发现信息无效或协议不兼容。');
    error.code = 'protocol-mismatch';
    throw error;
  }
  return discovery;
}

function readProjectLaunchServiceToken(directoryPath = projectLaunchServiceDirectoryPath()) {
  const tokenPath = path.join(directoryPath, 'token');
  if (!isPathWithin(directoryPath, tokenPath)) {
    throw new Error('服务令牌路径无效。');
  }
  const token = fs.readFileSync(tokenPath, 'utf8').trim();
  if (!/^[0-9a-f]{64}$/i.test(token)) {
    throw new Error('服务令牌无效。');
  }
  return token;
}

function projectLaunchServiceProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0 || typeof process.kill !== 'function') {
    return null;
  }
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === 'ESRCH' ? false : null;
  }
}

function projectLaunchServiceProcessIdentity(pid) {
  if (!Number.isInteger(pid) || pid <= 0) {
    return null;
  }
  try {
    if (process.platform === 'win32') {
      const result = spawnSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          '$process = Get-Process -Id $env:UTOOLS_PROJECT_LAUNCH_SERVICE_PROCESS_ID -ErrorAction Stop; [Console]::Out.Write($process.StartTime.ToUniversalTime().ToFileTimeUtc())',
        ],
        {
          encoding: 'utf8',
          env: { ...process.env, UTOOLS_PROJECT_LAUNCH_SERVICE_PROCESS_ID: String(pid) },
          timeout: projectLaunchServiceRequestTimeoutMs,
          windowsHide: true,
        },
      );
      const startTicks = String(result.stdout || '').trim();
      return /^\d+$/.test(startTicks) ? `windows:${startTicks}` : null;
    }
    if (process.platform === 'linux') {
      const bootId = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
      const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
      const closingName = stat.lastIndexOf(')');
      if (!bootId || closingName < 0) return null;
      const startTicks = stat
        .slice(closingName + 1)
        .trim()
        .split(/\s+/)[19];
      return /^\d+$/.test(startTicks || '') ? `linux:${bootId}:${startTicks}` : null;
    }
    if (process.platform === 'darwin') {
      const result = spawnSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
        encoding: 'utf8',
        timeout: projectLaunchServiceRequestTimeoutMs,
        windowsHide: true,
      });
      const startedAt = String(result.stdout || '').trim();
      return result.status === 0 && startedAt ? `darwin:${startedAt}` : null;
    }
  } catch (error) {
    return null;
  }
  return null;
}

function projectLaunchServiceProcessMatches(discovery) {
  const alive = projectLaunchServiceProcessAlive(discovery.pid);
  if (alive !== true) {
    return alive;
  }
  const identity = projectLaunchServiceProcessIdentity(discovery.pid);
  if (!identity) {
    return null;
  }
  return identity === discovery.processIdentity;
}

async function projectLaunchServiceProcessMatchesAsync(discovery) {
  const alive = projectLaunchServiceProcessAlive(discovery.pid);
  if (alive !== true) return alive;
  let identity = null;
  try {
    if (process.platform === 'linux') {
      const [bootIdText, stat] = await Promise.all([
        fs.promises.readFile('/proc/sys/kernel/random/boot_id', 'utf8'),
        fs.promises.readFile(`/proc/${discovery.pid}/stat`, 'utf8'),
      ]);
      const bootId = bootIdText.trim();
      const closingName = stat.lastIndexOf(')');
      const startTicks = closingName >= 0 ? stat.slice(closingName + 1).trim().split(/\s+/)[19] : '';
      if (bootId && /^\d+$/.test(startTicks || '')) identity = `linux:${bootId}:${startTicks}`;
    } else if (process.platform === 'win32' || process.platform === 'darwin') {
      const windows = process.platform === 'win32';
      const output = await new Promise((resolve) => {
        execFile(
          windows ? 'powershell.exe' : 'ps',
          windows ? [
            '-NoProfile', '-NonInteractive', '-Command',
            '$process = Get-Process -Id $env:UTOOLS_PROJECT_LAUNCH_SERVICE_PROCESS_ID -ErrorAction Stop; [Console]::Out.Write($process.StartTime.ToUniversalTime().ToFileTimeUtc())',
          ] : ['-o', 'lstart=', '-p', String(discovery.pid)],
          {
            encoding: 'utf8',
            timeout: projectLaunchServiceRequestTimeoutMs,
            windowsHide: true,
            env: { ...process.env, UTOOLS_PROJECT_LAUNCH_SERVICE_PROCESS_ID: String(discovery.pid) },
          },
          (error, stdout) => resolve(error ? '' : String(stdout || '').trim()),
        );
      });
      if (windows ? /^\d+$/.test(output) : Boolean(output)) {
        identity = `${windows ? 'windows' : 'darwin'}:${output}`;
      }
    }
  } catch (error) {
    identity = null;
  }
  const remaining = projectLaunchServiceProcessAlive(discovery.pid);
  if (remaining !== true) return remaining;
  return identity ? identity === discovery.processIdentity : null;
}

function removeStaleProjectLaunchServiceDiscovery(discovery) {
  if (projectLaunchServiceProcessMatches(discovery) !== false) {
    return;
  }
  try {
    const current = readProjectLaunchServiceDiscovery(projectLaunchServiceDirectoryPath(), true);
    if (
      current.instanceId === discovery.instanceId &&
      current.pid === discovery.pid &&
      current.processIdentity === discovery.processIdentity
    ) {
      fs.unlinkSync(projectLaunchServiceDiscoveryPath());
    }
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      return;
    }
  }
}

function requestProjectLaunchService(discovery, token, method, requestPath, body, options = {}) {
  return new Promise((resolve, reject) => {
    const requestBody = body === undefined ? '' : JSON.stringify(body);
    const maxResponseBytes = Number.isFinite(options.maxResponseBytes)
      ? Math.max(1, Math.floor(options.maxResponseBytes))
      : 256 * 1024;
    const request = http.request(
      {
        host: '127.0.0.1',
        port: discovery.port,
        method,
        path: requestPath,
        timeout: options.timeoutMs || projectLaunchServiceRequestTimeoutMs,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          'X-Protocol-Version': String(options.protocolVersion ?? projectLaunchServiceProtocolVersion),
          ...(options.idempotencyKey ? { 'Idempotency-Key': options.idempotencyKey } : {}),
          ...(body === undefined
            ? {}
            : {
                'Content-Type': 'application/json',
                'Content-Length': Buffer.byteLength(requestBody),
              }),
        },
      },
      (response) => {
        const chunks = [];
        let responseBytes = 0;
        response.on('error', reject);
        response.on('aborted', () => reject(new Error('服务响应中断。')));
        response.on('data', (chunk) => {
          responseBytes += Buffer.byteLength(chunk);
          if (responseBytes <= maxResponseBytes) {
            chunks.push(chunk);
          }
        });
        response.on('end', () => {
          if (responseBytes > maxResponseBytes) {
            const error = new Error('服务响应超过大小限制。');
            error.code = 'response-too-large';
            reject(error);
            return;
          }
          const text = Buffer.concat(chunks).toString('utf8');
          let payload = null;
          try {
            payload = text ? JSON.parse(text) : null;
          } catch (error) {
            const parseError = new Error('服务响应不是有效 JSON。');
            parseError.code = 'invalid-response';
            reject(parseError);
            return;
          }
          resolve({ statusCode: response.statusCode || 0, payload });
        });
      },
    );
    request.on('timeout', () => request.destroy(new Error('服务请求超时。')));
    request.on('error', (error) => reject(error));
    options.onRequest?.(request);
    if (body !== undefined) {
      request.write(requestBody);
    }
    request.end();
  });
}

function projectLaunchServiceIdempotencyKey(prefix = 'request') {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}-${process.pid}`;
}

function createPreloadRunId() {
  return crypto.randomBytes(16).toString('hex');
}

function projectLaunchServiceResponseError(response, fallbackMessage) {
  const error = new Error(response?.payload?.message || fallbackMessage);
  error.code = response?.payload?.code || `http-${response?.statusCode || 0}`;
  return error;
}

async function projectLaunchServiceConnection() {
  let discovery;
  try {
    discovery = readProjectLaunchServiceDiscovery();
  } catch (error) {
    if (error?.code !== 'protocol-mismatch') throw error;
    const previous = readProjectLaunchServiceDiscovery(projectLaunchServiceDirectoryPath(), true);
    if (await projectLaunchServiceProcessMatchesAsync(previous) !== false) throw error;
    removeStaleProjectLaunchServiceDiscovery(previous);
    discovery = readProjectLaunchServiceDiscovery();
  }
  const token = readProjectLaunchServiceToken();
  return { discovery, token };
}

function validateProjectLaunchServiceHealth(health, connection, protocolVersion = projectLaunchServiceProtocolVersion) {
  if (
    !health ||
    health.protocolVersion !== protocolVersion ||
    health.instanceId !== connection.discovery.instanceId ||
    health.pid !== connection.discovery.pid ||
    health.processIdentity !== connection.discovery.processIdentity
  ) {
    const error = new Error('项目启动服务身份或协议校验失败。');
    error.code =
      health?.protocolVersion !== protocolVersion ? 'protocol-mismatch' : 'identity-mismatch';
    throw error;
  }
  return health;
}

function projectLaunchServiceStateSnapshot(payload) {
  return payload || { runs: [], latestCursor: 0, earliestCursor: 0 };
}

function projectLaunchServiceEventBatch(payload, after) {
  return (
    payload || {
      events: [],
      latestCursor: after,
      earliestCursor: 0,
      truncated: false,
      nextCursor: after,
      hasMore: false,
    }
  );
}

async function requestProjectLaunchServiceHealth(connection, options = {}) {
  const response = await requestProjectLaunchService(connection.discovery, connection.token, 'GET', '/v1/health', undefined, options);
  if (response.statusCode !== 200) {
    throw projectLaunchServiceResponseError(response, '项目启动服务健康检查失败。');
  }
  return validateProjectLaunchServiceHealth(response.payload, connection, options.protocolVersion);
}

async function requestProjectLaunchServiceState(connection) {
  const response = await requestProjectLaunchService(connection.discovery, connection.token, 'GET', '/v1/state');
  if (response.statusCode !== 200) {
    throw projectLaunchServiceResponseError(response, '项目启动服务状态读取失败。');
  }
  return projectLaunchServiceStateSnapshot(response.payload);
}

async function requestProjectLaunchServiceEvents(connection, after) {
  const response = await requestProjectLaunchService(
    connection.discovery,
    connection.token,
    'GET',
    `/v1/events?after=${encodeURIComponent(String(after))}`,
  );
  if (response.statusCode !== 200) {
    throw projectLaunchServiceResponseError(response, '项目启动服务事件读取失败。');
  }
  return projectLaunchServiceEventBatch(response.payload, after);
}

async function requestProjectLaunchServiceSync(connection, after, options = {}) {
  const wait = options.waitForChanges === true && projectLaunchServiceSyncRevision;
  const query = wait
    ? `&since=${encodeURIComponent(projectLaunchServiceSyncRevision)}&waitMs=${projectLaunchServiceSyncWaitMs}`
    : '';
  let cancelSync;
  const response = await requestProjectLaunchService(
    connection.discovery,
    connection.token,
    'GET',
    `/v1/sync?after=${encodeURIComponent(String(after))}${query}`,
    undefined,
    {
      maxResponseBytes: projectLaunchServiceSyncResponseLimitBytes,
      timeoutMs: wait ? projectLaunchServiceSyncWaitMs + projectLaunchServiceRequestTimeoutMs : projectLaunchServiceRequestTimeoutMs,
      onRequest: wait ? (request) => {
        cancelSync = () => {
          const error = new Error('Service synchronization cancelled.');
          error.code = 'sync-cancelled';
          request.destroy(error);
        };
        projectLaunchServiceCancelSync = cancelSync;
      } : undefined,
    },
  ).finally(() => {
    if (projectLaunchServiceCancelSync === cancelSync) projectLaunchServiceCancelSync = null;
  });
  if (response.statusCode === 204 && wait) return { unchanged: true };
  if (response.statusCode !== 200) {
    throw projectLaunchServiceResponseError(response, '项目启动服务同步失败。');
  }
  const payload = response.payload;
  if (
    !payload ||
    typeof payload !== 'object' ||
    Array.isArray(payload) ||
    !payload.state ||
    typeof payload.state !== 'object' ||
    Array.isArray(payload.state) ||
    !payload.events ||
    typeof payload.events !== 'object' ||
    Array.isArray(payload.events)
  ) {
    const error = new Error('项目启动服务返回了无效的同步响应。');
    error.code = 'invalid-sync-response';
    throw error;
  }
  return {
    revision: typeof payload.revision === 'string' ? payload.revision : '',
    health: validateProjectLaunchServiceHealth(payload.health, connection),
    state: projectLaunchServiceStateSnapshot(payload.state),
    events: projectLaunchServiceEventBatch(payload.events, after),
  };
}

function advanceProjectLaunchServiceEventCursor(batch) {
  const nextCursor = Number(batch?.nextCursor);
  const latestCursor = Number(batch?.latestCursor);
  const deliveredCursor = Number.isSafeInteger(nextCursor) ? nextCursor : latestCursor;
  if (Number.isSafeInteger(deliveredCursor) && deliveredCursor >= 0) {
    projectLaunchServiceEventCursor = Math.max(projectLaunchServiceEventCursor, deliveredCursor);
  }
}

async function syncProjectLaunchServiceAutomation(config) {
  if (!config || !Number.isInteger(config.revision) || config.revision < 1) {
    const error = new Error('项目启动服务自动化配置 revision 无效。');
    error.code = 'invalid-automation-revision';
    throw error;
  }

  const status = await readProjectLaunchServiceStatus({ includeState: true });
  if (status.state !== 'healthy' || !status.running) {
    const error = new Error(status.message || '项目启动服务不可用，无法同步自动化配置。');
    error.code = 'service-unavailable';
    throw error;
  }

  const connection = await projectLaunchServiceConnection();
  const serviceConfig = status.nativeNotifications === true ? config : {
    ...config,
    projects: config.projects.map((project) => ({
      ...project,
      automationTasks: project.automationTasks.map(({ notifyEnabled, ...task }) => task),
    })),
  };
  const response = await requestProjectLaunchService(
    connection.discovery,
    connection.token,
    'PUT',
    '/v1/automation/config',
    { revision: config.revision, config: serviceConfig },
  );
  if (response.statusCode !== 200) {
    throw projectLaunchServiceResponseError(response, '项目启动服务拒绝了自动化配置。');
  }

  const revision = Number(response.payload?.revision);
  if (!Number.isInteger(revision) || revision !== config.revision) {
    const error = new Error('项目启动服务返回了无效的自动化 revision。');
    error.code = 'invalid-automation-response';
    throw error;
  }

  return {
    accepted: true,
    revision,
    message: response.payload?.message,
  };
}

async function ignoreMissedProjectLaunchServiceAutomationExecution(executionId) {
  const connection = await projectLaunchServiceConnection();
  const response = await requestProjectLaunchService(
    connection.discovery,
    connection.token,
    'POST',
    '/v1/automation/executions/ignore',
    { executionId },
  );
  if (response.statusCode !== 200) {
    throw projectLaunchServiceResponseError(response, '忽略已错过任务失败。');
  }
  const execution = projectLaunchServiceAutomationSnapshot({ executions: [response.payload] }).executions?.[0];
  if (!execution?.id) {
    const error = new Error('项目启动服务返回了无效的自动化执行结果。');
    error.code = 'invalid-automation-execution-response';
    throw error;
  }
  return execution;
}

async function listProjectLaunchServiceAutomationExecutions(projectId, taskId) {
  const connection = await projectLaunchServiceConnection();
  const response = await requestProjectLaunchService(
    connection.discovery,
    connection.token,
    'GET',
    `/v1/automation/executions?projectId=${encodeURIComponent(projectId)}&taskId=${encodeURIComponent(taskId)}`,
  );
  if (response.statusCode !== 200) {
    throw projectLaunchServiceResponseError(response, '读取自动化执行历史失败。');
  }
  const executions = Array.isArray(response.payload?.executions) ? response.payload.executions : null;
  if (!executions) {
    const error = new Error('项目启动服务返回了无效的自动化执行历史。');
    error.code = 'invalid-automation-executions-response';
    throw error;
  }
  return executions;
}

function serviceRunCount(runs) {
  return Array.isArray(runs)
    ? runs.filter((run) => ['starting', 'running', 'stopping'].includes(run.status)).length
    : 0;
}

function projectLaunchServiceEventToBridgeEvent(event) {
  return {
    type: event.type,
    projectId: event.projectId || '',
    scriptId: event.scriptId || '',
    pid: Number.isInteger(event.pid) ? event.pid : 0,
    ...(Number.isSafeInteger(event.cursor) && event.cursor >= 0 ? { cursor: event.cursor } : {}),
    runId: event.runId,
    runtimeOwner: 'service',
    timestamp: event.timestamp,
    message: event.message,
    cwd: event.cwd,
    code: event.code,
    signal: event.signal,
    stoppedByUser: event.stoppedByUser,
    automationExitMatched: event.automationExitMatched === true,
    automationRunId: event.automationRunId,
  };
}

function projectLaunchServiceAutomationSnapshot(automation) {
  const revision = Number(automation?.revision);
  const executionSource = Array.isArray(automation?.executions) ? automation.executions : automation?.latestExecutions;
  const executions = Array.isArray(executionSource)
    ? executionSource
        .filter((execution) => execution && typeof execution === 'object' && !Array.isArray(execution))
        .map((execution) => ({
          ...execution,
          scriptResults: Array.isArray(execution.scriptResults)
            ? execution.scriptResults.filter((result) => result && typeof result === 'object' && !Array.isArray(result))
            : [],
        }))
    : undefined;
  const upcoming = Array.isArray(automation?.upcoming)
    ? automation.upcoming
        .filter(
          (entry) =>
            entry &&
            typeof entry === 'object' &&
            !Array.isArray(entry) &&
            typeof entry.projectId === 'string' &&
            typeof entry.taskId === 'string' &&
            typeof entry.planEntryId === 'string' &&
            typeof entry.plannedAt === 'string' &&
            Number.isFinite(Date.parse(entry.plannedAt)),
        )
        .map((entry) => ({
          projectId: entry.projectId,
          taskId: entry.taskId,
          planEntryId: entry.planEntryId,
          plannedAt: entry.plannedAt,
        }))
        .sort((left, right) => {
          const plannedAtDifference = Date.parse(left.plannedAt) - Date.parse(right.plannedAt);
          if (plannedAtDifference !== 0) return plannedAtDifference;
          if (left.projectId !== right.projectId) return left.projectId.localeCompare(right.projectId);
          if (left.taskId !== right.taskId) return left.taskId.localeCompare(right.taskId);
          return left.planEntryId.localeCompare(right.planEntryId);
        })
        .slice(0, projectLaunchServiceUpcomingLimit)
    : undefined;
  return {
    revision: Number.isSafeInteger(revision) && revision >= 0 ? revision : 0,
    ...(executions ? { executions } : {}),
    ...(upcoming ? { upcoming } : {}),
  };
}

function projectLaunchServiceSchedulerSnapshot(scheduler) {
  if (!scheduler || typeof scheduler !== 'object') return undefined;
  if (scheduler.state !== 'running' && scheduler.state !== 'degraded') return undefined;
  return {
    state: scheduler.state,
    ...(typeof scheduler.lastRunAt === 'string' ? { lastRunAt: scheduler.lastRunAt } : {}),
    ...(typeof scheduler.lastSuccessAt === 'string' ? { lastSuccessAt: scheduler.lastSuccessAt } : {}),
    ...(typeof scheduler.lastError === 'string' ? { lastError: scheduler.lastError } : {}),
  };
}

function projectLaunchServiceStatusResult(status, batch, options) {
  return options.returnEventBatch === true ? { status, batch } : status;
}

function projectLaunchServiceStateSignature(status) {
  const snapshot = { ...status };
  delete snapshot.events;
  return JSON.stringify(snapshot);
}

function shouldEmitProjectLaunchServiceState(status, eventCount = 0) {
  const signature = projectLaunchServiceStateSignature(status);
  if (eventCount === 0 && signature === projectLaunchServiceLastBroadcastSignature) {
    return false;
  }
  projectLaunchServiceLastBroadcastSignature = signature;
  return true;
}

function rememberProjectLaunchServiceState(status) {
  projectLaunchServiceLastBroadcastSignature = projectLaunchServiceStateSignature(status);
}

function readProjectLaunchServiceStatus(options = {}) {
  if (options.waitForChanges !== true) {
    projectLaunchServiceForegroundRevision++;
    projectLaunchServiceCancelSync?.();
  }
  const foregroundRevision = projectLaunchServiceForegroundRevision;
  const read = projectLaunchServiceStatusQueue.then(() => readProjectLaunchServiceStatusNow({
    ...options,
    foregroundRevision,
    waitForChanges: options.waitForChanges === true && foregroundRevision === projectLaunchServiceForegroundRevision,
  }));
  projectLaunchServiceStatusQueue = read.catch(() => {});
  return read;
}

async function readProjectLaunchServiceStatusNow(options = {}) {
  const status = projectLaunchServiceBaseStatus();
  if (options.waitForChanges === true && !preferencesModule.readProjectLaunchServicePreferences().enabled) {
    return { status, batch: null, cancelled: true };
  }
  if (!status.installed) {
    try {
      status.installed = fs.statSync(status.executablePath).isFile();
      if (status.installed) {
        status.state = 'installed';
        status.message = '项目启动服务已安装，尚未运行。';
      }
    } catch (error) {
      return projectLaunchServiceStatusResult(status, null, options);
    }
  }

  let connection;
  try {
    connection = await projectLaunchServiceConnection();
  } catch (error) {
    if (error?.code === 'ENOENT') return projectLaunchServiceStatusResult(status, null, options);
    if (error?.code === 'protocol-mismatch') status.state = 'incompatible';
    else status.state = preferencesModule.readProjectLaunchServicePreferences().enabled ? 'unavailable' : 'installed';
    status.message = error instanceof Error ? error.message : '项目启动服务发现失败。';
    return projectLaunchServiceStatusResult(status, null, options);
  }

  try {
    if (options.waitForChanges === true) {
      if (!preferencesModule.readProjectLaunchServicePreferences().enabled) {
        return { status, batch: null, cancelled: true };
      }
      options.waitForChanges = options.foregroundRevision === projectLaunchServiceForegroundRevision;
    }
    if (projectLaunchServiceSyncInstance !== connection.discovery.instanceId) {
      projectLaunchServiceSyncInstance = connection.discovery.instanceId;
      projectLaunchServiceEventCursor = 0;
      projectLaunchServiceSyncRevision = '';
      projectLaunchServiceLastBroadcastSignature = '';
    }
    const sync =
      options.includeState === true
        ? await requestProjectLaunchServiceSync(connection, projectLaunchServiceEventCursor, options)
        : null;
    if (sync?.unchanged) return { status, batch: null, unchanged: true };
    const health = sync ? sync.health : await requestProjectLaunchServiceHealth(connection);
    const batch =
      sync || options.includeEvents !== true
        ? sync?.events
        : await requestProjectLaunchServiceEvents(connection, projectLaunchServiceEventCursor);
    const state = sync ? sync.state : await requestProjectLaunchServiceState(connection);
    status.state = 'healthy';
    status.running = true;
    status.message = '';
    status.protocolVersion = health.protocolVersion;
    status.serviceVersion = health.serviceVersion;
    status.nativeNotifications = health.nativeNotifications === true;
    status.activeRunCount = serviceRunCount(state.runs);
    if (options.includeState === true) {
      const automation = projectLaunchServiceAutomationSnapshot(state.automation);
      const scheduler = projectLaunchServiceSchedulerSnapshot(state.scheduler);
      status.runs = Array.isArray(state.runs) ? state.runs : [];
      status.latestCursor = state.latestCursor || 0;
      status.earliestCursor = state.earliestCursor || 0;
      status.automationRevision = automation.revision;
      status.automation = automation;
      if (scheduler) status.scheduler = scheduler;
    }
    if (options.includeEvents === true && batch) {
      status.events = Array.isArray(batch.events) ? batch.events : [];
      status.eventsHasMore = batch.hasMore === true;
      status.eventsTruncated = batch.truncated === true;
      status.latestCursor = batch.latestCursor || state.latestCursor || status.latestCursor || 0;
      status.earliestCursor = batch.earliestCursor || state.earliestCursor || status.earliestCursor || 0;
      if (options.returnEventBatch !== true) {
        advanceProjectLaunchServiceEventCursor(batch);
        projectLaunchServiceSyncRevision = batch.hasMore === true ? '' : sync?.revision || '';
      }
    }
    return options.returnEventBatch === true
      ? { status, batch: batch || null, revision: sync?.revision || '' }
      : status;
  } catch (error) {
    if (error?.code === 'sync-cancelled') return { status, batch: null, cancelled: true };
    if (error?.code === 'protocol-mismatch') status.state = 'incompatible';
    else status.state = 'unavailable';
    status.message = error instanceof Error ? error.message : '项目启动服务不可用。';
    try {
      removeStaleProjectLaunchServiceDiscovery(connection.discovery);
    } catch (cleanupError) {
      // Keep the original service failure visible.
    }
    return projectLaunchServiceStatusResult(status, null, options);
  }
}

function serviceStatusWithError(status, error, state = 'unavailable') {
  return {
    ...status,
    state,
    message: error instanceof Error ? error.message : String(error || '项目启动服务不可用。'),
  };
}

function waitForProjectLaunchService() {
  const deadline = Date.now() + projectLaunchServiceStartupTimeoutMs;
  return new Promise((resolve) => {
    const check = async () => {
      const status = await readProjectLaunchServiceStatus();
      if (status.running && status.state === 'healthy') {
        resolve(status);
        return;
      }
      if (Date.now() >= deadline) {
        resolve(status);
        return;
      }
      setTimeout(check, 100);
    };
    void check();
  });
}

function startProjectLaunchService() {
  return launchProjectLaunchService(false);
}

async function launchProjectLaunchService(verifyOnlyIfChanged) {
  const initial = projectLaunchServiceBaseStatus();
  try {
    initial.installed = fs.statSync(initial.executablePath).isFile();
  } catch (error) {
    return initial;
  }
  if (!initial.installed) return initial;

  const current = await readProjectLaunchServiceStatus();
  const alreadyRunning = current.state === 'healthy' && current.running;
  if (current.state === 'incompatible' || (alreadyRunning && verifyOnlyIfChanged)) return current;

  try {
    verifyProjectLaunchServiceInstalledExecutable(verifyOnlyIfChanged);
    if (alreadyRunning) return current;

    const args = ['--state-dir', initial.directoryPath, '--runtime-dir', runtimeRecordsDirectory()];
    const child = spawn(initial.executablePath, args, {
      cwd: initial.directoryPath,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    projectLaunchServiceProcess = child;
    const servicePid = Number.isInteger(child.pid) && child.pid > 0 ? child.pid : undefined;
    appendProjectLaunchServiceDiagnostic('process.spawned', {
      ...(servicePid === undefined ? {} : { servicePid }),
    });
    child.once('exit', (code, signal) => {
      appendProjectLaunchServiceDiagnostic('process.exit', {
        ...(servicePid === undefined ? {} : { servicePid }),
        code: typeof code === 'number' ? code : null,
        signal: typeof signal === 'string' ? signal : null,
      });
      if (projectLaunchServiceProcess === child) projectLaunchServiceProcess = null;
    });
    child.once('error', (error) => {
      appendProjectLaunchServiceDiagnostic('process.error', {
        ...(servicePid === undefined ? {} : { servicePid }),
        name: typeof error?.name === 'string' ? error.name : 'Error',
        code: typeof error?.code === 'string' || typeof error?.code === 'number' ? error.code : null,
        message: typeof error?.message === 'string' ? error.message : String(error || 'Service process error.'),
      });
      if (projectLaunchServiceProcess === child) projectLaunchServiceProcess = null;
    });
    child.unref?.();
  } catch (error) {
    return serviceStatusWithError(initial, error);
  }

  return waitForProjectLaunchService();
}

async function stopProjectLaunchService() {
  const status = await readProjectLaunchServiceStatus();
  if (!status.running) return status;
  try {
    const connection = await projectLaunchServiceConnection();
    const response = await requestProjectLaunchService(
      connection.discovery,
      connection.token,
      'POST',
      '/v1/shutdown',
      {},
    );
    if (response.statusCode !== 202 && response.statusCode !== 200) {
      return serviceStatusWithError(status, projectLaunchServiceResponseError(response, '项目启动服务停止失败。'));
    }
    const deadline = Date.now() + projectLaunchServiceStartupTimeoutMs;
    while (Date.now() < deadline) {
      const next = await readProjectLaunchServiceStatus();
      if (!next.running) {
        projectLaunchServiceProcess = null;
        return next;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return serviceStatusWithError(status, new Error('项目启动服务停止超时。'));
  } catch (error) {
    return serviceStatusWithError(status, error);
  }
}

async function reconcileProjectLaunchService() {
  const preferences = preferencesModule.readProjectLaunchServicePreferences();
  if (!preferences.enabled) {
    return readProjectLaunchServiceStatus({ includeState: true });
  }

  let result = await readProjectLaunchServiceStatus({
    includeState: true,
    includeEvents: true,
    returnEventBatch: true,
  });
  let status = result.status;
  let batch = result.batch;
  if (status.state !== 'healthy' || !status.running) {
    status = await launchProjectLaunchService(true);
  }
  if (status.state !== 'healthy' || !status.running) return status;

  if (!batch) {
    result = await readProjectLaunchServiceStatus({
      includeState: true,
      includeEvents: true,
      returnEventBatch: true,
    });
    status = result.status;
    batch = result.batch;
  }
  if (status.state !== 'healthy' || !status.running) return status;
  advanceProjectLaunchServiceEventCursor(batch);
  projectLaunchServiceSyncRevision = batch?.hasMore === true ? '' : result.revision || '';
  scheduleProjectLaunchServiceEventPoll(projectLaunchServiceSyncRevision || batch?.hasMore === true ? 0 : projectLaunchServiceEventPollIntervalMs);
  rememberProjectLaunchServiceState(status);
  return status;
}

function openProjectLaunchServiceDirectory() {
  const directoryPath = projectLaunchServiceDirectoryPath();
  fs.mkdirSync(directoryPath, { recursive: true });
  return shell.openPath(directoryPath);
}

function pollProjectLaunchServiceEvents(emitEvents = true, waitForChanges = false) {
  if (projectLaunchServiceEventPollInFlight) {
    if (!waitForChanges) projectLaunchServiceCancelSync?.();
    return projectLaunchServiceEventPollInFlight;
  }
  if (!preferencesModule.readProjectLaunchServicePreferences().enabled) return Promise.resolve(false);
  projectLaunchServiceEventPollInFlight = pollProjectLaunchServiceEventsNow(emitEvents, waitForChanges);
  return projectLaunchServiceEventPollInFlight;
}

async function pollProjectLaunchServiceEventsNow(emitEvents, waitForChanges) {
  let status = projectLaunchServiceBaseStatus();
  try {
    const result = await readProjectLaunchServiceStatus({
      includeState: true,
      includeEvents: true,
      returnEventBatch: true,
      waitForChanges,
    });
    if (result.cancelled || !preferencesModule.readProjectLaunchServicePreferences().enabled) return false;
    if (result.unchanged) {
      projectLaunchServicePollUnavailable = false;
      return false;
    }
    status = result.status;
    const batch = result.batch;
    if (status.state !== 'healthy' || !status.running) {
      projectLaunchServicePollUnavailable = true;
      if (emitEvents && shouldEmitProjectLaunchServiceState(status)) {
        emit({ type: 'service-state', status, timestamp: new Date().toISOString() });
      }
      return false;
    }
    const events = Array.isArray(status.events) ? status.events : [];
    projectLaunchServicePollUnavailable = false;
    const snapshot = {
      ...status,
      events: emitEvents ? [] : events,
    };
    if (emitEvents) {
      events.forEach((event) => emit(projectLaunchServiceEventToBridgeEvent(event)));
    }
    if (emitEvents && batch?.hasMore !== true && shouldEmitProjectLaunchServiceState(snapshot, events.length)) {
      emit({ type: 'service-state', status: snapshot, timestamp: new Date().toISOString() });
    }
    advanceProjectLaunchServiceEventCursor(batch);
    projectLaunchServiceSyncRevision = batch?.hasMore === true ? '' : result.revision || '';
    return batch?.hasMore === true;
  } catch (error) {
    projectLaunchServicePollUnavailable = true;
    const failedStatus = serviceStatusWithError(status, error);
    if (emitEvents && shouldEmitProjectLaunchServiceState(failedStatus)) {
      emit({
        type: 'service-state',
        status: failedStatus,
        timestamp: new Date().toISOString(),
      });
    }
    return false;
  } finally {
    projectLaunchServiceEventPollInFlight = false;
  }
}

function scheduleProjectLaunchServiceEventPoll(delay = projectLaunchServiceEventPollIntervalMs) {
  if (projectLaunchServiceEventPollTimer) clearTimeout(projectLaunchServiceEventPollTimer);
  if (!preferencesModule.readProjectLaunchServicePreferences().enabled) return;
  projectLaunchServiceEventPollTimer = setTimeout(async () => {
    projectLaunchServiceEventPollTimer = null;
    const hasMore = await pollProjectLaunchServiceEvents(true, true);
    projectLaunchServiceRetryDelayMs = projectLaunchServicePollUnavailable
      ? Math.min(30000, Math.max(1000, projectLaunchServiceRetryDelayMs * 2))
      : 0;
    scheduleProjectLaunchServiceEventPoll(projectLaunchServiceRetryDelayMs || (hasMore || projectLaunchServiceSyncRevision ? 0 : projectLaunchServiceEventPollIntervalMs));
  }, delay);
}

async function runProjectLaunchServiceCommand(payload) {
  const status = await reconcileProjectLaunchService();
  if (status.state !== 'healthy' || !status.running) {
    throw new Error(status.message || '项目启动服务不可用。请修复服务或在设置中关闭服务模式。');
  }
  const connection = await projectLaunchServiceConnection();
  const idempotencyKey =
    globalThis.crypto?.randomUUID?.() || `launch-${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const response = await requestProjectLaunchService(
    connection.discovery,
    connection.token,
    'POST',
    '/v1/runs',
    {
      projectId: payload.projectId,
      scriptId: payload.scriptId,
      command: payload.command,
      cwd: expandPath(payload.cwd),
      env: payload.env || {},
      label: payload.label,
      automationRunId: payload.automationRunId,
    },
    { idempotencyKey: projectLaunchServiceIdempotencyKey('run') },
  );
  if (response.statusCode !== 200 && response.statusCode !== 201) {
    throw projectLaunchServiceResponseError(response, '项目启动服务无法启动脚本。');
  }
  const run = response.payload?.run;
  if (!run || typeof run.id !== 'string' || !run.id.trim()) {
    throw new Error('项目启动服务返回了无效的运行记录。');
  }
  await pollProjectLaunchServiceEvents(true);
  return {
    pid: Number.isInteger(run.pid) && run.pid > 0 ? run.pid : 0,
    startedAt: run.startedAt,
    command: run.command,
    cwd: run.cwd,
    runId: run.id,
    runtimeOwner: 'service',
  };
}

function projectLaunchServiceRunToProcessStatus(run) {
  if (!run) {
    return { active: false };
  }
  return {
    active: ['starting', 'running', 'stopping'].includes(run.status),
    runId: run.id,
    runtimeOwner: 'service',
    code: run.code,
    signal: run.signal,
    stoppedByUser: run.stoppedByUser,
    error: run.error,
    endedAt: run.endedAt,
    automationExitMatched: run.automationExitMatched === true,
    automationRunId: run.automationRunId,
  };
}

function shouldUseProjectLaunchServiceRuntime(options = {}) {
  if (options.runtimeOwner === 'preload') {
    return false;
  }
  return options.runtimeOwner === 'service' || (preferencesModule.readProjectLaunchServicePreferences().enabled && options.runId);
}

async function getProjectLaunchServiceRunStatus(runId) {
  if (typeof runId !== 'string' || !runId) {
    return { active: false, error: '服务运行记录缺少 runId。' };
  }
  const status = await readProjectLaunchServiceStatus({ includeState: true });
  if (status.state !== 'healthy' || !status.running) {
    return {
      active: false,
      serviceState: status.state,
      error: status.message || '项目启动服务不可用。',
    };
  }
  return projectLaunchServiceRunToProcessStatus(status.runs?.find((run) => run.id === runId));
}

async function stopProjectLaunchServiceRun(runId) {
  const connection = await projectLaunchServiceConnection();
  const response = await requestProjectLaunchService(
    connection.discovery,
    connection.token,
    'POST',
    `/v1/runs/${encodeURIComponent(runId)}/stop`,
    {},
    { timeoutMs: 15000 },
  );
  if (response.statusCode !== 202 && response.statusCode !== 200) {
    throw projectLaunchServiceResponseError(response, '项目启动服务停止脚本失败。');
  }
  await pollProjectLaunchServiceEvents(true);
}

async function sendProjectLaunchServiceRunInput(runId, input) {
  const connection = await projectLaunchServiceConnection();
  const response = await requestProjectLaunchService(
    connection.discovery,
    connection.token,
    'POST',
    `/v1/runs/${encodeURIComponent(runId)}/input`,
    { input: String(input ?? '') },
  );
  if (response.statusCode !== 200) {
    throw projectLaunchServiceResponseError(response, '项目启动服务发送输入失败。');
  }
  await pollProjectLaunchServiceEvents(true);
  return response.payload || { sent: false, message: '项目启动服务没有返回输入结果。' };
}

Object.assign(module.exports, {
  applyProjectLaunchServiceEnabled,
  checkProjectLaunchServiceUpdate,
  createPreloadRunId,
  downloadProjectLaunchService,
  getProjectLaunchServiceRunStatus,
  ignoreMissedProjectLaunchServiceAutomationExecution,
  listProjectLaunchServiceAutomationExecutions,
  openProjectLaunchServiceDirectory,
  projectLaunchServiceProcessMatchesAsync,
  projectLaunchServiceReleaseUrl,
  projectLaunchServiceResponseError,
  projectLaunchServiceTarget,
  readProjectLaunchServiceDiscovery,
  readProjectLaunchServiceStatus,
  readProjectLaunchServiceToken,
  reconcileProjectLaunchService,
  requestProjectLaunchService,
  requestProjectLaunchServiceHealth,
  runProjectLaunchServiceCommand,
  sendProjectLaunchServiceRunInput,
  serviceRunCount,
  shouldUseProjectLaunchServiceRuntime,
  startProjectLaunchService,
  stopProjectLaunchService,
  stopProjectLaunchServiceRun,
  syncProjectLaunchServiceAutomation,
  trustProjectLaunchServiceInstall,
  verifyProjectLaunchServiceInstall,
});
