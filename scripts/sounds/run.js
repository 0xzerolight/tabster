// Runs one of the TypeScript scripts beside it through Vite, since Node may
// be built without TypeScript support:
//   node scripts/sounds/run.js <script> [arguments]
import { runnerImport } from 'vite';

const [name, ...args] = process.argv.slice(2);
/** @type {{ module: { main(args: string[]): Promise<void> } }} */
const { module } = await runnerImport(new URL(`./${name}.ts`, import.meta.url).pathname);
await module.main(args);
