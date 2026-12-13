import 'dotenv/config';
import { runFactory } from '../lib/factory.js';
const st = await runFactory({ log: (m) => console.log(m) });
console.log(st.id, JSON.stringify(st.summary, null, 1));
