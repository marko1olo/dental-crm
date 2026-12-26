import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { parse as parseDotEnvFile } from "dotenv";

export const LOCAL_AI_ENV_RELATIVE_PATH = path.join("local-secrets", "ai.env");

export type LocalAiEnvSkipReason =
	| "production_guard"
	| "disabled_by_env"
	| "isolated_test_env"
	| "file_not_found"
	| "read_error";

export interface LoadLocalAiEnvOptions {
	readonly cwd?: string | undefined;
	readonly filePath?: string | undefined;
	readonly env?: NodeJS.ProcessEnv | Record<string, string | undefined> | undefined;
	readonly nodeEnv?: string | undefined;
	readonly allowInProduction?: boolean | undefined;
	readonly isolateProviderKeys?: boolean | (() => boolean) | undefined;
	readonly onWarning?: ((entry: {
		readonly level: "warn";
		readonly module: "env";
		readonly message: string;
		readonly filePath: string;
		readonly error: string;
	}) => void) | undefined;
}

export interface LoadLocalAiEnvResult {
	readonly loaded: boolean;
	readonly filePath: string | null;
	readonly loadedKeyNames: readonly string[];
	readonly skippedExistingKeyNames: readonly string[];
	readonly skippedReason?: LocalAiEnvSkipReason | undefined;
}

function candidateLocalAiEnvPaths(options?: LoadLocalAiEnvOptions): string[] {
	if (options?.filePath && options.filePath.trim().length > 0) {
		return [path.resolve(options.filePath.trim())];
	}
	const cwd = options?.cwd ?? process.cwd();
	return [
		path.resolve(cwd, LOCAL_AI_ENV_RELATIVE_PATH),
		path.resolve(cwd, "..", LOCAL_AI_ENV_RELATIVE_PATH),
		path.resolve(cwd, "..", "..", LOCAL_AI_ENV_RELATIVE_PATH),
	];
}

function resolveBooleanOption(value: boolean | (() => boolean) | undefined): boolean {
	if (typeof value === "function") return value();
	return Boolean(value);
}

/**
 * Strips matching single or double quotes around a value (if any) without mutating inner content.
 * `dotenv.parse` already handles standard quoting; this guards any residual edge cases.
 */
function stripOuterQuotes(raw: string): string {
	const trimmed = raw.trim();
	if (
		trimmed.length >= 2 &&
		((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
			(trimmed.startsWith("'") && trimmed.endsWith("'")))
	) {
		return trimmed.slice(1, -1);
	}
	return trimmed;
}

function emitWarning(
	entry: {
		readonly level: "warn";
		readonly module: "env";
		readonly message: string;
		readonly filePath: string;
		readonly error: string;
	},
	onWarning?: LoadLocalAiEnvOptions["onWarning"],
): void {
	if (onWarning) {
		onWarning(entry);
		return;
	}
	process.stderr.write(`${JSON.stringify(entry)}\n`);
}

/**
 * Safe dev opt-in loader for gitignored `local-secrets/ai.env`.
 *
 * Security invariants:
 * - In `NODE_ENV === "production"`, disabled unless `DENTE_LOAD_LOCAL_AI_ENV=1` (or explicit DI `allowInProduction: true`).
 * - Can be disabled in any environment via `DENTE_LOAD_LOCAL_AI_ENV=0|false|off`.
 * - Respects `isolateProviderKeys` so isolated test runners never pull real provider credentials.
 * - NEVER overwrites an already-defined key in `process.env` (even if set to `""`).
 * - NEVER logs or returns raw env values — only key names and sanitized error messages.
 */
export function loadLocalAiEnv(options?: LoadLocalAiEnvOptions): LoadLocalAiEnvResult {
	const targetEnv = options?.env ?? process.env;
	const optFlag = (targetEnv.DENTE_LOAD_LOCAL_AI_ENV ?? "").trim().toLowerCase();

	if (optFlag === "0" || optFlag === "false" || optFlag === "off") {
		return {
			loaded: false,
			filePath: null,
			loadedKeyNames: [],
			skippedExistingKeyNames: [],
			skippedReason: "disabled_by_env",
		};
	}

	if (resolveBooleanOption(options?.isolateProviderKeys)) {
		return {
			loaded: false,
			filePath: null,
			loadedKeyNames: [],
			skippedExistingKeyNames: [],
			skippedReason: "isolated_test_env",
		};
	}

	const effectiveNodeEnv = (options?.nodeEnv ?? targetEnv.NODE_ENV ?? "").trim().toLowerCase();
	const explicitProdOptIn = options?.allowInProduction === true || optFlag === "1";
	if (effectiveNodeEnv === "production" && !explicitProdOptIn) {
		return {
			loaded: false,
			filePath: null,
			loadedKeyNames: [],
			skippedExistingKeyNames: [],
			skippedReason: "production_guard",
		};
	}

	const resolvedPath = candidateLocalAiEnvPaths(options).find((p) => existsSync(p)) ?? null;
	if (!resolvedPath) {
		return {
			loaded: false,
			filePath: null,
			loadedKeyNames: [],
			skippedExistingKeyNames: [],
			skippedReason: "file_not_found",
		};
	}

	let parsed: Record<string, string>;
	try {
		const rawBuffer = readFileSync(resolvedPath);
		parsed = parseDotEnvFile(rawBuffer);
	} catch (error: unknown) {
		const safeMessage =
			error instanceof Error
				? error.message.slice(0, 200)
				: String(error).slice(0, 200);
		emitWarning(
			{
				level: "warn",
				module: "env",
				message: `[env] Failed to load local AI env file ${resolvedPath}`,
				filePath: resolvedPath,
				error: safeMessage,
			},
			options?.onWarning,
		);
		return {
			loaded: false,
			filePath: resolvedPath,
			loadedKeyNames: [],
			skippedExistingKeyNames: [],
			skippedReason: "read_error",
		};
	}

	const loadedKeyNames: string[] = [];
	const skippedExistingKeyNames: string[] = [];

	for (const [rawKey, rawValue] of Object.entries(parsed)) {
		const key = rawKey.trim();
		if (!key) continue;
		if (Object.prototype.hasOwnProperty.call(targetEnv, key) && targetEnv[key] !== undefined) {
			skippedExistingKeyNames.push(key);
			continue;
		}
		targetEnv[key] = stripOuterQuotes(rawValue);
		loadedKeyNames.push(key);
	}

	return {
		loaded: true,
		filePath: resolvedPath,
		loadedKeyNames,
		skippedExistingKeyNames,
	};
}
