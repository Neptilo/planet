// Debug mode: `--debug` on the command line or DEBUG=1 in the environment.
// Release is the default.
export const DEBUG = process.argv.includes('--debug') || process.env.DEBUG === '1';
