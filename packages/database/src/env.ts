import fs from 'node:fs';
import path from 'node:path';
import { parseEnv } from 'node:util';

/**
 * Loads environment variables from the nearest `.env` file (walking up from cwd)
 * without overriding variables already set in `process.env`.
 */
export function loadWorkspaceEnv(startDir = process.cwd()): string | null {
  let current = path.resolve(startDir);

  for (let depth = 0; depth < 5; depth += 1) {
    const candidate = path.join(current, '.env');
    if (fs.existsSync(candidate)) {
      const content = fs.readFileSync(candidate, 'utf8');
      const parsed = parseEnv(content);
      for (const [key, value] of Object.entries(parsed)) {
        if (value !== undefined && process.env[key] === undefined) {
          process.env[key] = value;
        }
      }
      return candidate;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  return null;
}
