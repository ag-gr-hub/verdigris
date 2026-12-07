// Preloaded only in the generator's CLI and MCP subprocesses. Keep timers real
// so stdio requests and timeouts retain their normal behaviour.
require('node:test').mock.timers.enable({
  apis: ['Date'],
  now: Number(process.env.REFERENCE_CLOCK_MS),
});
