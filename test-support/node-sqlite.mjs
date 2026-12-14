// Vitest cannot import node:sqlite directly (Vite does not know it yet), so tests reach it through here.
const sqlite = process.getBuiltinModule("node:sqlite");
export const DatabaseSync = sqlite.DatabaseSync;
export const StatementSync = sqlite.StatementSync;
export default sqlite;
