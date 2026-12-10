import { runSpeedoCli } from './commands.ts'

runSpeedoCli(process.argv.slice(2)).catch((err) => {
	console.error(`Error: ${err instanceof Error ? err.message : String(err)}`)
	process.exit(1)
})
