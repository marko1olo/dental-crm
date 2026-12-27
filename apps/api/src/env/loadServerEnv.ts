import { existsSync, readFileSync } from "node:fs";
import * as path from "node:path";
import { parse as parseDotEnvFile } from "dotenv";

const loadedEnvFiles: string[] = [];

const mergeableKeyListEnvNames = new Set([
	"GEMINI_API_KEYS",
	"GROQ_API_KEYS",
	"OPENAI_API_KEYS",
	"DEEPGRAM_API_KEYS",
	"ASSEMBLYAI_API_KEYS",
	"CLOUDFLARE_API_TOKENS",
	"AZURE_SPEECH_KEYS",
	"GOOGLE_API_KEYS",
	"MODULAR_API_KEYS",
	"MODULAR_CLOUD_API_KEYS",
	"CLOPTIMA_API_KEYS",
	"CLOPTIMA_AI_TOKENS",
	"DL_NEW_API_KEYS",
	"KEENABLE_API_KEYS",
	"AGENTROUTER_API_KEYS",
	"HUGGINGFACE_API_TOKENS",
	"HF_TOKENS",
]);

function splitEnvFileList(value: string | undefined): string[] {
	if (!value?.trim()) return [];
	return value
		.split(/[;,]/)
		.map((item) => item.trim())
		.filter(Boolean);
}

function normalizeEnvPath(filePath: string): string {
	return path.resolve(filePath.replace(/^["']|["']$/g, ""));
}

function splitEnvList(value: string | undefined): string[] {
	if (!value?.trim()) return [];
	return value
		.split(/[\n\r,;]+/)
		.map((item) => item.trim())
		.filter(Boolean);
}

function mergeEnvList(existing: string | undefined, incoming: string): string {
	const seen = new Set<string>();
	const values = [...splitEnvList(existing), ...splitEnvList(incoming)].filter(
		(item) => {
			if (seen.has(item)) return false;
			seen.add(item);
			return true;
		},
	);
	return values.join(",");
}

const BLOCKED_IN_ISOLATED_ENV_PATTERN =
	/^(GEMINI_|GOOGLE_|GROQ_|OPENAI_|ANTHROPIC_|OPENROUTER_|DEEPSEEK_|MODULAR_|CLOPTIMA_|DL_NEW_|KEENABLE_|TAVILY_|AGENTROUTER_|YANDEX_|GIGACHAT_|SALUTESPEECH_|SBER_|DEEPGRAM_|ASSEMBLYAI_|CLOUDFLARE_|AZURE_SPEECH_|HUGGINGFACE_|HF_|YOOKASSA_|DADATA_|DENTAL_DADATA_API_KEY|DENTAL_SPEECH_POLISH_API_KEY|DENTAL_LOCAL_WHISPER_API_KEY|DENTAL_VOSK_API_KEY|WABA_|TELEGRAM_|SMS_|DENTE_SMS_|DENTE_TELEGRAM_)/i;

export interface ServerEnvPolicy {
	readonly isolateProviderKeys?: (() => boolean) | boolean | undefined;
	readonly includeTestEnvCandidates?: boolean | undefined;
}

export interface LoadServerEnvOptions extends ServerEnvPolicy {
	readonly cwd?: string | undefined;
}

let activeServerEnvPolicy: ServerEnvPolicy = {
	isolateProviderKeys: false,
	includeTestEnvCandidates: false,
};

/**
 * Явная DI-точка настройки политики загрузки `.env` (вызывается тест-харнессом
 * без неявного анализа `NODE_ENV === "test"` в прод-коде).
 */
export function configureServerEnvLoader(policy: ServerEnvPolicy): void {
	activeServerEnvPolicy = {
		...activeServerEnvPolicy,
		...policy,
	};
}

function shouldIsolateProviderKeys(options?: LoadServerEnvOptions): boolean {
	if (process.env.DENTE_ALLOW_TEST_ENV_FILES === "1") return false;
	const candidate =
		options?.isolateProviderKeys !== undefined
			? options.isolateProviderKeys
			: activeServerEnvPolicy.isolateProviderKeys;
	return typeof candidate === "function" ? candidate() : Boolean(candidate);
}

export function isServerProviderKeyIsolationEnabled(): boolean {
	return shouldIsolateProviderKeys();
}

function applyParsedEnv(
	parsed: Record<string, string>,
	options?: LoadServerEnvOptions,
): void {
	const isIsolated = shouldIsolateProviderKeys(options);

	for (const [name, value] of Object.entries(parsed)) {
		if (isIsolated && BLOCKED_IN_ISOLATED_ENV_PATTERN.test(name)) {
			continue;
		}

		if (mergeableKeyListEnvNames.has(name)) {
			const mergedValue = mergeEnvList(process.env[name], value);
			if (mergedValue) process.env[name] = mergedValue;
			continue;
		}

		if (process.env[name] === undefined) {
			process.env[name] = value;
		}
	}
}

function baseEnvFiles(options?: LoadServerEnvOptions): string[] {
	const cwd = options?.cwd ?? process.cwd();
	const includeTestCandidates =
		options?.includeTestEnvCandidates ??
		activeServerEnvPolicy.includeTestEnvCandidates ??
		false;

	if (includeTestCandidates) {
		const testCandidates = [
			path.resolve(cwd, ".env.test"),
			path.resolve(cwd, "..", "..", ".env.test"),
		];
		if (process.env.DENTE_ALLOW_TEST_ENV_FILES === "1") {
			testCandidates.push(
				path.resolve(cwd, ".env.local"),
				path.resolve(cwd, ".env"),
			);
		} else {
			testCandidates.push(
				path.resolve(cwd, ".env.local"),
				path.resolve(cwd, ".env"),
				path.resolve(cwd, "..", ".env.local"),
				path.resolve(cwd, "..", ".env"),
				path.resolve(cwd, "..", "..", ".env.local"),
				path.resolve(cwd, "..", "..", ".env"),
			);
		}
		return testCandidates;
	}
	return [
		path.resolve(cwd, ".env.local"),
		path.resolve(cwd, ".env"),
		path.resolve(cwd, "..", ".env.local"),
		path.resolve(cwd, "..", ".env"),
		path.resolve(cwd, "..", "..", ".env.local"),
		path.resolve(cwd, "..", "..", ".env"),
	];
}

function explicitEnvFiles(): string[] {
	return [
		process.env.DENTAL_ENV_FILE,
		process.env.DENTAL_SPEECH_ENV_FILE,
		...splitEnvFileList(process.env.DENTAL_EXTRA_ENV_FILES),
	]
		.filter((item): item is string => Boolean(item?.trim()))
		.map(normalizeEnvPath);
}

function appendUnseenEnvFiles(
	queue: string[],
	seen: Set<string>,
	candidates: string[],
): void {
	for (const filePath of candidates) {
		if (!seen.has(filePath) && !queue.includes(filePath)) queue.push(filePath);
	}
}

export function loadAdditionalServerEnv(options?: LoadServerEnvOptions): string[] {
	const seen = new Set<string>();
	const queue = [...baseEnvFiles(options), ...explicitEnvFiles()];

	for (let index = 0; index < queue.length; index += 1) {
		const filePath = queue[index];
		if (!filePath || seen.has(filePath)) continue;
		seen.add(filePath);
		if (!existsSync(filePath)) continue;
		try {
			applyParsedEnv(parseDotEnvFile(readFileSync(filePath)), options);
			loadedEnvFiles.push(filePath);
			appendUnseenEnvFiles(queue, seen, explicitEnvFiles());
		} catch (error) {
			// Keep startup non-blocking: a broken optional env import must not stop local development.
			process.stderr.write(
				`${JSON.stringify({
					level: "warn",
					module: "env",
					message: `[env] Failed to load optional env file ${filePath}`,
					error: error instanceof Error ? error.message : String(error),
				})}\n`,
			);
		}
	}
	return getLoadedServerEnvFiles();
}

export function getLoadedServerEnvFiles(): string[] {
	return Array.from(new Set(loadedEnvFiles));
}
