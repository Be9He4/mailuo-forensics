/** Find exact CLI literals in adapter source, excluding comments and fixtures. */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const commands = new Set(JSON.parse(readFileSync(0, 'utf8')));
const references = Object.fromEntries([...commands].map((command) => [command, []]));

function isProtocolArgument(node) {
  let expression = node;
  while (
    ts.isConditionalExpression(expression.parent) &&
    expression.parent.condition !== expression
  ) {
    expression = expression.parent;
  }
  const parent = expression.parent;
  if (ts.isCallExpression(parent)) {
    return (
      parent.arguments[0] === expression &&
      ts.isPropertyAccessExpression(parent.expression) &&
      parent.expression.name.text === 'request'
    );
  }
  return (
    ts.isArrayLiteralExpression(parent) &&
    ts.isCallExpression(parent.parent) &&
    parent.parent.arguments[1] === parent &&
    ts.isIdentifier(parent.parent.expression) &&
    parent.parent.expression.text === 'spawn'
  );
}

function scan(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name.localeCompare(b.name),
  )) {
    const file = join(directory, entry.name);
    if (entry.isDirectory()) {
      scan(file);
      continue;
    }
    if (!entry.isFile() || !file.endsWith('.ts')) continue;
    const source = ts.createSourceFile(
      file,
      readFileSync(file, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
    );
    function visit(node) {
      if (
        (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) &&
        commands.has(node.text) &&
        (node.text.includes(' ') || isProtocolArgument(node))
      ) {
        const line = source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1;
        references[node.text].push(`${file.replaceAll('\\', '/')}:${line}`);
      }
      ts.forEachChild(node, visit);
    }
    visit(source);
  }
}
scan('packages/adapters/src');
console.log(JSON.stringify(references));
