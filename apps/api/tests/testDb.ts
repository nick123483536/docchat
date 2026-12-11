// Override with TEST_DATABASE_URL. The database name must end in _test, because
// globalSetup DROPS it: this guard stops a typo from wiping the real database.
export const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? "postgres://docchat:docchat@localhost:5432/docchat_test";

export function testDbName(): string {
  const name = new URL(TEST_DATABASE_URL).pathname.slice(1);
  if (!name.endsWith("_test")) throw new Error(`Refusing to use "${name}" for tests: name must end in _test`);
  return name;
}
