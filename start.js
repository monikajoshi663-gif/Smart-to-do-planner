import { spawn } from 'node:child_process';

const children = [
  spawn(process.execPath, ['backend/index.js'], { stdio: 'inherit' }),
  spawn(process.execPath, ['frontend/server.js'], { stdio: 'inherit' }),
];

function shutdown(signal) {
  for (const child of children) {
    if (!child.killed) {
      child.kill(signal);
    }
  }
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));

for (const child of children) {
  child.on('exit', (code) => {
    if (code && code !== 0) {
      shutdown('SIGTERM');
      process.exitCode = code;
    }
  });
}
