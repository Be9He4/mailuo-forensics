import type { SqliteFailure, SqliteReadOptions } from '@contracts';
import { AppError } from '@domain/errors';

/** The fixed CLI's LOCKED diagnostic also covers NOTADB and schema damage. */
export function classifySqliteFailure(
  error: AppError,
  options: SqliteReadOptions,
  size: string,
): SqliteFailure {
  if (error.code.startsWith('ENGINE_') || error.code === 'SOURCE_CHANGED') return 'read-failed';
  if (error.message.startsWith('SQLITE_LOCKED:')) {
    // A failed schema probe alone is not evidence of encryption. An explicit
    // declaration or actual key material supplies the caller's SQLCipher intent.
    const expectsCipher =
      options.formatHint === 'sqlcipher' || options.key?.passphrase || options.key?.rawHexKey;
    return expectsCipher && BigInt(size) >= 512n ? 'key-required' : 'format-unrecognized';
  }
  if (error.message.startsWith('不是 SQLite 数据库')) return 'format-unrecognized';
  return 'read-failed';
}

export class NativeSqliteError extends AppError {
  constructor(error: AppError, options: SqliteReadOptions, size: string) {
    super(error.code, error.message);
    this.sqliteFailure = classifySqliteFailure(error, options, size);
  }

  readonly sqliteFailure: SqliteFailure;
}
