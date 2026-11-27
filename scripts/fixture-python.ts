/** Python used only to generate synthetic validation fixtures. */
export function fixturePython(): string {
  return process.env.MAILUO_FIXTURE_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
}
