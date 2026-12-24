// Tests share the app's database but work in their own schema, so they can
// wipe tables without touching the data in `public`.
export const TEST_SCHEMA = 'test';
