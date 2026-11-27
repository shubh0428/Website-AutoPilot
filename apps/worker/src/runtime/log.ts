// Structured JSON logs. Never pass secrets or page content here.
type Fields = Record<string, unknown>;
const write = (level: string, msg: string, fields: Fields = {}) =>
  process.stdout.write(`${JSON.stringify({ t: new Date().toISOString(), level, msg, ...fields })}\n`);

export const log = {
  info: (msg: string, f?: Fields) => write("info", msg, f),
  warn: (msg: string, f?: Fields) => write("warn", msg, f),
  error: (msg: string, f?: Fields) => write("error", msg, f),
};
