/** Small helpers over a libSQL client. Every query is parameterised. */
export function wrap(client) {
  const exec = (sql, args = []) => client.execute({ sql, args });
  return {
    exec,
    all: async (sql, args) => (await exec(sql, args)).rows,
    one: async (sql, args) => (await exec(sql, args)).rows[0] ?? null,
    /** Atomic write transaction. */
    batch: statements => client.batch(statements.map(([sql, args = []]) => ({ sql, args })), 'write'),
  };
}
