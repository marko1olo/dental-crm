import { runAllClinicalEvalSuites } from "./runClinicalEvalSuite.js";

async function main(): Promise<void> {
	const report = await runAllClinicalEvalSuites();
	process.stdout.write("=== DENTE CLINICAL AI EVAL STAND REPORT ===\n");
	process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
	if (!report.overallPassed) {
		process.exitCode = 1;
	}
}

main().catch((err: unknown) => {
	process.stderr.write(
		`Clinical Eval Stand crashed: ${err instanceof Error ? err.stack ?? err.message : String(err)}\n`,
	);
	process.exitCode = 1;
});
