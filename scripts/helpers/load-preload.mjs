import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { compileFunction, createContext } from 'node:vm';

const publicDirectory = fileURLToPath(new URL('../../public/', import.meta.url));

export function createPreloadLoader(globals, loadBuiltin, moduleProbes = {}) {
  const context = createContext(globals);
  const modules = new Map();

  function load(filename) {
    if (modules.has(filename)) return modules.get(filename).exports;
    const directory = path.dirname(filename);
    const module = { exports: {} };
    modules.set(filename, module);
    const require = (name) => name.startsWith('.') ? load(path.resolve(directory, name)) : loadBuiltin(name);
    const probe = moduleProbes[path.basename(filename)];
    const source = readFileSync(filename, 'utf8') + (probe ? `\n${probe}` : '');
    const initialize = compileFunction(source, ['exports', 'require', 'module', '__filename', '__dirname'], {
      filename,
      parsingContext: context,
    });
    initialize(module.exports, require, module, filename, directory);
    return module.exports;
  }

  return (entry = 'preload.js') => load(path.join(publicDirectory, entry));
}

export function loadPreload(sandbox) {
  createPreloadLoader(sandbox, sandbox.require)();
}
