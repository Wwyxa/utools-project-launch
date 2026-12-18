const { makeTargetPattern } = require("./environment-tools.js");
const {
  commonProjectDirs,
  execFile,
  expandPath,
  fs,
  ignoredFileTreeDirs,
  imageFileExtensions,
  os,
  path,
  projectDocPrefix,
  schemaVersion,
  shell,
  textFileExtensions,
  textFileNamePatterns,
} = require("./foundation.js");
const gitModule = require("./git.js");
const localStateModule = require("./local-state.js");
const { directoryExists, fileExists } = require("./platform.js");

function readPackageScripts(projectPath) {
  const resolvedPath = expandPath(projectPath);
  const packagePath = path.join(resolvedPath, "package.json");

  if (!fs.existsSync(packagePath)) {
    return { scripts: [], packagePath: null };
  }

  try {
    const raw = fs.readFileSync(packagePath, "utf8");
    const parsed = JSON.parse(raw);
    const scripts = Object.entries(parsed.scripts || {}).map(([name, command]) => ({
      name,
      command: `npm run ${name}`,
      note: String(command),
      source: "package-json",
    }));

    return { scripts, packagePath, error: "" };
  } catch (error) {
    const reason = error instanceof Error && error.message ? error.message : "未知错误";
    return { scripts: [], packagePath, error: `无法解析 ${packagePath}：${reason}` };
  }
}

function readMakefileScripts(projectPath) {
  const resolvedPath = expandPath(projectPath);
  const makefilePath = ["Makefile", "makefile", "GNUmakefile"]
    .map((name) => path.join(resolvedPath, name))
    .find((candidate) => fs.existsSync(candidate));

  if (!makefilePath) {
    return { scripts: [], makefilePath: null };
  }

  try {
    const targets = new Set();
    fs.readFileSync(makefilePath, "utf8")
      .split(/\r?\n/)
      .forEach((line) => {
        const phonyMatch = /^\s*\.PHONY\s*:\s*(.*)$/.exec(line);
        if (phonyMatch) {
          phonyMatch[1].split(/\s+/).forEach((target) => {
            if (makeTargetPattern.test(target)) targets.add(target);
          });
          return;
        }
        if (
          !line ||
          /^\s/.test(line) ||
          /^\s*(?:#|include\b|-include\b|define\b|endef\b|ifeq\b|ifneq\b|ifdef\b|ifndef\b|else\b|endif\b)/.test(line)
        ) {
          return;
        }
        const separator = line.indexOf(":");
        if (separator <= 0 || line[separator + 1] === "=") {
          return;
        }
        const targetList = line.slice(0, separator).trim();
        if (!targetList || /[=$%]/.test(targetList)) {
          return;
        }
        targetList.split(/\s+/).forEach((target) => {
          if (!target || target.startsWith(".") || !makeTargetPattern.test(target)) {
            return;
          }
          targets.add(target);
        });
      });

    return {
      scripts: [...targets].map((target) => ({
        name: target,
        command: `make ${target}`,
        cwd: ".",
        note: `Makefile: ${path.basename(makefilePath)}`,
        source: "makefile",
      })),
      makefilePath,
      error: "",
    };
  } catch (error) {
    const reason = error instanceof Error && error.message ? error.message : "未知错误";
    return { scripts: [], makefilePath, error: `无法读取 ${makefilePath}：${reason}` };
  }
}

function toRelativeCwd(rootPath, targetPath) {
  const relativePath = path.relative(expandPath(rootPath), expandPath(targetPath));
  return relativePath ? relativePath.replace(/\\/g, "/") : ".";
}

function resolveProjectSortOrder(project, fallbackIndex = 0) {
  const sortOrder = Number(project?.sortOrder);
  return Number.isFinite(sortOrder) ? sortOrder : fallbackIndex;
}

function sortProjectsByStoredOrder(projects) {
  return projects
    .map((project, index) => ({ project, index }))
    .sort((left, right) => {
      const sortDelta =
        resolveProjectSortOrder(left.project, left.index) - resolveProjectSortOrder(right.project, right.index);
      return sortDelta || left.index - right.index;
    })
    .map((entry) => entry.project);
}

function normalizeQuickLink(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeProjectGroup(value) {
  return typeof value === "string" ? value.trim() : "";
}

function normalizeProjectCustomIcon(value) {
  if (typeof value !== "string" || value.length > 512 * 1024) return null;
  const match = /^data:image\/webp;base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match || match[1].length % 4 !== 0) return null;
  const bytes = Buffer.from(match[1].slice(0, 16), "base64");
  const valid = bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP";
  return valid ? value : null;
}

function normalizeProjectRelations(value) {
  const relations = Array.isArray(value) ? value : [];
  const seenProjectIds = new Set();
  return relations.reduce((normalizedRelations, relation) => {
    if (!relation || typeof relation !== "object") return normalizedRelations;
    const projectId = typeof relation.projectId === "string" ? relation.projectId.trim() : "";
    if (!projectId || seenProjectIds.has(projectId) || normalizedRelations.length >= 5) {
      return normalizedRelations;
    }
    seenProjectIds.add(projectId);
    normalizedRelations.push({ projectId, bidirectional: relation.bidirectional === true });
    return normalizedRelations;
  }, []);
}

function isExternalUrl(value) {
  return /^(?:https?:)?\/\//i.test(value) || /^(?:mailto|utools):/i.test(value);
}

function openPath(targetPath) {
  const normalizedPath = String(targetPath || "").trim();
  if (!normalizedPath) {
    return Promise.resolve();
  }

  if (isExternalUrl(normalizedPath)) {
    return shell.openExternal(normalizedPath.startsWith("//") ? `https:${normalizedPath}` : normalizedPath);
  }

  return shell.openPath(expandPath(normalizedPath));
}

// shell.showItemInFolder always reveals in Windows Explorer on Windows, so the
// system file manager is opened through the default folder handler instead.
// Third-party file managers can take over this way, but the entry is not selected.
function showInFileManager(targetPath) {
  const target = expandPath(String(targetPath || "").trim());
  try {
    const directory = fs.statSync(target).isDirectory() ? target : path.dirname(target);
    return shell.openPath(directory);
  } catch (error) {
    return Promise.resolve("");
  }
}

function toStoredProject(project, index = 0) {
  const visibility = project.visibility === "private" ? "private" : "public";
  const customIcon = normalizeProjectCustomIcon(project.customIcon);
  return {
    id: project.id,
    name: project.name,
    path: project.path,
    visibility,
    type: project.type || "Custom",
    kind: project.kind || "custom",
    icon: project.icon || "custom",
    ...(customIcon ? { customIcon } : {}),
    cardStyle: project.cardStyle || "default",
    tinyCardButtonCount: Number.isFinite(project.tinyCardButtonCount)
      ? Math.min(3, Math.max(0, Math.floor(project.tinyCardButtonCount)))
      : 1,
    quickLink: normalizeQuickLink(project.quickLink),
    group: normalizeProjectGroup(project.group),
    relatedProjects: normalizeProjectRelations(project.relatedProjects),
    status: "STOPPED",
    description: project.description || "",
    lastUpdated: project.lastUpdated || "",
    scripts: Array.isArray(project.scripts)
      ? project.scripts.map((script) => ({
          id: script.id,
          name: script.name,
          command: script.command,
          cwd: script.cwd || ".",
          note: script.note || "",
          source: script.source || "manual",
          status: "IDLE",
        }))
      : [],
    automationTasks: Array.isArray(project.automationTasks)
      ? project.automationTasks.map((task) => ({
          ...task,
          missedPolicy: task.missedPolicy || "grace-run",
          missedGraceMinutes: Number.isFinite(task.missedGraceMinutes)
            ? Math.max(0, Math.floor(task.missedGraceMinutes))
            : 5,
          history: Array.isArray(task.history) ? task.history.slice(0, 20) : [],
          ...(Array.isArray(task.observedServiceExecutionIds)
            ? {
                observedServiceExecutionIds: Array.from(
                  new Set(task.observedServiceExecutionIds.filter((id) => typeof id === "string" && id.trim())),
                ).slice(-20),
              }
            : {}),
          dailyPlans: Array.isArray(task.dailyPlans) ? task.dailyPlans : [],
          inputConfigs: Array.isArray(task.inputConfigs) ? task.inputConfigs : [],
          exitConfigs: Array.isArray(task.exitConfigs) ? task.exitConfigs : [],
        }))
      : [],
    env: project.env || {},
    memo: project.memo || "",
    todos: Array.isArray(project.todos) ? project.todos : [],
    gitLatestCommitAt: project.gitLatestCommitAt || project.git?.commits?.[0]?.date || "",
    sortOrder: resolveProjectSortOrder(project, index),
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
  };
}

function toPlainJson(value) {
  return JSON.parse(JSON.stringify(value));
}

function detectNodeUnit(rootPath, targetPath) {
  const packageResult = readPackageScripts(targetPath);
  if (!packageResult.packagePath) {
    return { scripts: [], error: "" };
  }

  const cwd = toRelativeCwd(rootPath, targetPath);
  return {
    scripts: packageResult.scripts.map((script) => ({
      name: cwd === "." ? script.name : `${cwd}:${script.name}`,
      command: script.command,
      cwd,
      note: `package.json: ${toRelativeCwd(rootPath, packageResult.packagePath)}`,
      source: "package-json",
    })),
    error: packageResult.error,
  };
}

function discoverProjectScripts(projectPath, options = {}) {
  const resolvedPath = expandPath(projectPath);
  if (!pathExists(projectPath)) {
    return { scripts: [], message: "路径不存在或当前设备无法访问。" };
  }

  const requestedSources = Array.isArray(options.sources) ? options.sources : ["package-json", "makefile"];
  const sources = new Set(requestedSources.filter((source) => source === "package-json" || source === "makefile"));
  if (sources.size === 0) {
    return { scripts: [], message: "请至少选择一种识别来源。" };
  }

  const packageResults = sources.has("package-json")
    ? commonProjectDirs.map((dirName) => {
        const targetPath = dirName === "." ? resolvedPath : path.join(resolvedPath, dirName);
        return detectNodeUnit(resolvedPath, targetPath);
      })
    : [];
  const makefileResult = sources.has("makefile")
    ? readMakefileScripts(resolvedPath)
    : { scripts: [], makefilePath: null, error: "" };
  const errors = [...packageResults.map((result) => result.error), makefileResult.error].filter(Boolean);
  return {
    scripts: [...packageResults.flatMap((result) => result.scripts), ...makefileResult.scripts],
    ...(errors.length > 0 ? { message: errors.join("；") } : {}),
  };
}

function readProjectDocs() {
  if (!window.utools?.db?.allDocs) {
    return [];
  }

  const result = window.utools.db.allDocs(projectDocPrefix);
  if (result?.error) {
    throw new Error(result.message || result.reason || "无法读取项目文档目录。");
  }
  const rows = Array.isArray(result)
    ? result
    : Array.isArray(result?.rows)
      ? result.rows
      : Array.isArray(result?.docs)
        ? result.docs
        : result && typeof result === "object"
          ? Object.values(result)
          : [];
  return rows
    .map((row) => {
      const summary = row?.doc || row?.value || row;
      const docId = summary?._id || row?._id || row?.id;
      if (summary?.project) {
        return summary;
      }
      if (typeof docId === "string" && window.utools?.db?.get) {
        const doc = window.utools.db.get(docId);
        if (doc?.error) {
          if (isMissingProjectDocument(doc)) {
            return null;
          }
          throw new Error(doc.message || `无法读取项目 ${docId}。`);
        }
        return doc;
      }
      return summary;
    })
    .filter((doc) => doc && typeof doc._id === "string" && doc._id.startsWith(projectDocPrefix));
}

const projectDocumentMutationMaxAttempts = 3;

function normalizeProjectId(projectId) {
  return typeof projectId === "string" ? projectId.trim() : "";
}

function hasProjectDocumentCatalog() {
  return Boolean(window.utools?.db?.allDocs);
}

function supportsProjectDocumentWrites() {
  return Boolean(window.utools?.db?.get && window.utools?.db?.put);
}

function hasStoredProjectSortOrder(project) {
  const value = project?.sortOrder;
  return value !== undefined && value !== null && value !== "" && Number.isFinite(Number(value));
}

function projectDocumentId(projectId) {
  return `${projectDocPrefix}${projectId}`;
}

function isMissingProjectDocument(result) {
  if (!result?.error) {
    return false;
  }
  const message = [result.message, result.reason].filter((value) => typeof value === "string").join(" ");
  return /(?:not[\s-]*found|missing)/i.test(message);
}

function readCurrentProjectDocument(projectId) {
  const normalizedProjectId = normalizeProjectId(projectId);
  const db = window.utools?.db;
  if (!normalizedProjectId || !db?.get) {
    return null;
  }
  const document = db.get(projectDocumentId(normalizedProjectId));
  if (document?.error) {
    if (isMissingProjectDocument(document)) {
      return null;
    }
    throw new Error(document.message || `无法读取项目 ${normalizedProjectId} 的当前版本。`);
  }
  return document && typeof document === "object" ? document : null;
}

function createStoredProjectDocument(project, index = 0, options = {}) {
  const storedProject = toStoredProject(project, index);
  if (options.preserveMissingSortOrder) {
    delete storedProject.sortOrder;
  }
  return toPlainJson({
    _id: projectDocumentId(project.id),
    schemaVersion,
    updatedAt: new Date().toISOString(),
    project: storedProject,
  });
}

function projectDocumentWriteError(projectId, result) {
  const detail = result?.message || result?.reason || "未知错误";
  const error = new Error(`保存项目配置失败（${projectId}）：${detail}`);
  error.isProjectDocumentWriteConflict = result?.error === "conflict" || /conflict/i.test(detail);
  return error;
}

function isProjectDocumentWriteConflictError(error) {
  return error?.isProjectDocumentWriteConflict === true;
}

function putProjectDocument(document, projectId) {
  const result = window.utools?.db?.put?.(document);
  if (result?.ok !== true) {
    throw projectDocumentWriteError(projectId, result);
  }
  if (result.rev) {
    document._rev = result.rev;
  }
}

function normalizeStoredProjects(projects, fallbackIndexOffset = 0) {
  return Array.isArray(projects)
    ? projects.map((project, index) => toStoredProject(project, fallbackIndexOffset + index))
    : [];
}

function storedProjectVisibility(project) {
  return project?.visibility === "private" ? "private" : "public";
}

// The catalog is public documents from the syncing database plus private
// projects from the plugin local data directory. Private documents that still
// exist inside the sync database (leftovers owned by other devices before the
// v8 migration) are ignored on purpose: a private project only ever comes from
// this device's local files, so deleted projects can never be resurrected by a
// legacy aggregate key or a foreign private document again.
function readProjects() {
  try {
    const docs = hasProjectDocumentCatalog() ? readProjectDocs() : [];
    const publicDocProjects = docs
      .map((document) => document.project)
      .filter((project) => project && storedProjectVisibility(project) !== "private");
    const localPrivateProjects = localStateModule.readLocalPrivateProjects();
    const projectsById = new Map(
      [...publicDocProjects, ...localPrivateProjects].map((project) => [project.id, project]),
    );
    return sortProjectsByStoredOrder(normalizeStoredProjects([...projectsById.values()]));
  } catch (error) {
    gitModule.logStorageError("read projects", error);
    throw error;
  }
}

function readCanonicalStoredProject(projectId) {
  const normalizedProjectId = normalizeProjectId(projectId);
  if (!normalizedProjectId) {
    return null;
  }

  const document = readCurrentProjectDocument(normalizedProjectId);
  if (document?.project && storedProjectVisibility(document.project) !== "private") {
    const project = toStoredProject(document.project);
    return project.id === normalizedProjectId ? project : null;
  }
  return null;
}

function readPersistedProject(projectId) {
  return localStateModule.readLocalPrivateProject(projectId) || readCanonicalStoredProject(projectId);
}

function completePublishedProjectWrite(project) {
  const verified = readCanonicalStoredProject(project.id);
  if (!verified) throw new Error(`项目配置保存后无法重新读取（${project.id}）。`);
  if (!storedValueEquals(toPlainJson(verified), toPlainJson(toStoredProject(project)))) {
    throw new Error(`项目配置保存后回读校验失败（${project.id}）。`);
  }
  const removed = localStateModule.removeLocalPrivateProject(project.id);
  if (!removed.ok) throw new Error(removed.error || `项目 ${project.id} 的本地私有副本删除失败。`);
}

function writePublicProjectDocument(project, options = {}) {
  for (let attempt = 0; attempt < projectDocumentMutationMaxAttempts; attempt += 1) {
    const current = readCurrentProjectDocument(project.id);
    const document = createStoredProjectDocument(project, resolveProjectSortOrder(project), {
      preserveMissingSortOrder:
        options.preserveMissingSortOrder ??
        (Boolean(current) && !hasStoredProjectSortOrder(project) && !hasStoredProjectSortOrder(current.project)),
    });
    if (current?._rev) {
      document._rev = current._rev;
    }
    try {
      putProjectDocument(document, project.id);
      return;
    } catch (error) {
      if (!isProjectDocumentWriteConflictError(error) || attempt + 1 === projectDocumentMutationMaxAttempts) {
        throw error;
      }
    }
  }
}

function writeStoredProject(project, options = {}) {
  const normalizedProject = toStoredProject(project, resolveProjectSortOrder(project));
  if (!normalizeProjectId(normalizedProject.id)) {
    throw new Error("项目 ID 不能为空。");
  }

  if (normalizedProject.visibility === "private") {
    // Public → private transition: the local file is written and verified
    // first; only then may the syncing document be removed.
    const writeResult = localStateModule.writeLocalPrivateProject(normalizedProject);
    if (!writeResult.ok) {
      const error = new Error(writeResult.error || "私有项目写入本地数据目录失败。");
      gitModule.logStorageError("save private project to local data", error);
      throw error;
    }
    if (readCurrentProjectDocument(normalizedProject.id)) {
      try {
        removeStoredProjectDocument(normalizedProject.id);
      } catch (error) {
        gitModule.logStorageError("remove syncing document after privatizing project", error);
        throw error;
      }
    }
    return normalizedProject;
  }

  try {
    writePublicProjectDocument(normalizedProject, options);
  } catch (error) {
    gitModule.logStorageError("save project to uTools db", error);
    throw error;
  }

  // Private → public transition: the document is confirmed in the sync
  // database, so the local-only copy can be dropped.
  completePublishedProjectWrite(normalizedProject);
  return normalizedProject;
}

function mutateStoredProject(projectId, mutateProject) {
  const normalizedProjectId = normalizeProjectId(projectId);
  if (!normalizedProjectId) {
    throw new Error("项目 ID 不能为空。");
  }
  if (typeof mutateProject !== "function") {
    throw new Error("项目更新函数无效。");
  }

  try {
    for (let attempt = 0; attempt < projectDocumentMutationMaxAttempts; attempt += 1) {
      const currentDocument = readCurrentProjectDocument(normalizedProjectId);
      const currentLocalProject = localStateModule.readLocalPrivateProject(normalizedProjectId);
      const currentProject = currentLocalProject
        ? toStoredProject(currentLocalProject)
        : currentDocument?.project && storedProjectVisibility(currentDocument.project) !== "private"
          ? toStoredProject(currentDocument.project)
          : null;
      if (!currentProject) {
        return null;
      }

      const nextProject = mutateProject(toPlainJson(currentProject));
      const normalizedProject = toStoredProject(nextProject, resolveProjectSortOrder(currentProject));
      if (normalizedProject.id !== normalizedProjectId) {
        throw new Error("项目更新不能修改项目 ID。");
      }

      try {
        if (normalizedProject.visibility === "private") {
          // Private projects live in local files; the syncing document (when
          // one is still left over) is dropped after the local write verifies.
          const writeResult = localStateModule.writeLocalPrivateProject(normalizedProject);
          if (!writeResult.ok) {
            throw new Error(writeResult.error || "私有项目写入本地数据目录失败。");
          }
          if (readCurrentProjectDocument(normalizedProjectId)) {
            removeStoredProjectDocument(normalizedProjectId);
          }
        } else {
          // Put against the exact revision that was read above so a concurrent
          // writer conflicts and the whole read-mutate cycle retries.
          const document = createStoredProjectDocument(normalizedProject, resolveProjectSortOrder(normalizedProject), {
            preserveMissingSortOrder: Boolean(currentDocument) && !hasStoredProjectSortOrder(currentDocument.project),
          });
          if (currentDocument?._rev) {
            document._rev = currentDocument._rev;
          }
          putProjectDocument(document, normalizedProjectId);
          completePublishedProjectWrite(normalizedProject);
        }
        return normalizedProject;
      } catch (error) {
        if (!isProjectDocumentWriteConflictError(error) || attempt + 1 === projectDocumentMutationMaxAttempts) {
          throw error;
        }
      }
    }
  } catch (error) {
    gitModule.logStorageError("mutate project", error);
    throw error;
  }
  return null;
}

function storedValueEquals(left, right) {
  if (left === right) {
    return true;
  }
  if (!left || !right || typeof left !== "object" || typeof right !== "object") {
    return false;
  }
  if (Array.isArray(left) || Array.isArray(right)) {
    return (
      Array.isArray(left) &&
      Array.isArray(right) &&
      left.length === right.length &&
      left.every((item, index) => storedValueEquals(item, right[index]))
    );
  }
  const leftKeys = Object.keys(left);
  const rightKeys = Object.keys(right);
  return (
    leftKeys.length === rightKeys.length &&
    leftKeys.every(
      (key) => Object.prototype.hasOwnProperty.call(right, key) && storedValueEquals(left[key], right[key]),
    )
  );
}

function mergeStoredProjectEnvironment(baseEnvironment, nextEnvironment, currentEnvironment) {
  const base = baseEnvironment && typeof baseEnvironment === "object" ? baseEnvironment : {};
  const next = nextEnvironment && typeof nextEnvironment === "object" ? nextEnvironment : {};
  const merged = { ...(currentEnvironment && typeof currentEnvironment === "object" ? currentEnvironment : {}) };
  const keys = new Set([...Object.keys(base), ...Object.keys(next)]);

  keys.forEach((key) => {
    const hadBaseValue = Object.prototype.hasOwnProperty.call(base, key);
    const hasNextValue = Object.prototype.hasOwnProperty.call(next, key);
    if (!hadBaseValue && hasNextValue) {
      if (Object.prototype.hasOwnProperty.call(merged, key) && !storedValueEquals(merged[key], next[key])) {
        throw new Error(`项目环境变量已被其他窗口修改（${key}），请刷新后重试。`);
      }
      merged[key] = next[key];
      return;
    }
    if (hadBaseValue && !hasNextValue) {
      if (Object.prototype.hasOwnProperty.call(merged, key) && !storedValueEquals(merged[key], base[key])) {
        throw new Error(`项目环境变量已被其他窗口修改（${key}），请刷新后重试。`);
      }
      delete merged[key];
      return;
    }
    if (!storedValueEquals(next[key], base[key])) {
      merged[key] = next[key];
    }
  });

  return merged;
}

function mergeStoredProjectScripts(baseScripts, nextScripts, currentScripts) {
  const base = Array.isArray(baseScripts) ? baseScripts : [];
  const next = Array.isArray(nextScripts) ? nextScripts : [];
  const current = Array.isArray(currentScripts) ? currentScripts : [];
  const baseById = new Map(base.map((script) => [script.id, script]));
  const nextById = new Map(next.map((script) => [script.id, script]));
  const mergedById = new Map(current.map((script) => [script.id, script]));

  baseById.forEach((baseScript, scriptId) => {
    const nextScript = nextById.get(scriptId);
    if (!nextScript) {
      const currentScript = mergedById.get(scriptId);
      if (currentScript && !storedValueEquals(currentScript, baseScript)) {
        throw new Error(`项目脚本已被其他窗口修改（${scriptId}），请刷新后重试。`);
      }
      mergedById.delete(scriptId);
      return;
    }
    if (!storedValueEquals(nextScript, baseScript)) {
      mergedById.set(scriptId, nextScript);
    }
  });
  next.forEach((script) => {
    if (!baseById.has(script.id)) {
      const currentScript = mergedById.get(script.id);
      if (currentScript && !storedValueEquals(currentScript, script)) {
        throw new Error(`项目脚本已被其他窗口修改（${script.id}），请刷新后重试。`);
      }
      mergedById.set(script.id, script);
    }
  });

  const orderedScripts = [];
  const seenScriptIds = new Set();
  [...next, ...current].forEach((script) => {
    if (seenScriptIds.has(script.id)) {
      return;
    }
    const mergedScript = mergedById.get(script.id);
    if (!mergedScript) {
      return;
    }
    seenScriptIds.add(script.id);
    orderedScripts.push(mergedScript);
  });
  return orderedScripts;
}

function automationTaskConfigurations(tasks) {
  return (Array.isArray(tasks) ? tasks : []).map((task) => {
    const configuration = { ...task };
    delete configuration.dailyPlans;
    delete configuration.history;
    delete configuration.observedServiceExecutionIds;
    return configuration;
  });
}

function mergeStoredProjectCatalogChange(baseProject, nextProject, currentProject) {
  const mergedProject = { ...currentProject };
  let appliedLocalChange = false;
  const ignoredFields = new Set(["id", "createdAt", "updatedAt", "lastUpdated"]);

  Object.keys(nextProject).forEach((field) => {
    if (ignoredFields.has(field) || storedValueEquals(nextProject[field], baseProject[field])) {
      return;
    }
    if (field === "scripts") {
      mergedProject.scripts = mergeStoredProjectScripts(
        baseProject.scripts,
        nextProject.scripts,
        currentProject.scripts,
      );
      appliedLocalChange = true;
      return;
    }
    if (field === "env") {
      mergedProject.env = mergeStoredProjectEnvironment(baseProject.env, nextProject.env, currentProject.env);
      appliedLocalChange = true;
      return;
    }
    if (field === "automationTasks") {
      const baseConfiguration = automationTaskConfigurations(baseProject.automationTasks);
      const nextConfiguration = automationTaskConfigurations(nextProject.automationTasks);
      const currentConfiguration = automationTaskConfigurations(currentProject.automationTasks);
      if (
        !storedValueEquals(currentConfiguration, baseConfiguration) &&
        !storedValueEquals(currentConfiguration, nextConfiguration)
      ) {
        throw new Error(`项目配置已被其他窗口修改（${nextProject.id}），请刷新后重试。`);
      }
      mergedProject.automationTasks = nextProject.automationTasks;
      appliedLocalChange = true;
      return;
    }
    if (
      !storedValueEquals(currentProject[field], baseProject[field]) &&
      !storedValueEquals(currentProject[field], nextProject[field])
    ) {
      throw new Error(`项目配置已被其他窗口修改（${nextProject.id}），请刷新后重试。`);
    }
    mergedProject[field] = nextProject[field];
    appliedLocalChange = true;
  });

  if (appliedLocalChange) {
    mergedProject.updatedAt = nextProject.updatedAt || new Date().toISOString();
    mergedProject.lastUpdated = nextProject.lastUpdated || currentProject.lastUpdated;
  }
  return mergedProject;
}

function writeStoredProjectCatalogEntry(project, baseProject, fallbackIndex) {
  for (let attempt = 0; attempt < projectDocumentMutationMaxAttempts; attempt += 1) {
    const currentDocument = readCurrentProjectDocument(project.id);
    const currentLocalProject = localStateModule.readLocalPrivateProject(project.id);
    const currentProject = currentLocalProject
      ? toStoredProject(currentLocalProject, fallbackIndex)
      : currentDocument?.project && storedProjectVisibility(currentDocument.project) !== "private"
        ? toStoredProject(currentDocument.project, fallbackIndex)
        : null;
    if (!currentProject && baseProject) {
      throw new Error(`项目配置已被其他窗口删除（${project.id}），请刷新后重试。`);
    }
    if (currentProject && !baseProject) {
      throw new Error(`项目 ID 已存在（${project.id}），请刷新后重试。`);
    }
    const nextProject =
      currentProject && baseProject ? mergeStoredProjectCatalogChange(baseProject, project, currentProject) : project;

    const needsVisibilityCleanup =
      nextProject.visibility === "private" ? Boolean(currentDocument) : Boolean(currentLocalProject);
    if (currentProject && storedValueEquals(currentProject, nextProject) && !needsVisibilityCleanup) {
      return currentProject;
    }

    if (nextProject.visibility === "private") return writeStoredProject(nextProject);
    const document = createStoredProjectDocument(nextProject, fallbackIndex);
    if (currentDocument?._rev) {
      document._rev = currentDocument._rev;
    }
    try {
      putProjectDocument(document, project.id);
      completePublishedProjectWrite(nextProject);
      return nextProject;
    } catch (error) {
      if (!isProjectDocumentWriteConflictError(error) || attempt + 1 === projectDocumentMutationMaxAttempts) {
        throw error;
      }
    }
  }
  throw new Error(`保存项目配置失败（${project.id}）：无法完成并发写入。`);
}

function removeStoredProjectDocument(projectId) {
  if (!window.utools?.db?.remove) {
    throw new Error(`删除项目配置失败（${projectId}）：当前环境不支持删除项目文档。`);
  }
  for (let attempt = 0; attempt < projectDocumentMutationMaxAttempts; attempt += 1) {
    const current = readCurrentProjectDocument(projectId);
    if (!current) {
      return false;
    }
    const result = window.utools.db.remove(current);
    if (result?.ok === true) {
      return true;
    }
    const error = new Error(`删除项目配置失败（${projectId}）：${result?.message || "未知错误"}`);
    error.isProjectDocumentWriteConflict = result?.error === "conflict" || /conflict/i.test(result?.message || "");
    if (!isProjectDocumentWriteConflictError(error) || attempt + 1 === projectDocumentMutationMaxAttempts) {
      throw error;
    }
  }
  return false;
}

function normalizeProjectCatalogWriteOptions(options) {
  const hasBaseProjects = Array.isArray(options?.baseProjects);
  const baseProjects = hasBaseProjects ? options.baseProjects : [];
  const removedProjectIds = Array.isArray(options?.removedProjectIds)
    ? Array.from(new Set(options.removedProjectIds.map(normalizeProjectId).filter(Boolean)))
    : [];
  return { hasBaseProjects, baseProjects, removedProjectIds };
}

function writeStoredProjects(projects, options = {}) {
  try {
    const { hasBaseProjects, baseProjects, removedProjectIds } = normalizeProjectCatalogWriteOptions(options);
    const normalizedProjects = normalizeStoredProjects(projects);
    const submittedProjectIds = new Set(normalizedProjects.map((project) => project.id));
    const baseProjectsById = new Map(normalizeStoredProjects(baseProjects).map((project) => [project.id, project]));

    // Fail before any write when the canonical catalog cannot be read.
    const existingDocuments = readProjectDocs();
    const existingProjectsById = new Map(
      existingDocuments
        .filter((document) => document?.project?.id && storedProjectVisibility(document.project) !== "private")
        .map((document, index) => [document.project.id, toStoredProject(document.project, index)]),
    );
    localStateModule.readLocalPrivateProjects().forEach((project) => existingProjectsById.set(project.id, toStoredProject(project)));

    const savedProjects = normalizedProjects.map((project, index) => {
      const baseProject = hasBaseProjects
        ? baseProjectsById.get(project.id) || null
        : existingProjectsById.get(project.id) || null;
      return writeStoredProjectCatalogEntry(project, baseProject, index);
    });

    const deletionProjectIds = hasBaseProjects
      ? removedProjectIds
      : [...existingProjectsById.keys()]
          .map(normalizeProjectId)
          .filter((projectId) => projectId && !submittedProjectIds.has(projectId));
    deletionProjectIds.forEach((projectId) => {
      if (!submittedProjectIds.has(projectId)) {
        if (readCurrentProjectDocument(projectId)) {
          removeStoredProjectDocument(projectId);
        }
        const removed = localStateModule.removeLocalPrivateProject(projectId);
        if (!removed.ok) throw new Error(removed.error || `项目 ${projectId} 的本地私有副本删除失败。`);
      }
    });
    return savedProjects;
  } catch (error) {
    gitModule.logStorageError("save projects", error);
    throw error;
  }
}

function pathExists(projectPath) {
  try {
    return Boolean(projectPath) && fs.existsSync(expandPath(projectPath));
  } catch (error) {
    return false;
  }
}

function resolveProjectChild(projectPath, relativePath) {
  const rootPath = expandPath(projectPath);
  const normalizedRelativePath = typeof relativePath === "string" ? relativePath : "";
  const targetPath = path.resolve(rootPath, normalizedRelativePath || ".");
  const relative = path.relative(rootPath, targetPath);
  if (relative.startsWith("..") || path.isAbsolute(relative)) {
    throw new Error("目标路径不在项目目录内。");
  }
  return { rootPath, targetPath, relativePath: relative === "" ? "" : relative.replace(/\\/g, "/") };
}

function isPathWithinRoot(rootPath, targetPath) {
  const relative = path.relative(rootPath, targetPath);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

function resolveCanonicalProjectRoot(projectPath) {
  const rootPath = fs.realpathSync(expandPath(projectPath));
  if (!fs.statSync(rootPath).isDirectory()) {
    throw new Error("项目路径不是目录。");
  }
  return rootPath;
}

function resolveCanonicalProjectEntry(projectPath, relativePath, allowRoot = false) {
  const rootPath = resolveCanonicalProjectRoot(projectPath);
  const lexicalTarget = path.resolve(rootPath, typeof relativePath === "string" ? relativePath : "");
  if (!isPathWithinRoot(rootPath, lexicalTarget)) {
    throw new Error("目标路径不在项目目录内。");
  }
  if (!allowRoot && lexicalTarget === rootPath) {
    throw new Error("不能修改项目根目录。");
  }
  if (lexicalTarget !== rootPath && fs.lstatSync(lexicalTarget).isSymbolicLink()) {
    throw new Error("不支持操作符号链接。");
  }
  const targetPath = fs.realpathSync(lexicalTarget);
  if (!isPathWithinRoot(rootPath, targetPath)) {
    throw new Error("目标路径通过符号链接指向项目目录外。");
  }
  return { rootPath, targetPath, relativePath: path.relative(rootPath, lexicalTarget).replace(/\\/g, "/") };
}

function resolveCanonicalProjectParent(projectPath, parentRelativePath) {
  const rootPath = resolveCanonicalProjectRoot(projectPath);
  const lexicalParent = path.resolve(rootPath, typeof parentRelativePath === "string" ? parentRelativePath : "");
  if (!isPathWithinRoot(rootPath, lexicalParent)) {
    throw new Error("目标路径不在项目目录内。");
  }
  const parentPath = fs.realpathSync(lexicalParent);
  if (!isPathWithinRoot(rootPath, parentPath) || !fs.statSync(parentPath).isDirectory()) {
    throw new Error("目标目录无效或位于项目目录外。");
  }
  return { rootPath, parentPath, parentRelativePath: path.relative(rootPath, lexicalParent).replace(/\\/g, "/") };
}

function validateProjectEntryName(name) {
  const normalizedName = typeof name === "string" ? name : "";
  if (!normalizedName || normalizedName === "." || normalizedName === "..") {
    throw new Error("名称不能为空或使用保留目录名。");
  }
  if (/[<>:"/\\|?*\u0000-\u001f\u007f]/.test(normalizedName) || /[. ]$/.test(normalizedName)) {
    throw new Error("名称包含无效字符或以点、空格结尾。");
  }
  const basename = normalizedName.split(".")[0].toUpperCase();
  if (/^(?:CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/.test(basename)) {
    throw new Error("名称是系统保留名称。");
  }
  return normalizedName;
}

function projectFileTreeEntry(rootPath, targetPath, stats) {
  const name = path.basename(targetPath);
  return {
    name,
    path: targetPath,
    relativePath: path.relative(rootPath, targetPath).replace(/\\/g, "/"),
    kind: stats.isDirectory() ? "directory" : "file",
    size: stats.size,
    extension: path.extname(name).toLowerCase(),
    hidden: name.startsWith("."),
  };
}

function listProjectFiles(projectPath, relativePath = "") {
  const resolved = resolveCanonicalProjectEntry(projectPath, relativePath, true);
  const stats = fs.statSync(resolved.targetPath);
  if (!stats.isDirectory()) {
    throw new Error("目标路径不是目录。");
  }

  const entries = fs
    .readdirSync(resolved.targetPath, { withFileTypes: true })
    .filter((entry) => !entry.isSymbolicLink() && !ignoredFileTreeDirs.has(entry.name))
    .map((entry) => {
      const childPath = path.join(resolved.targetPath, entry.name);
      const childStats = fs.statSync(childPath);
      const childRelativePath = path.relative(resolved.rootPath, childPath).replace(/\\/g, "/");
      return {
        name: entry.name,
        path: childPath,
        relativePath: childRelativePath,
        kind: entry.isDirectory() ? "directory" : "file",
        size: childStats.size,
        extension: path.extname(entry.name).toLowerCase(),
        hidden: entry.name.startsWith("."),
      };
    })
    .sort((left, right) => {
      if (left.kind !== right.kind) {
        return left.kind === "directory" ? -1 : 1;
      }
      return left.name.localeCompare(right.name);
    });

  return { rootPath: resolved.rootPath, relativePath: resolved.relativePath, entries };
}

async function searchProjectFiles(projectPath, query, options = {}) {
  const rootPath = resolveCanonicalProjectRoot(projectPath);
  const normalizedQuery = typeof query === "string" ? query.trim() : "";
  const limit = Math.max(1, Math.min(500, Number.isFinite(options.limit) ? Math.floor(options.limit) : 200));
  if (!normalizedQuery) return { rootPath, query: normalizedQuery, entries: [], truncated: false };

  const needle = normalizedQuery.toLocaleLowerCase();
  const entries = [];
  const pendingDirectories = [rootPath];
  let truncated = false;
  while (pendingDirectories.length > 0 && !truncated) {
    const directoryPath = pendingDirectories.shift();
    let directoryEntries;
    try {
      directoryEntries = await fs.promises.readdir(directoryPath, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of directoryEntries) {
      if (entry.isSymbolicLink() || (entry.isDirectory() && ignoredFileTreeDirs.has(entry.name))) continue;
      const targetPath = path.join(directoryPath, entry.name);
      if (entry.isDirectory()) pendingDirectories.push(targetPath);
      if (!entry.name.toLocaleLowerCase().includes(needle)) continue;
      try {
        const stats = await fs.promises.lstat(targetPath);
        entries.push(projectFileTreeEntry(rootPath, targetPath, stats));
      } catch {
        continue;
      }
      if (entries.length >= limit) {
        truncated = true;
        break;
      }
    }
  }
  return { rootPath, query: normalizedQuery, entries, truncated };
}

function createProjectEntry(projectPath, parentRelativePath, name, kind) {
  const normalizedKind = kind === "directory" ? "directory" : "file";
  try {
    const parent = resolveCanonicalProjectParent(projectPath, parentRelativePath);
    const normalizedName = validateProjectEntryName(name);
    const targetPath = path.join(parent.parentPath, normalizedName);
    if (normalizedKind === "directory") {
      fs.mkdirSync(targetPath, { recursive: false });
    } else {
      fs.writeFileSync(targetPath, "", { flag: "wx" });
    }
    return {
      ok: true,
      kind: normalizedKind,
      path: targetPath,
      relativePath: path.relative(parent.rootPath, targetPath).replace(/\\/g, "/"),
    };
  } catch (error) {
    return { ok: false, kind: normalizedKind, path: "", relativePath: "", message: error?.message || String(error) };
  }
}

function renameProjectEntry(projectPath, relativePath, name) {
  let kind = "file";
  try {
    const source = resolveCanonicalProjectEntry(projectPath, relativePath);
    const sourceStats = fs.statSync(source.targetPath);
    kind = sourceStats.isDirectory() ? "directory" : "file";
    const normalizedName = validateProjectEntryName(name);
    const targetPath = path.join(path.dirname(source.targetPath), normalizedName);
    if (fs.existsSync(targetPath)) throw new Error("同名文件或目录已存在。");
    fs.renameSync(source.targetPath, targetPath);
    return {
      ok: true,
      kind,
      path: targetPath,
      relativePath: path.relative(source.rootPath, targetPath).replace(/\\/g, "/"),
      previousRelativePath: source.relativePath,
    };
  } catch (error) {
    return {
      ok: false,
      kind,
      path: "",
      relativePath,
      previousRelativePath: relativePath,
      message: error?.message || String(error),
    };
  }
}

function deleteProjectEntry(projectPath, relativePath) {
  let kind = "file";
  try {
    const resolved = resolveCanonicalProjectEntry(projectPath, relativePath);
    const stats = fs.statSync(resolved.targetPath);
    kind = stats.isDirectory() ? "directory" : "file";
    fs.rmSync(resolved.targetPath, { recursive: kind === "directory", force: false });
    return { ok: true, kind, path: resolved.targetPath, relativePath: resolved.relativePath };
  } catch (error) {
    return { ok: false, kind, path: "", relativePath, message: error?.message || String(error) };
  }
}

function showProjectEntryInFolder(projectPath, relativePath) {
  const resolved = resolveCanonicalProjectEntry(projectPath, relativePath, true);
  return showInFileManager(resolved.targetPath);
}

function runFileApplicationCommand(executable, args, options = {}) {
  return new Promise((resolve, reject) => {
    execFile(executable, args, { windowsHide: true, encoding: "utf8", ...options }, (error, stdout) => {
      if (error) reject(new Error(`无法获取或打开关联应用：${error.message}`));
      else resolve(stdout || "");
    });
  });
}

function windowsFileApplicationArgs(scriptPath, targetPath, applicationId) {
  // The name:value form keeps application IDs that start with a dash bound as data.
  return [
    "-NoProfile",
    "-NonInteractive",
    "-STA",
    "-File",
    scriptPath,
    "-FilePath",
    targetPath,
    ...(applicationId ? [`-ApplicationId:${applicationId}`] : []),
  ];
}

async function runWindowsFileApplicationCommand(targetPath, applicationId, options) {
  // PowerShell needs a native filesystem path even when preload runs from an ASAR.
  const script = fs.readFileSync(path.join(__dirname, "open-with-windows.ps1"));
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "utools-open-with-"));
  const scriptPath = path.join(directory, "open-with-windows.ps1");
  try {
    fs.writeFileSync(scriptPath, script, { flag: "wx", mode: 0o600 });
    const args = windowsFileApplicationArgs(scriptPath, targetPath, applicationId);
    return await runFileApplicationCommand("powershell.exe", args, options);
  } finally {
    try {
      fs.rmSync(directory, { recursive: true, force: true });
    } catch (error) {
      console.warn("[utools-project-launch] failed to clean temporary Open With script", error?.code);
    }
  }
}

async function listFileApplications(targetPath) {
  if (process.platform === "win32") {
    const output = await runWindowsFileApplicationCommand(targetPath, undefined, {
      timeout: 15000,
    });
    return JSON.parse(output.trim() || "[]");
  }
  if (process.platform === "darwin") {
    const script = `
      ObjC.import('AppKit');
      ObjC.import('CoreServices');
      function run(argv) {
        var urls = $.LSCopyApplicationURLsForURL($.NSURL.fileURLWithPath(argv[0]), 0xffffffff);
        var applications = [];
        if (!urls || urls.isNil()) return '[]';
        for (var index = 0; index < urls.count; index++) {
          var appPath = ObjC.unwrap(urls.objectAtIndex(index).path);
          var name = ObjC.unwrap($.NSFileManager.defaultManager.displayNameAtPath(appPath));
          applications.push({ id: appPath, name: name.replace(/\\.app$/, ''), iconPath: appPath });
        }
        return JSON.stringify(applications);
      }`;
    const output = await runFileApplicationCommand(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", script, targetPath],
      { timeout: 15000 },
    );
    return JSON.parse(output.trim() || "[]");
  }
  if (process.platform === "linux") {
    const options = { timeout: 10000, env: { ...process.env, LC_ALL: "C" } };
    const info = await runFileApplicationCommand(
      "gio",
      ["info", "-a", "standard::content-type", "--", targetPath],
      options,
    );
    const mime = /^\s*standard::content-type:\s*(\S+)/m.exec(info)?.[1];
    if (!mime) throw new Error("无法识别文件类型。");
    const output = await runFileApplicationCommand("gio", ["mime", mime], options);
    const dataDirectories = [
      process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share"),
      ...(process.env.XDG_DATA_DIRS || "/usr/local/share:/usr/share").split(":"),
    ];
    const applications = [];
    for (const id of new Set([...output.matchAll(/^\s+([^\r\n]+\.desktop)\s*$/gm)].map((match) => match[1].trim()))) {
      if (path.basename(id) !== id) continue;
      const desktopPath = dataDirectories.map((directory) => path.join(directory, "applications", id)).find(fileExists);
      if (!desktopPath) continue;
      const section =
        fs
          .readFileSync(desktopPath, "utf8")
          .split(/^\[/m)
          .find((section) => section.startsWith("Desktop Entry]")) || "";
      const entries = Object.fromEntries(
        section.split(/\r?\n/).flatMap((line) => {
          const match = /^([^#=]+)=(.*)$/.exec(line);
          return match ? [[match[1], match[2]]] : [];
        }),
      );
      if (entries.Hidden === "true" || entries.Type !== "Application" || !entries.Name) continue;
      const locale = (process.env.LC_MESSAGES || process.env.LANG || "").split(".")[0];
      applications.push({ id: desktopPath, name: entries[`Name[${locale}]`] || entries.Name, iconPath: desktopPath });
    }
    return applications;
  }
  return [];
}

const windowsFileApplicationCache = new Map();

async function readFileApplicationsWithIcons(targetPath) {
  const applications = await listFileApplications(targetPath);
  const seen = new Set();
  const uniqueApplications = [];
  for (const application of applications) {
    if (!application?.id || !application.name || seen.has(application.id)) continue;
    seen.add(application.id);
    uniqueApplications.push(application);
  }
  return Promise.all(
    uniqueApplications.map(async (application) => {
      let icon;
      try {
        icon = await window.utools?.getFileIconAsync?.(application.iconPath);
      } catch {}
      return { id: application.id, name: application.name, ...(icon ? { icon } : {}) };
    }),
  );
}

async function listProjectFileApplications(projectPath, relativePath) {
  const { targetPath } = resolveCanonicalProjectEntry(projectPath, relativePath);
  if (!fs.statSync(targetPath).isFile()) throw new Error("请选择文件。");
  if (process.platform !== "win32") return readFileApplicationsWithIcons(targetPath);

  const extension = path.extname(targetPath).toLowerCase();
  const cached = windowsFileApplicationCache.get(extension);
  if (cached && cached.expiresAt > Date.now()) return cached.promise;
  const entry = { expiresAt: Date.now() + 60000, promise: readFileApplicationsWithIcons(targetPath) };
  windowsFileApplicationCache.delete(extension);
  if (windowsFileApplicationCache.size >= 32) {
    windowsFileApplicationCache.delete(windowsFileApplicationCache.keys().next().value);
  }
  windowsFileApplicationCache.set(extension, entry);
  try {
    return await entry.promise;
  } catch (error) {
    if (windowsFileApplicationCache.get(extension) === entry) windowsFileApplicationCache.delete(extension);
    throw error;
  }
}

async function openProjectFileWith(projectPath, relativePath, applicationId) {
  const { targetPath } = resolveCanonicalProjectEntry(projectPath, relativePath);
  if (!fs.statSync(targetPath).isFile()) throw new Error("请选择文件。");

  if (applicationId) {
    if (process.platform === "win32") {
      await runWindowsFileApplicationCommand(targetPath, applicationId);
      return;
    }
    const applications = await listFileApplications(targetPath);
    const application = applications.find((item) => item.id === applicationId);
    if (!application) throw new Error("所选应用已不可用，请重新选择。");
    await runFileApplicationCommand(
      process.platform === "darwin" ? "/usr/bin/open" : "gio",
      process.platform === "darwin" ? ["-a", application.id, targetPath] : ["launch", application.id, targetPath],
    );
    return;
  }

  let executable;
  let args;
  if (process.platform === "win32") {
    executable = path.join(process.env.SystemRoot || "C:\\Windows", "System32", "rundll32.exe");
    args = ["shell32.dll,OpenAs_RunDLL", targetPath];
  } else if (process.platform === "darwin" || process.platform === "linux") {
    const isMac = process.platform === "darwin";
    const application = window.utools.showOpenDialog({
      title: isMac ? "选择用于打开文件的应用" : "选择应用启动器（.desktop）",
      defaultPath: isMac ? "/Applications" : "/usr/share/applications",
      filters: [{ name: "Applications", extensions: [isMac ? "app" : "desktop"] }],
      properties: ["openFile"],
    })?.[0];
    if (!application) return;
    const validApplication = isMac
      ? directoryExists(application) && path.extname(application) === ".app"
      : fileExists(application) && path.extname(application) === ".desktop";
    if (!validApplication) throw new Error("请选择有效的应用。");
    executable = isMac ? "/usr/bin/open" : "gio";
    args = isMac ? ["-a", application, targetPath] : ["launch", application, targetPath];
  } else {
    throw new Error("当前系统不支持选择打开方式。");
  }

  await new Promise((resolve, reject) => {
    execFile(executable, args, { windowsHide: true }, (error) => {
      if (error) reject(new Error(`无法使用所选应用打开文件：${error.message}`));
      else resolve();
    });
  });
}

function getMime(extension) {
  if (extension === ".svg") return "image/svg+xml";
  if (extension === ".png") return "image/png";
  if (extension === ".jpg" || extension === ".jpeg") return "image/jpeg";
  if (extension === ".gif") return "image/gif";
  if (extension === ".webp") return "image/webp";
  if (extension === ".bmp") return "image/bmp";
  return textFileExtensions.has(extension) ? "text/plain" : "application/octet-stream";
}

function isKnownTextFileName(fileName) {
  return textFileNamePatterns.some((pattern) => pattern.test(fileName));
}

function isLikelyTextBuffer(buffer) {
  if (buffer.length === 0) return true;
  let replacementCount = 0;
  for (let index = 0; index < buffer.length; index += 1) {
    if (buffer[index] === 0) return false;
  }

  const decoded = buffer.toString("utf8");
  for (const char of decoded) {
    if (char === "\uFFFD") {
      replacementCount += 1;
    }
  }
  return replacementCount / decoded.length < 0.02;
}

function readProjectFile(projectPath, relativePath) {
  const resolved = resolveCanonicalProjectEntry(projectPath, relativePath);
  const stats = fs.statSync(resolved.targetPath);
  const name = path.basename(resolved.targetPath);
  const extension = path.extname(name).toLowerCase();
  const mime = getMime(extension);

  if (!stats.isFile()) {
    return {
      path: resolved.targetPath,
      relativePath: resolved.relativePath,
      name,
      size: stats.size,
      extension,
      mime,
      previewKind: "none",
      editable: false,
      message: "请选择文件预览。",
    };
  }

  if (imageFileExtensions.has(extension) && stats.size <= 1024 * 1024 * 2) {
    return {
      path: resolved.targetPath,
      relativePath: resolved.relativePath,
      name,
      size: stats.size,
      extension,
      mime,
      previewKind: "image",
      editable: false,
      dataUrl: `data:${mime};base64,${fs.readFileSync(resolved.targetPath).toString("base64")}`,
    };
  }

  const isKnownTextFile = textFileExtensions.has(extension) || isKnownTextFileName(name);
  const isSmallUnknownTextFile =
    !isKnownTextFile && stats.size <= 1024 * 64 && isLikelyTextBuffer(fs.readFileSync(resolved.targetPath));
  if (isKnownTextFile || isSmallUnknownTextFile) {
    if (stats.size > 1024 * 512) {
      return {
        path: resolved.targetPath,
        relativePath: resolved.relativePath,
        name,
        size: stats.size,
        extension,
        mime,
        previewKind: "none",
        editable: false,
        message: "文件过大，已跳过轻量预览。",
      };
    }
    return {
      path: resolved.targetPath,
      relativePath: resolved.relativePath,
      name,
      size: stats.size,
      extension,
      mime,
      previewKind: "text",
      editable: true,
      content: fs.readFileSync(resolved.targetPath, "utf8"),
    };
  }

  return {
    path: resolved.targetPath,
    relativePath: resolved.relativePath,
    name,
    size: stats.size,
    extension,
    mime,
    previewKind: "none",
    editable: false,
    message: "此文件类型暂不支持轻量预览。",
  };
}

function writeProjectFile(projectPath, relativePath, content) {
  const resolved = resolveCanonicalProjectEntry(projectPath, relativePath);
  const stats = fs.statSync(resolved.targetPath);
  if (!stats.isFile()) {
    throw new Error("只能保存文件。");
  }
  fs.writeFileSync(resolved.targetPath, String(content), "utf8");
  return { path: resolved.targetPath, relativePath: resolved.relativePath, savedAt: new Date().toISOString() };
}

Object.assign(module.exports, {
  createProjectEntry,
  createStoredProjectDocument,
  deleteProjectEntry,
  discoverProjectScripts,
  listProjectFileApplications,
  listProjectFiles,
  mutateStoredProject,
  openPath,
  openProjectFileWith,
  pathExists,
  putProjectDocument,
  readCanonicalStoredProject,
  readCurrentProjectDocument,
  readPackageScripts,
  readPersistedProject,
  readProjectDocs,
  readProjectFile,
  readProjects,
  removeStoredProjectDocument,
  renameProjectEntry,
  resolveProjectChild,
  searchProjectFiles,
  showInFileManager,
  showProjectEntryInFolder,
  storedValueEquals,
  toPlainJson,
  toStoredProject,
  writeProjectFile,
  writeStoredProject,
  writeStoredProjects,
});
