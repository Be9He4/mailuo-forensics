export class AppError extends Error {
  constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
export function invariant(condition: unknown, code: string, message: string): asserts condition {
  if (!condition) throw new AppError(code, message);
}

/** Native whole-disk hash failures retain their specific read audit. */
export class EvidenceHashError extends AppError {
  constructor(
    code: string,
    message: string,
    public readonly readFaults: unknown,
    public readonly engine: unknown,
  ) {
    super(code, message);
  }
}

/** A failed plugin can still have known engine and plugin provenance. */
export class MemoryEngineError extends AppError {
  constructor(
    code: string,
    message: string,
    public readonly provenance: {
      engineVersion: string;
      pluginName: string;
      pluginVersion: string | null;
    },
  ) {
    super(code, message);
  }
}
