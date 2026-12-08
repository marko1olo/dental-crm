import readline from "node:readline";
import checkBackupHealth from "../builtinSkills/scripts/check_backup_health.mjs";
import fetchCbrfRates from "../builtinSkills/scripts/fetch_cbrf_rates.mjs";
import fiscalZReportProposal from "../builtinSkills/scripts/fiscal_z_report_proposal.mjs";
import lookupInn from "../builtinSkills/scripts/lookup_inn.mjs";
import monthlyDigest from "../builtinSkills/scripts/monthly_digest.mjs";
import syncReviews from "../builtinSkills/scripts/sync_reviews.mjs";

const HANDLERS = {
	"cbrf-currency-rates:scripts/fetch_cbrf_rates.mjs": fetchCbrfRates,
	"dadata-inn-lookup:scripts/lookup_inn.mjs": lookupInn,
	"prodoctorov-sync:scripts/sync_reviews.mjs": syncReviews,
	"clinic-backup-health:scripts/check_backup_health.mjs": checkBackupHealth,
	"monthly-revenue-digest:scripts/monthly_digest.mjs": monthlyDigest,
	"fiscal-z-report:scripts/fiscal_z_report_proposal.mjs": fiscalZReportProposal,
};

function startWorker() {
	let seq = 0;
	const pendingRpc = new Map();

	const rl = readline.createInterface({
		input: process.stdin,
		crlfDelay: Infinity,
	});

	function callHost(method, params) {
		return new Promise((resolve, reject) => {
			seq += 1;
			const id = seq;
			pendingRpc.set(id, { resolve, reject });
			process.stdout.write(
				`${JSON.stringify({ kind: "rpc", id, method, params })}\n`,
			);
		});
	}

	rl.on("line", async (line) => {
		const trimmed = line.trim();
		if (!trimmed) return;
		let msg;
		try {
			msg = JSON.parse(trimmed);
		} catch (err) {
			process.stderr.write(
				`[skillScriptWorker] Malformed JSON IPC message: ${err instanceof Error ? err.message : String(err)}\n`,
			);
			return;
		}

		if (msg.kind === "rpc_result") {
			const waiter = pendingRpc.get(msg.id);
			if (!waiter) return;
			pendingRpc.delete(msg.id);
			if (msg.ok) {
				waiter.resolve(msg.result);
			} else {
				const hostErr = new Error(
					msg.errorMessage || msg.errorCode || "Host RPC failed",
				);
				hostErr.code = msg.errorCode || "ERR_HOST_RPC_FAILED";
				waiter.reject(hostErr);
			}
			return;
		}

		if (msg.kind === "exec") {
			const key = `${msg.skillSlug}:${msg.scriptPath}`;
			const handler = Object.prototype.hasOwnProperty.call(HANDLERS, key)
				? HANDLERS[key]
				: undefined;
			if (!handler) {
				process.stdout.write(
					`${JSON.stringify({
						kind: "done",
						ok: false,
						errorCode: "ERR_UNTRUSTED_SCRIPT",
						errorMessage: `Script '${key}' is not a trusted builtin script`,
					})}\n`,
				);
				process.exit(1);
			}

			const dente = {
				fetch: (url, init = {}) => callHost("fetch", { url, init }),
				querySummary: (summaryKind) => callHost("querySummary", { summaryKind }),
				proposeMutation: (proposal) => callHost("proposeMutation", proposal),
			};

			try {
				const data = await handler(msg.args ?? {}, dente);
				process.stdout.write(
					`${JSON.stringify({ kind: "done", ok: true, result: data })}\n`,
				);
				process.exit(0);
			} catch (err) {
				const errorMessage = err instanceof Error ? err.message : String(err);
				const errorCode =
					err && typeof err === "object" && typeof err.code === "string"
						? err.code
						: "ERR_SCRIPT_EXECUTION";
				process.stdout.write(
					`${JSON.stringify({
						kind: "done",
						ok: false,
						errorCode,
						errorMessage,
					})}\n`,
				);
				process.exit(1);
			}
		}
	});
}

startWorker();
