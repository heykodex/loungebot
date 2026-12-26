import { createClient } from '@libsql/client/web';
import { createApp } from './app.mjs';
import { createLogConnection } from './log-connection.mjs';

/** The DevLounge bot's live connection to Discord, for the server log. */
export class LogConnection extends createLogConnection() {}
export default createApp({ createClient });
