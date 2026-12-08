import { spawn } from 'node:child_process'

const daemon = spawn(
	'bun',
	['--watch', 'packages/core/src/cli/index.ts', 'serve', '--port', '37069'],
	{ stdio: 'inherit' },
)
const web = spawn('bun', ['run', '--cwd', 'packages/web', 'dev'], {
	stdio: 'inherit',
})

const shutdown = () => {
	daemon.kill('SIGTERM')
	web.kill('SIGTERM')
	process.exit(0)
}

process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)

Promise.race([
	new Promise<number>((res) => daemon.on('exit', (c) => res(c ?? 1))),
	new Promise<number>((res) => web.on('exit', (c) => res(c ?? 1))),
]).then((code) => {
	daemon.kill('SIGTERM')
	web.kill('SIGTERM')
	process.exit(code)
})
