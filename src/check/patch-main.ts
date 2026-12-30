// Runs in a container: `inspect` prints an Inspection, `apply [files as JSON]` ends with 0 if done.
import { applyChange, inspectChange } from './patch.ts';
import { CODE, PATCH } from './paths.ts';

const [action, files] = process.argv.slice(2);
if (action === 'inspect') process.stdout.write(JSON.stringify(inspectChange(CODE, PATCH)));
else if (action === 'apply')
  process.exitCode = applyChange(
    CODE,
    PATCH,
    files === undefined ? undefined : (JSON.parse(files) as string[]),
  )
    ? 0
    : 1;
else process.exitCode = 2;
