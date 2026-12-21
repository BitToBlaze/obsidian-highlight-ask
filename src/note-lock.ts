import { createHash } from 'node:crypto';
import { realpathSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { lockSync } from 'proper-lockfile';

export const noteBusyMessage = '另一项操作正在保存这篇笔记，请重新读取后再写入。';

export function lockNote(path: string) {
  const file = realpathSync(path);
  const key = createHash('sha256').update(file).digest('hex').slice(0, 16);
  return lockSync(file, {
    realpath: false,
    lockfilePath: join(dirname(file), `.highlight-qa-${key}.lock`),
  });
}

export function isNoteLocked(error: unknown) {
  return (error as NodeJS.ErrnoException | null)?.code === 'ELOCKED';
}
