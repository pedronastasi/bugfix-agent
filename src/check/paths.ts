// Places inside the containers, shared by what runs in them and what starts them.
/** The one folder they may write to, besides `/tmp`. */
export const JOB = '/job';
export const CODE = `${JOB}/code`;
export const HOME = `${JOB}/home`;
export const PATCH = '/change.patch';
