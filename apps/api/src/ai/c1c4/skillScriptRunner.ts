import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
	C1C4_SCRIPT_TIMEOUT_MS,
	C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
	pruneToolResultToBudget,
	type RunSkillScriptResult,
} from "@dental/shared";
import { desc, eq, sql } from "drizzle-orm";
import { requireSafeKopecksNumber } from "../../core/safeJson.js";
import { withTenantReadCtx, withTenantWriteCtx } from "../../db/rls.js";
import {
	copilotPendingActions,
	drRestoreDrillRuns,
	payments,
} from "../../db/schema.js";
import { toBigIntKopecks } from "../../lib/moneyBigint.js";
import { createApiLogger, safeLogError } from "../../observability/index.js";
import { resolveOperationalVaultSecret } from "../../services/settings/clinicSecretVaultService.js";
import { BUILTIN_SKILL_SCRIPTS_BY_KEY } from "../builtinSkills/builtinSkillBundles.js";
import { maskKeysInText } from "../router/keyPoolManager.js";
import { validateExternalHttpUrl } from "./ssrfEgressGuard.js";
import { markSessionUntrustedTainted } from "./untrustedDataGuard.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WORKER_PATH = path.resolve(__dirname, "skillScriptWorker.mjs");
const SCRIPTS_DIR = path.resolve(__dirname, "../builtinSkills/scripts");
const logger = createApiLogger("c1c4.skillScriptRunner");

export class SkillScriptSecurityError extends Error {
	readonly statusCode: number;
	readonly code: string;
	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "SkillScriptSecurityError";
		this.statusCode = statusCode;
		this.code = code;
	}
}

export interface RunBuiltinSkillScriptInput {
	organizationId: string;
	userId?: string | undefined;
	sessionId?: string | undefined;
	skillSlug: string;
	scriptPath: string;
	args: Record<string, unknown>;
	confirmToken?: string | undefined;
	allowPrivateLanForAllowedHost?: boolean | undefined;
}

function asPlainRecord(val: unknown): Record<string, unknown> {
	if (val !== null && typeof val === "object" && !Array.isArray(val)) {
		const out: Record<string, unknown> = {};
		for (const [k, v] of Object.entries(val)) {
			out[k] = v;
		}
		return out;
	}
	return {};
}

const VAULT_PLACEHOLDER_RE = /\$\{vault:([a-zA-Z0-9._-]+)\}/g;

function extractVaultSecretKeys(input: unknown): string[] {
	const found = new Set<string>();
	const scan = (val: unknown) => {
		if (typeof val === "string") {
			for (const match of val.matchAll(VAULT_PLACEHOLDER_RE)) {
				const key = match[1];
				if (key) found.add(key);
			}
			return;
		}
		if (Array.isArray(val)) {
			for (const item of val) scan(item);
			return;
		}
		if (val && typeof val === "object") {
			for (const child of Object.values(val)) scan(child);
		}
	};
	scan(input);
	return Array.from(found);
}

function substituteVaultPlaceholders(
	rawText: string,
	resolvedMap: ReadonlyMap<string, string>,
): string {
	return rawText.replace(VAULT_PLACEHOLDER_RE, (_full, key: string) => {
		return resolvedMap.get(key) ?? "";
	});
}

function scrubResolvedSecrets(
	text: string,
	resolvedValues: readonly string[],
): string {
	let out = maskKeysInText(text);
	for (const secret of resolvedValues) {
		if (secret.length >= 4) {
			out = out.split(secret).join("[REDACTED_VAULT_SECRET]");
		}
	}
	return out;
}

export function detectHttpResponseCharset(
	contentTypeHeader: string | null | undefined,
	rawBytes: Uint8Array,
): string {
	if (typeof contentTypeHeader === "string" && contentTypeHeader.length > 0) {
		const headerMatch = /charset\s*=\s*["']?([a-zA-Z0-9._-]+)["']?/i.exec(
			contentTypeHeader,
		);
		if (headerMatch?.[1]) {
			return headerMatch[1].trim().toLowerCase();
		}
	}
	const probeLen = Math.min(rawBytes.byteLength, 256);
	let asciiPrefix = "";
	for (let i = 0; i < probeLen; i += 1) {
		const byte = rawBytes[i];
		if (byte === undefined) break;
		asciiPrefix += byte >= 0x20 && byte <= 0x7e ? String.fromCharCode(byte) : " ";
	}
	const xmlDeclMatch = /<\?xml[^>]*encoding\s*=\s*["']([a-zA-Z0-9._-]+)["']/i.exec(
		asciiPrefix,
	);
	if (xmlDeclMatch?.[1]) {
		return xmlDeclMatch[1].trim().toLowerCase();
	}
	return "utf-8";
}

export function decodeHttpResponseText(
	rawBytes: Uint8Array,
	contentTypeHeader?: string | null | undefined,
): { text: string; charset: string } {
	const charset = detectHttpResponseCharset(contentTypeHeader, rawBytes);
	try {
		return {
			text: new TextDecoder(charset).decode(rawBytes),
			charset,
		};
	} catch (err: unknown) {
		logger.warn(
			{ err: safeLogError(err), charset },
			"Unsupported HTTP response charset; falling back to utf-8 decoding",
		);
		return {
			text: new TextDecoder("utf-8").decode(rawBytes),
			charset: "utf-8",
		};
	}
}

export async function killChildProcessTree(pid: number | undefined): Promise<void> {
	if (!pid || pid <= 0) {
		return;
	}
	if (process.platform === "win32") {
		await new Promise<void>((resolve) => {
			const killer = spawn("taskkill", ["/T", "/F", "/PID", String(pid)], {
				shell: false,
				windowsHide: true,
				stdio: "ignore",
			});
			killer.on("exit", () => resolve());
			killer.on("error", () => resolve());
		});
		return;
	}
	try {
		process.kill(pid, "SIGKILL");
	} catch (err: unknown) {
		logger.debug({ err: safeLogError(err), pid }, "Child process already exited during SIGKILL");
	}
}

async function resolveVerifiedScriptDiskHash(
	scriptPath: string,
	expectedSha256: string,
): Promise<void> {
	const fileName = path.basename(scriptPath);
	const absPath = path.resolve(SCRIPTS_DIR, fileName);
	if (!absPath.startsWith(SCRIPTS_DIR)) {
		throw new SkillScriptSecurityError(
			403,
			"ERR_SKILL_PATH_TRAVERSAL",
			"Недопустимый путь к скрипту навыка",
		);
	}
	const content = await fs.readFile(absPath, "utf8");
	const actualSha256 = crypto.createHash("sha256").update(content, "utf8").digest("hex");
	if (actualSha256 !== expectedSha256) {
		throw new SkillScriptSecurityError(
			403,
			"ERR_SKILL_SCRIPT_HASH_MISMATCH",
			`Контрольная сумма встроенного скрипта '${fileName}' не совпадает с эталоном`,
		);
	}
}

export async function runBuiltinSkillScript(
	input: RunBuiltinSkillScriptInput,
): Promise<RunSkillScriptResult> {
	const startedAt = Date.now();
	const key = `${input.skillSlug}:${input.scriptPath}`;
	const spec = BUILTIN_SKILL_SCRIPTS_BY_KEY.get(key);
	if (!spec) {
		throw new SkillScriptSecurityError(
			403,
			"ERR_SKILL_SCRIPT_UNTRUSTED",
			"Исполнение разрешено только для проверенных встроенных скриптов платформы",
		);
	}

	if (spec.requiresConfirmation && !input.confirmToken) {
		return {
			ok: false,
			skillSlug: input.skillSlug,
			scriptPath: input.scriptPath,
			exitCode: 0,
			durationMs: Date.now() - startedAt,
			stdoutPruned:
				"Для выполнения этого скрипта требуется явное подтверждение администратора.",
			resultData: null,
			proposedMutation: {
				actionType: "confirm_skill_script",
				summaryRu: `Подтвердить выполнение скрипта ${input.skillSlug}`,
				payload: { skillSlug: input.skillSlug, scriptPath: input.scriptPath },
			},
			errorCode: "CONFIRMATION_REQUIRED",
			errorMessage: "Требуется подтверждение перед выполнением скрипта",
		};
	}

	await resolveVerifiedScriptDiskHash(spec.scriptPath, spec.sha256);

	const resolvedSecretValues: string[] = [];
	let proposedMutation: RunSkillScriptResult["proposedMutation"] = null;

	const handleHostRpc = async (
		method: string,
		params: Record<string, unknown>,
	): Promise<unknown> => {
		if (method === "querySummary") {
			const summaryKind =
				typeof params["summaryKind"] === "string" ? params["summaryKind"] : "";
			if (summaryKind === "backup_health") {
				const drills = await withTenantReadCtx(input.organizationId, async (tx) =>
					tx
						.select({
							id: drRestoreDrillRuns.id,
							status: drRestoreDrillRuns.status,
							executedAt: drRestoreDrillRuns.executedAt,
							schemaParityVerified: drRestoreDrillRuns.schemaParityVerified,
						})
						.from(drRestoreDrillRuns)
						.where(eq(drRestoreDrillRuns.organizationId, input.organizationId))
						.orderBy(desc(drRestoreDrillRuns.executedAt))
						.limit(5),
				);
				return { drillsCount: drills.length, drills };
			}
			if (summaryKind === "revenue_digest") {
				const [row] = await withTenantReadCtx(input.organizationId, async (tx) =>
					tx
						.select({
							totalCount: sql<number>`count(*)::int`,
							totalKopecks: sql<number>`coalesce(sum(${payments.amountKopecks}), 0)::bigint`,
						})
						.from(payments)
						.where(eq(payments.organizationId, input.organizationId)),
				);
				const rawTotalKopecks = row?.totalKopecks;
				const totalKopecksBig =
					rawTotalKopecks === null || rawTotalKopecks === undefined
						? 0n
						: toBigIntKopecks(rawTotalKopecks);
				return {
					paymentsCount: row?.totalCount ?? 0,
					totalRevenueKopecks: requireSafeKopecksNumber(
						totalKopecksBig,
						"totalRevenueKopecks",
					),
				};
			}
			throw new SkillScriptSecurityError(
				400,
				"ERR_UNKNOWN_SUMMARY_KIND",
				"Неизвестный тип сводки",
			);
		}

		if (method === "proposeMutation") {
			const actionType =
				typeof params["actionType"] === "string"
					? params["actionType"]
					: "skill_proposed_mutation";
			const summaryRu =
				typeof params["summaryRu"] === "string"
					? params["summaryRu"]
					: "Предложено действие скрипта";
			const pendingId = crypto.randomUUID();
			await withTenantWriteCtx(input.organizationId, async (tx) =>
				tx.insert(copilotPendingActions).values({
					id: pendingId,
					sessionId: input.sessionId ?? crypto.randomUUID(),
					organizationId: input.organizationId,
					userId: input.userId ?? null,
					toolName: `skill:${input.skillSlug}`,
					arguments:
						params["payload"] && typeof params["payload"] === "object"
							? params["payload"]
							: {},
					status: "pending",
					expiresAt: new Date(Date.now() + 15 * 60_000),
				}),
			);
			proposedMutation = {
				actionType,
				summaryRu,
				payload: params["payload"] ?? {},
				pendingActionId: pendingId,
			};
			return { pendingActionId: pendingId, status: "pending_confirmation" };
		}

		if (method === "fetch") {
			const rawUrl = typeof params["url"] === "string" ? params["url"] : "";
			const initObj = asPlainRecord(params["init"]);
			const secretKeys = extractVaultSecretKeys([rawUrl, initObj]);
			const resolvedMap = new Map<string, string>();
			const unionAllowedHosts: string[] = [];

			const prelimParsed = (() => {
				try {
					return new URL(rawUrl.trim());
				} catch (err: unknown) {
					logger.debug(
						{ err: safeLogError(err), skillSlug: input.skillSlug },
						"Rejected invalid preliminary URL in skill script fetch",
					);
					return null;
				}
			})();
			const targetHostname = prelimParsed
				? prelimParsed.hostname.trim().toLowerCase()
				: "";

			for (const secretKey of secretKeys) {
				const resolved = await resolveOperationalVaultSecret(
					input.organizationId,
					secretKey,
				);
				if (!resolved) {
					throw new SkillScriptSecurityError(
						403,
						"ERR_VAULT_SECRET_NOT_FOUND",
						`Секрет '${secretKey}' не найден в сейфе клиники`,
					);
				}
				const allowedHosts = resolved.allowedEgressHosts.map((h) =>
					h.trim().toLowerCase(),
				);
				if (allowedHosts.length === 0 || !allowedHosts.includes(targetHostname)) {
					throw new SkillScriptSecurityError(
						403,
						"ERR_VAULT_HOST_MISMATCH",
						`Домен '${targetHostname}' не входит в список разрешённых хостов (allowed_egress_hosts) для секрета '${secretKey}'`,
					);
				}
				resolvedMap.set(secretKey, resolved.plaintext);
				resolvedSecretValues.push(resolved.plaintext);
				for (const h of allowedHosts) {
					if (!unionAllowedHosts.includes(h)) unionAllowedHosts.push(h);
				}
			}

			const urlCheck = await validateExternalHttpUrl(rawUrl, {
				allowPrivateLan: input.allowPrivateLanForAllowedHost,
				explicitAllowedHosts: unionAllowedHosts,
			});
			if (!urlCheck.valid || !urlCheck.normalizedUrl) {
				throw new SkillScriptSecurityError(
					403,
					"ERR_SSRF_BLOCKED",
					urlCheck.error ?? "Запрос заблокирован политикой SSRF",
				);
			}

			const finalUrl = substituteVaultPlaceholders(
				urlCheck.normalizedUrl,
				resolvedMap,
			);
			const headers = new Headers();
			const rawHeaders = initObj["headers"];
			if (rawHeaders && typeof rawHeaders === "object" && !Array.isArray(rawHeaders)) {
				for (const [k, v] of Object.entries(rawHeaders)) {
					if (typeof v === "string") {
						headers.set(k, substituteVaultPlaceholders(v, resolvedMap));
					}
				}
			}
			const httpMethod =
				typeof initObj["method"] === "string"
					? initObj["method"].toUpperCase()
					: "GET";
			const rawBody =
				typeof initObj["body"] === "string"
					? substituteVaultPlaceholders(initObj["body"], resolvedMap)
					: undefined;

			const abortController = new AbortController();
			const fetchTimer = setTimeout(() => {
				abortController.abort();
			}, 12_000);
			fetchTimer.unref();

			try {
				const response = await fetch(finalUrl, {
					method: httpMethod,
					headers,
					...(rawBody !== undefined ? { body: rawBody } : {}),
					redirect: "manual",
					signal: abortController.signal,
				});

				if (
					secretKeys.length > 0 &&
					response.status >= 300 &&
					response.status < 400
				) {
					throw new SkillScriptSecurityError(
						403,
						"ERR_VAULT_REDIRECT_BLOCKED",
						`HTTP редирект (${response.status}) заблокирован при передаче секрета из сейфа`,
					);
				}

				const contentType = response.headers.get("content-type") ?? "";
				const rawBytes = new Uint8Array(await response.arrayBuffer());
				const decoded = decodeHttpResponseText(rawBytes, contentType);
				const scrubbedText = scrubResolvedSecrets(
					decoded.text,
					resolvedSecretValues,
				);
				markSessionUntrustedTainted(
					input.sessionId,
					`skill_script:${input.skillSlug}`,
				);

				let parsedJson: unknown = null;
				const isXmlContent = /xml|html/i.test(contentType) || scrubbedText.trimStart().startsWith("<");
				if (!isXmlContent) {
					try {
						parsedJson = JSON.parse(scrubbedText);
					} catch (err: unknown) {
						logger.debug(
							{ err: safeLogError(err), skillSlug: input.skillSlug },
							"Skill fetch response body is not JSON; falling back to text",
						);
						parsedJson = null;
					}
				}
				return {
					ok: response.ok,
					status: response.status,
					contentType,
					charset: decoded.charset,
					text: scrubbedText,
					json: parsedJson,
				};
			} finally {
				clearTimeout(fetchTimer);
			}
		}

		throw new SkillScriptSecurityError(
			400,
			"ERR_UNKNOWN_SCRIPT_RPC",
			`Неподдерживаемый вызов скрипта: ${method}`,
		);
	};

	const child = spawn(
		process.execPath,
		["--max-old-space-size=256", WORKER_PATH],
		{
			shell: false,
			windowsHide: true,
			stdio: ["pipe", "pipe", "pipe"],
			env: {
				PATH: process.env.PATH ?? "",
				SystemRoot: process.env.SystemRoot ?? "",
			},
		},
	);

	return new Promise<RunSkillScriptResult>((resolve) => {
		let settled = false;
		let stderrBuf = "";
		const finish = async (res: RunSkillScriptResult) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeoutHandle);
			if (!child.killed) {
				await killChildProcessTree(child.pid);
			}
			resolve(res);
		};

		const timeoutHandle = setTimeout(() => {
			void finish({
				ok: false,
				skillSlug: input.skillSlug,
				scriptPath: input.scriptPath,
				exitCode: 124,
				durationMs: Date.now() - startedAt,
				stdoutPruned: "Превышен таймаут выполнения скрипта (20 с).",
				resultData: null,
				proposedMutation,
				errorCode: "ERR_SCRIPT_TIMEOUT",
				errorMessage: "Превышен таймаут выполнения скрипта",
			});
		}, C1C4_SCRIPT_TIMEOUT_MS);
		timeoutHandle.unref();

		child.stderr.on("data", (chunk: Buffer) => {
			if (stderrBuf.length < 4096) {
				stderrBuf += chunk.toString("utf8");
			}
		});

		const rl = readline.createInterface({
			input: child.stdout,
			crlfDelay: Infinity,
		});

		rl.on("line", (line) => {
			const trimmed = line.trim();
			if (!trimmed) return;
			let msg: Record<string, unknown>;
			try {
				const parsed: unknown = JSON.parse(trimmed);
				if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return;
				msg = asPlainRecord(parsed);
			} catch (err: unknown) {
				logger.debug(
					{ err: safeLogError(err), skillSlug: input.skillSlug },
					"Ignoring non-JSON line from skill worker stdout",
				);
				return;
			}

			if (msg["kind"] === "rpc") {
				const rpcId = msg["id"];
				const method = typeof msg["method"] === "string" ? msg["method"] : "";
				const params = asPlainRecord(msg["params"]);
				void handleHostRpc(method, params)
					.then((result) => {
						if (!child.stdin.destroyed) {
							child.stdin.write(
								`${JSON.stringify({ kind: "rpc_result", id: rpcId, ok: true, result })}\n`,
							);
						}
					})
					.catch((err: unknown) => {
						const errorMessage = scrubResolvedSecrets(
							err instanceof Error ? err.message : String(err),
							resolvedSecretValues,
						);
						const errorCode =
							err instanceof SkillScriptSecurityError
								? err.code
								: "ERR_HOST_RPC_FAILED";
						if (!child.stdin.destroyed) {
							child.stdin.write(
								`${JSON.stringify({
									kind: "rpc_result",
									id: rpcId,
									ok: false,
									errorCode,
									errorMessage,
								})}\n`,
							);
						}
					});
				return;
			}

			if (msg["kind"] === "done") {
				const ok = msg["ok"] === true;
				const rawResult = msg["result"] ?? null;
				const scrubbedJson = scrubResolvedSecrets(
					JSON.stringify(rawResult),
					resolvedSecretValues,
				);
				let safeData: unknown = null;
				try {
					safeData = JSON.parse(scrubbedJson);
				} catch (err: unknown) {
					logger.warn(
						{ err: safeLogError(err), skillSlug: input.skillSlug },
						"Failed to re-parse scrubbed skill JSON output; returning raw scrubbed string",
					);
					safeData = scrubbedJson;
				}
				const pruned = pruneToolResultToBudget(
					safeData,
					C1C4_SEMANTIC_PRUNER_MAX_TOKENS,
				);
				void finish({
					ok,
					skillSlug: input.skillSlug,
					scriptPath: input.scriptPath,
					exitCode: ok ? 0 : 1,
					durationMs: Date.now() - startedAt,
					stdoutPruned: pruned.prunedText,
					resultData: safeData,
					proposedMutation,
					...(ok
						? {}
						: {
								errorCode:
									typeof msg["errorCode"] === "string"
										? msg["errorCode"]
										: "ERR_SCRIPT_EXECUTION",
								errorMessage:
									typeof msg["errorMessage"] === "string"
										? scrubResolvedSecrets(
												msg["errorMessage"],
												resolvedSecretValues,
											)
										: "Ошибка выполнения скрипта",
							}),
				});
			}
		});

		child.on("exit", (code) => {
			if (!settled) {
				void finish({
					ok: false,
					skillSlug: input.skillSlug,
					scriptPath: input.scriptPath,
					exitCode: code ?? 1,
					durationMs: Date.now() - startedAt,
					stdoutPruned: scrubResolvedSecrets(
						stderrBuf || "Дочерний процесс скрипта завершился аварийно.",
						resolvedSecretValues,
					).slice(0, 1200),
					resultData: null,
					proposedMutation,
					errorCode: "ERR_SCRIPT_EXITED",
					errorMessage: stderrBuf
						? scrubResolvedSecrets(stderrBuf, resolvedSecretValues).slice(0, 400)
						: `Код завершения: ${String(code ?? 1)}`,
				});
			}
		});

		child.stdin.write(
			`${JSON.stringify({
				kind: "exec",
				skillSlug: input.skillSlug,
				scriptPath: input.scriptPath,
				args: input.args,
			})}\n`,
		);
	});
}
