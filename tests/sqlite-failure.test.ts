import { describe, expect, it } from 'vitest';
import { appErrorSchema, requestSchema, sqliteDigestSchema } from '@contracts';
import { NativeSqliteError } from '@adapters/native-sqlite-error';
import { AppError } from '@domain/errors';
import { presentSqliteError } from '../apps/desktop/src/lib/error-present';

describe('SQLite preview failure transport and copy', () => {
  it.each([
    [
      'non-SQLite',
      'unsupportedFormat',
      'SQLITE_LOCKED: 数据库已加密，请提供密钥',
      '24',
      false,
      'format-unrecognized',
      '无法确认 SQLite 格式',
    ],
    [
      'unknown full-size file',
      'unsupportedFormat',
      'SQLITE_LOCKED: 数据库已加密，请提供密钥',
      '16384',
      false,
      'format-unrecognized',
      '无法确认 SQLite 格式',
    ],
    [
      'truncated header',
      'unsupportedFormat',
      '不是 SQLite 数据库（文件过小或不可读）',
      '13',
      true,
      'format-unrecognized',
      '无法确认 SQLite 格式',
    ],
    [
      'damaged schema',
      'unsupportedFormat',
      'SQLITE_LOCKED: 无法读取数据库架构（可能已损坏）',
      '8192',
      false,
      'format-unrecognized',
      '无法确认 SQLite 格式',
    ],
    [
      'SQLCipher missing key',
      'unsupportedFormat',
      'SQLITE_LOCKED: 数据库已加密，请提供密钥',
      '8192',
      true,
      'key-required',
      '未能解锁 SQLCipher 数据库',
    ],
    [
      'SQLCipher wrong key',
      'unsupportedFormat',
      'SQLITE_LOCKED: 密钥或兼容参数不正确',
      '8192',
      true,
      'key-required',
      '未能解锁 SQLCipher 数据库',
    ],
    [
      'other engine error',
      'ENGINE_PROTOCOL',
      '原始诊断',
      '8192',
      true,
      'read-failed',
      '未能读取 SQLite',
    ],
  ] as const)('%s', (_name, code, message, size, declared, failure, title) => {
    const error = new NativeSqliteError(
      new AppError(code, message),
      { kind: 'schema', formatHint: declared ? 'sqlcipher' : undefined },
      size,
    );
    const wire = appErrorSchema.parse({
      code: error.code,
      message: error.message,
      sqliteFailure: error.sqliteFailure,
    });
    expect(wire).toEqual({ code, message, sqliteFailure: failure });
    const ui = presentSqliteError(new Error(`${wire.code} · ${wire.message}`), wire.sqliteFailure);
    expect(ui).toMatchObject({ title, raw: `${code} · ${message}` });
    expect(ui.detail).toMatch(failure === 'key-required' ? /请提供密钥/ : /核对文件格式或来源/);
  });

  it.each([false, true])('keeps successful schema unchanged (encrypted=%s)', (encrypted) => {
    const digest = {
      header: {
        pageSize: 4096,
        userVersion: '0',
        applicationId: '0',
        schemaVersion: '1',
        encoding: 'UTF-8',
        journalMode: null,
      },
      tables: [],
      indexes: [],
      encrypted,
      sidecars: [],
      bytesCopied: '8192',
      truncated: false,
    };
    expect(sqliteDigestSchema.parse(digest)).toEqual(digest);
  });

  it('accepts old requests/errors and rejects invalid new fields', () => {
    const request = {
      operation: 'files.sqliteSchema',
      evidenceId: '00000000-0000-0000-0000-000000000000',
      path: 'node:1',
    };
    expect(requestSchema.parse(request)).toEqual(request);
    expect(requestSchema.safeParse({ ...request, formatHint: 'sqlite' }).success).toBe(false);
    expect(appErrorSchema.parse({ code: 'NATIVE', message: 'raw' })).toEqual({
      code: 'NATIVE',
      message: 'raw',
    });
    expect(
      appErrorSchema.safeParse({ code: 'NATIVE', message: 'raw', sqliteFailure: 'encrypted' })
        .success,
    ).toBe(false);
  });
});
