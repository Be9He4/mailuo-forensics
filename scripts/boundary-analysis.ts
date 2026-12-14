import ts from 'typescript';
import { posix as path } from 'node:path';

import config from '../tsconfig.json';
type Paths = Record<string, readonly string[]>;
function target(file: string, spec: string, paths: Paths) {
  if (spec.startsWith('.')) return path.normalize(path.join(path.dirname(file), spec));
  for (const [alias, [pattern]] of Object.entries(paths)) {
    if (alias === spec) return path.normalize(pattern);
    const [prefix, suffix] = alias.split('*');
    if (suffix !== undefined && spec.startsWith(prefix) && spec.endsWith(suffix))
      return path.normalize(
        pattern.replace('*', spec.slice(prefix.length, spec.length - suffix.length)),
      );
  }
  return path.normalize(spec);
}

export function analyze(files: Map<string, string>, paths: Paths = config.compilerOptions.paths) {
  const errors: string[] = [];
  const graph = new Map<string, Set<string>>();
  for (const [file, source] of files) {
    const owner = /^packages\/modules\/([^/]+)/.exec(file)?.[1];
    const renderer = file.startsWith('apps/desktop/src/');
    if (renderer && /\bwindow\.mailuo\b/.test(source) && file !== 'apps/desktop/src/lib/bridge.ts')
      errors.push(file + ': bridge access must be centralized');
    function check(spec: string) {
      const dest = target(file, spec, paths);
      const layer = /^packages\/([^/]+)/.exec(dest)?.[1] ?? spec.split('/')[0];
      const framework = spec.startsWith('node:') || ['electron', 'vue'].includes(layer);
      if (
        (renderer &&
          (spec.startsWith('node:') ||
            ['electron', 'domain', 'modules', 'adapters', 'application'].includes(layer))) ||
        (owner && (framework || ['adapters', 'application'].includes(layer))) ||
        (/^packages\/(domain|contracts)\//.test(file) &&
          (framework ||
            ['modules', 'adapters', 'application'].includes(layer) ||
            (file.startsWith('packages/contracts/') && layer === 'domain')))
      )
        errors.push(file + ': forbidden dependency ' + spec);
      const other = /^packages\/modules\/([^/]+)(.*)$/.exec(dest);
      if (other && other[1] !== owner && (owner || file.startsWith('packages/adapters/'))) {
        if (!['', '/', '/index', '/index.ts'].includes(other[2]))
          errors.push(file + ': internal module import ' + spec);
        if (!owner) return;
        if (!graph.has(owner)) graph.set(owner, new Set());
        graph.get(owner)!.add(other[1]);
      }
    }
    const scripts = file.endsWith('.vue')
      ? [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1])
      : [source];
    for (const script of scripts) {
      function visit(n: ts.Node) {
        const arg =
          ts.isImportDeclaration(n) || ts.isExportDeclaration(n)
            ? n.moduleSpecifier
            : ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword
              ? n.arguments[0]
              : ts.isImportTypeNode(n) && ts.isLiteralTypeNode(n.argument)
                ? n.argument.literal
                : undefined;
        if (arg && ts.isStringLiteralLike(arg)) check(arg.text);
        else if (ts.isCallExpression(n) && n.expression.kind === ts.SyntaxKind.ImportKeyword)
          errors.push(file + ': dynamic import needs a static module specifier');
        ts.forEachChild(n, visit);
      }
      visit(ts.createSourceFile(file, script, ts.ScriptTarget.Latest, false, ts.ScriptKind.TS));
    }
  }
  const seen = new Set<string>(),
    stack: string[] = [];
  function walk(name: string) {
    if (stack.includes(name)) {
      errors.push('module cycle: ' + [...stack.slice(stack.indexOf(name)), name].join(' -> '));
      return;
    }
    if (seen.has(name)) return;
    seen.add(name);
    stack.push(name);
    for (const dep of graph.get(name) ?? []) walk(dep);
    stack.pop();
  }
  for (const name of graph.keys()) walk(name);
  return errors;
}
