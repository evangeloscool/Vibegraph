import { readdirSync, readFileSync } from 'node:fs';

const DIR = 'src/lib/ai/tools/';

/** The source of the agent's tools and of what it is told about them. */
export const toolSource = () =>
  readdirSync(DIR)
    .map((f) => readFileSync(DIR + f, 'utf8'))
    .join('\n')
    .replace(/\r\n/g, '\n');

/** Whether a tool of this name exists: it tells the agent what it does and what it takes, and can be run. */
export const hasTool = (source, name) =>
  new RegExp(`^  ${name}: \\{\\n    about:[^]*?\\n    args:[^]*?\\n    (async run\\(|run:)`, 'm').test(source);
