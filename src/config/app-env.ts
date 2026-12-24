export const APP_ENVS = ['local', 'test', 'production'] as const;
export type AppEnv = (typeof APP_ENVS)[number];

// Throws on unknown values, so a typo like "prod" can't silently bypass the
// guards that check for "production".
export function appEnv(): AppEnv {
  const value = process.env.APP_ENV ?? 'local';
  if (!(APP_ENVS as readonly string[]).includes(value)) {
    throw new Error(
      `APP_ENV must be one of ${APP_ENVS.join(', ')}; got "${value}"`,
    );
  }
  return value as AppEnv;
}
