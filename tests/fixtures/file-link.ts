import { symlink } from 'node:fs/promises';

// Keep the file symlink when permitted; on Windows EPERM, exercise a real directory junction.
export async function linkFileOrJunction<T>(
  target: string,
  path: string,
  createJunction: () => Promise<T>,
): Promise<T | undefined> {
  try {
    await symlink(target, path, 'file');
  } catch (error) {
    if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM')
      throw error;
    return createJunction();
  }
}
