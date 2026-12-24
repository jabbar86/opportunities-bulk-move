// Reads an integer environment variable, falling back when it is unset or
// empty. Throws on anything else out of range, so a typo fails loudly instead
// of silently changing behaviour.
export function readIntEnv(
  name: string,
  fallback: number,
  min: number,
  max: number,
): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(
      `${name} must be an integer from ${min} to ${max}; got "${raw}"`,
    );
  }
  return value;
}
