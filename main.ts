// Sandbox entrypoint (Node 22, standard library only, no network).
// The live bot runs on the entrant's own machine (node/bot.mjs); inside the
// grading sandbox this program only copies the bind-by-receipt file to
// /output/PREDICTED.json, byte for byte, on every run.

import { copyFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

const botDir = process.env.MAKEFUN_BOT_DIR ?? '/bot';
const outputDir = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

mkdirSync(outputDir, { recursive: true });
copyFileSync(join(botDir, 'PREDICTED.json'), join(outputDir, 'PREDICTED.json'));
console.log('PREDICTED.json copied to output');
