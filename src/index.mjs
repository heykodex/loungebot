import { createClient } from '@libsql/client/web';
import { createApp } from './app.mjs';

export default createApp({ createClient });
