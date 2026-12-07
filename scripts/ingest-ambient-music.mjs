#!/usr/bin/env node

/**
 * scripts/ingest-ambient-music.mjs
 *
 * CLI pipeline for ingesting, trimming silence, normalizing (-18.0 LUFS),
 * and transcoding royalty-free / clinic ambient tracks into Opus (.ogg) + AAC (.m4a)
 * inside `apps/api/data/ambient-music-packs/` without bloating `apps/web/public/` or APK.
 */

import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const SUPPORTED_AUDIO_EXTENSIONS = new Set([".mp3", ".wav", ".flac", ".ogg", ".m4a"]);

export const VALID_MOOD_CODES = new Set([
	"morning_light",
	"calm_focus",
	"lounge_jazz",
	"ambient_spa",
	"pediatric_soft",
	"custom",
]);

export const VALID_LICENSE_KINDS = new Set([
	"google_lyria_commercial_free",
	"cc0",
	"proprietary_cleared",
	"clinic_custom",
]);

export const TARGET_LUFS = -18;
export const DEFAULT_MIN_DURATION_SEC = 30;
export const DEFAULT_MAX_DURATION_SEC = 600;
const SILENCE_TRIM_FILTER =
	"silenceremove=start_periods=1:start_silence=0.05:start_threshold=-55dB,areverse,silenceremove=start_periods=1:start_silence=0.05:start_threshold=-55dB,areverse";

export function printUsage() {
	console.log(`Usage: node scripts/ingest-ambient-music.mjs --input <dir> [options]

Options:
  --input <dir>          Source directory with .mp3/.wav/.flac/.ogg/.m4a files (required)
  --out <dir>            Output pack directory (default: apps/api/data/ambient-music-packs)
  --mood <mood>          Force mood (${Array.from(VALID_MOOD_CODES).join(" | ")})
  --license <kind>       License kind (${Array.from(VALID_LICENSE_KINDS).join(" | ")})
  --artist <label>       Artist label (default: DENTE Ambient)
  --min-duration <sec>   Minimum duration in seconds (default: ${DEFAULT_MIN_DURATION_SEC})
  --max-duration <sec>   Maximum duration in seconds (default: ${DEFAULT_MAX_DURATION_SEC})
  --dry-run              Validate and plan without encoding or writing manifest.json
  --help                 Show this help
`);
}

export function parseCliArgs(argv) {
	const result = {
		inputDir: "",
		outDir: path.resolve("apps/api/data/ambient-music-packs"),
		mood: null,
		license: "google_lyria_commercial_free",
		artistLabel: "DENTE Ambient",
		minDurationSec: DEFAULT_MIN_DURATION_SEC,
		maxDurationSec: DEFAULT_MAX_DURATION_SEC,
		dryRun: false,
		help: false,
	};

	for (let i = 0; i < argv.length; i += 1) {
		const arg = argv[i];
		if (!arg) continue;
		if (arg === "--help" || arg === "-h") {
			result.help = true;
			continue;
		}
		if (arg === "--dry-run") {
			result.dryRun = true;
			continue;
		}
		const nextVal = argv[i + 1];
		if (arg === "--input") {
			if (!nextVal || nextVal.startsWith("--")) throw new Error("--input requires a directory path");
			result.inputDir = path.resolve(nextVal);
			i += 1;
		} else if (arg === "--out") {
			if (!nextVal || nextVal.startsWith("--")) throw new Error("--out requires a directory path");
			result.outDir = path.resolve(nextVal);
			i += 1;
		} else if (arg === "--mood") {
			if (!nextVal || !VALID_MOOD_CODES.has(nextVal)) {
				throw new Error(`Invalid --mood "${nextVal ?? ""}". Allowed: ${Array.from(VALID_MOOD_CODES).join(", ")}`);
			}
			result.mood = nextVal;
			i += 1;
		} else if (arg === "--license") {
			if (!nextVal || !VALID_LICENSE_KINDS.has(nextVal)) {
				throw new Error(
					`Invalid --license "${nextVal ?? ""}". Allowed: ${Array.from(VALID_LICENSE_KINDS).join(", ")}`,
				);
			}
			result.license = nextVal;
			i += 1;
		} else if (arg === "--artist") {
			if (!nextVal || !nextVal.trim()) throw new Error("--artist requires a non-empty string");
			result.artistLabel = nextVal.trim();
			i += 1;
		} else if (arg === "--min-duration") {
			const parsed = Number(nextVal);
			if (!Number.isFinite(parsed) || parsed <= 0) {
				throw new Error(`Invalid --min-duration "${nextVal ?? ""}"`);
			}
			result.minDurationSec = parsed;
			i += 1;
		} else if (arg === "--max-duration") {
			const parsed = Number(nextVal);
			if (!Number.isFinite(parsed) || parsed <= 0) {
				throw new Error(`Invalid --max-duration "${nextVal ?? ""}"`);
			}
			result.maxDurationSec = parsed;
			i += 1;
		} else {
			throw new Error(`Unknown CLI option: ${arg}`);
		}
	}

	if (result.minDurationSec > result.maxDurationSec) {
		throw new Error("--min-duration cannot exceed --max-duration");
	}
	return result;
}

export function sanitizeTrackId(fileName) {
	const base = fileName.replace(/\.[a-z0-9]+$/i, "");
	const cleaned = base
		.toLowerCase()
		.replace(/[^a-z0-9_-]+/g, "_")
		.replace(/_+/g, "_")
		.replace(/^[_-]+|[_-]+$/g, "")
		.slice(0, 96);
	return cleaned || "ambient_track";
}

export function formatTrackTitle(fileName) {
	const base = fileName.replace(/\.[a-z0-9]+$/i, "").replace(/[_-]+/g, " ").trim();
	if (!base) return "Ambient Track";
	return base.charAt(0).toUpperCase() + base.slice(1);
}

export function inferMoodFromFilename(fileName) {
	const lower = fileName.toLowerCase();
	if (lower.includes("morning") || lower.includes("sunrise") || lower.includes("dawn")) {
		return "morning_light";
	}
	if (lower.includes("jazz") || lower.includes("lounge") || lower.includes("bossa")) {
		return "lounge_jazz";
	}
	if (lower.includes("spa") || lower.includes("water") || lower.includes("zen") || lower.includes("ambient")) {
		return "ambient_spa";
	}
	if (lower.includes("child") || lower.includes("pediatric") || lower.includes("kids") || lower.includes("lullaby")) {
		return "pediatric_soft";
	}
	return "calm_focus";
}

export function parseLoudnormStats(stderrText) {
	const startIdx = stderrText.lastIndexOf("{");
	const endIdx = stderrText.lastIndexOf("}");
	if (startIdx === -1 || endIdx === -1 || endIdx <= startIdx) {
		return null;
	}
	const slice = stderrText.slice(startIdx, endIdx + 1);
	let parsed;
	try {
		parsed = JSON.parse(slice);
	} catch {
		return null;
	}
	const keys = ["input_i", "input_tp", "input_lra", "input_thresh", "target_offset"];
	for (const key of keys) {
		const raw = parsed[key];
		const num = Number(raw);
		if (typeof raw !== "string" && typeof raw !== "number") return null;
		if (!Number.isFinite(num)) return null;
	}
	return {
		inputI: String(parsed.input_i),
		inputTp: String(parsed.input_tp),
		inputLra: String(parsed.input_lra),
		inputThresh: String(parsed.input_thresh),
		targetOffset: String(parsed.target_offset),
		outputI: Number.isFinite(Number(parsed.output_i)) ? Number(parsed.output_i) : TARGET_LUFS,
	};
}

export async function computeFileSha256(filePath) {
	return await new Promise((resolveHash, rejectHash) => {
		const hash = createHash("sha256");
		const stream = createReadStream(filePath, { highWaterMark: 64 * 1024 });
		stream.on("data", (chunk) => hash.update(chunk));
		stream.on("error", (err) => rejectHash(err));
		stream.on("end", () => resolveHash(hash.digest("hex")));
	});
}

export async function defaultExecRunner(command, args) {
	return await execFileAsync(command, args, {
		maxBuffer: 10 * 1024 * 1024,
		windowsHide: true,
	});
}

export async function checkToolAvailable(command, execRunner = defaultExecRunner) {
	try {
		const res = await execRunner(command, ["-version"]);
		const output = `${String(res?.stdout ?? "")}${String(res?.stderr ?? "")}`.trim();
		return output.length > 0;
	} catch (err) {
		const code = err && typeof err === "object" && "code" in err ? err.code : undefined;
		if (code === "ENOENT" || typeof code === "number") return false;
		throw err;
	}
}

export async function probeDurationSeconds(filePath, execRunner = defaultExecRunner) {
	const { stdout } = await execRunner("ffprobe", [
		"-v",
		"error",
		"-show_entries",
		"format=duration",
		"-of",
		"default=noprint_wrappers=1:nokey=1",
		filePath,
	]);
	const duration = Number.parseFloat(String(stdout).trim());
	if (!Number.isFinite(duration) || duration <= 0) {
		throw new Error(`Invalid duration from ffprobe for ${filePath}: "${String(stdout).trim()}"`);
	}
	return Number(duration.toFixed(2));
}

export async function scanInputAudioFiles(inputDir) {
	if (!inputDir) {
		throw new Error("Input directory (--input) is required");
	}
	if (!existsSync(inputDir)) {
		throw new Error(`Input directory does not exist: ${inputDir}`);
	}
	const realRoot = await realpath(inputDir);
	const rootPrefix = realRoot.endsWith(path.sep) ? realRoot : `${realRoot}${path.sep}`;
	const entries = readdirSync(realRoot, { withFileTypes: true })
		.filter((entry) => entry.isFile() || entry.isSymbolicLink())
		.map((entry) => entry.name)
		.filter((name) => !name.startsWith("."))
		.sort((a, b) => a.localeCompare(b));

	const matched = [];
	for (const name of entries) {
		const ext = path.extname(name).toLowerCase();
		if (!SUPPORTED_AUDIO_EXTENSIONS.has(ext)) continue;
		const fullPath = path.resolve(realRoot, name);
		const resolvedPath = await realpath(fullPath);
		if (!resolvedPath.startsWith(rootPrefix)) {
			throw new Error(`Refusing symlink escaping input directory: ${name}`);
		}
		const st = statSync(resolvedPath);
		if (!st.isFile() || st.size <= 0) continue;
		matched.push({ fileName: name, fullPath: resolvedPath, sizeBytes: st.size });
	}
	return matched;
}

export function loadExistingManifest(manifestPath) {
	if (!existsSync(manifestPath)) {
		return {
			schemaVersion: 1,
			generatedAt: new Date().toISOString(),
			targetLufs: TARGET_LUFS,
			tracks: [],
		};
	}
	const raw = readFileSync(manifestPath, "utf8");
	const parsed = JSON.parse(raw);
	if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.tracks)) {
		throw new Error(`Existing manifest is malformed: ${manifestPath}`);
	}
	return parsed;
}

export function writeManifestAtomic(manifestPath, manifest) {
	const dir = path.dirname(manifestPath);
	mkdirSync(dir, { recursive: true });
	const tmpPath = `${manifestPath}.tmp-${process.pid}-${Date.now()}`;
	writeFileSync(tmpPath, `${JSON.stringify(manifest, null, "\t")}\n`, "utf8");
	renameSync(tmpPath, manifestPath);
}

export async function ingestAmbientMusic(options, deps = {}) {
	const execRunner = deps.execRunner ?? defaultExecRunner;
	const log = deps.log ?? console.log;

	const inputFiles = await scanInputAudioFiles(options.inputDir);
	const hasFfmpeg = await checkToolAvailable("ffmpeg", execRunner);
	const hasFfprobe = await checkToolAvailable("ffprobe", execRunner);

	if (!options.dryRun && (!hasFfmpeg || !hasFfprobe)) {
		throw new Error(
			"ffmpeg and ffprobe must be installed and available in PATH for audio encoding (use --dry-run to preview).",
		);
	}

	const tracksDir = path.join(options.outDir, "tracks");
	const manifestPath = path.join(options.outDir, "manifest.json");
	const existingManifest = loadExistingManifest(manifestPath);
	const trackMap = new Map();
	for (const track of existingManifest.tracks) {
		if (track && typeof track.id === "string") {
			trackMap.set(track.id, track);
		}
	}

	const planned = [];
	const processed = [];

	for (const item of inputFiles) {
		const id = sanitizeTrackId(item.fileName);
		const mood = options.mood ?? inferMoodFromFilename(item.fileName);
		const opusRel = `tracks/${id}.ogg`;
		const m4aRel = `tracks/${id}.m4a`;

		if (options.dryRun) {
			let sourceDurationSec = null;
			if (hasFfprobe) {
				sourceDurationSec = await probeDurationSeconds(item.fullPath, execRunner);
			}
			const planEntry = {
				id,
				sourceFile: item.fileName,
				mood,
				licenseKind: options.license,
				opusRel,
				m4aRel,
				sourceDurationSec,
			};
			planned.push(planEntry);
			log(`[dry-run] ${item.fileName} -> id=${id}, mood=${mood}, opus=${opusRel}, m4a=${m4aRel}`);
			continue;
		}

		mkdirSync(tracksDir, { recursive: true });
		const sourceDurationSec = await probeDurationSeconds(item.fullPath, execRunner);
		if (sourceDurationSec < options.minDurationSec || sourceDurationSec > options.maxDurationSec) {
			throw new Error(
				`Track ${item.fileName} duration ${sourceDurationSec}s is outside allowed range [${options.minDurationSec}..${options.maxDurationSec}]s`,
			);
		}

		// Pass 1: measure loudnorm stats after trimming leading/trailing silence
		const pass1Result = await execRunner("ffmpeg", [
			"-y",
			"-hide_banner",
			"-i",
			item.fullPath,
			"-af",
			`${SILENCE_TRIM_FILTER},loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=9:print_format=json`,
			"-f",
			"null",
			"-",
		]);
		const stats = parseLoudnormStats(String(pass1Result.stderr ?? ""));
		const loudnormFilter = stats
			? `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=9:measured_I=${stats.inputI}:measured_TP=${stats.inputTp}:measured_LRA=${stats.inputLra}:measured_thresh=${stats.inputThresh}:offset=${stats.targetOffset}:linear=true`
			: `loudnorm=I=${TARGET_LUFS}:TP=-1.5:LRA=9`;
		const fullFilter = `${SILENCE_TRIM_FILTER},${loudnormFilter}`;

		const opusAbs = path.join(options.outDir, opusRel);
		const m4aAbs = path.join(options.outDir, m4aRel);

		await execRunner("ffmpeg", [
			"-y",
			"-hide_banner",
			"-loglevel",
			"error",
			"-i",
			item.fullPath,
			"-vn",
			"-af",
			fullFilter,
			"-c:a",
			"libopus",
			"-b:a",
			"80k",
			"-vbr",
			"on",
			opusAbs,
		]);

		await execRunner("ffmpeg", [
			"-y",
			"-hide_banner",
			"-loglevel",
			"error",
			"-i",
			item.fullPath,
			"-vn",
			"-af",
			fullFilter,
			"-c:a",
			"aac",
			"-b:a",
			"96k",
			"-movflags",
			"+faststart",
			m4aAbs,
		]);

		const finalDurationSec = await probeDurationSeconds(opusAbs, execRunner);
		if (finalDurationSec < options.minDurationSec || finalDurationSec > options.maxDurationSec) {
			rmSync(opusAbs, { force: true });
			rmSync(m4aAbs, { force: true });
			throw new Error(
				`Encoded track ${id} trimmed duration ${finalDurationSec}s fell outside [${options.minDurationSec}..${options.maxDurationSec}]s`,
			);
		}

		const sha256 = await computeFileSha256(opusAbs);
		const opusBytes = statSync(opusAbs).size;
		const m4aBytes = statSync(m4aAbs).size;

		const entry = {
			id,
			title: formatTrackTitle(item.fileName),
			artistLabel: options.artistLabel,
			mood,
			bpm: null,
			durationSec: finalDurationSec,
			lufs: Number((stats?.outputI ?? TARGET_LUFS).toFixed(1)),
			licenseKind: options.license,
			sha256,
			opusFile: opusRel,
			m4aFile: m4aRel,
			opusBytes,
			m4aBytes,
		};
		trackMap.set(id, entry);
		processed.push(entry);
		log(
			`[ingested] ${id} (${finalDurationSec}s, ${entry.lufs} LUFS, opus=${Math.round(opusBytes / 1024)}KB, m4a=${Math.round(m4aBytes / 1024)}KB)`,
		);
	}

	if (!options.dryRun) {
		const mergedTracks = Array.from(trackMap.values()).sort((a, b) => a.id.localeCompare(b.id));
		const nextManifest = {
			schemaVersion: 1,
			generatedAt: new Date().toISOString(),
			targetLufs: TARGET_LUFS,
			tracks: mergedTracks,
		};
		writeManifestAtomic(manifestPath, nextManifest);
		log(`Saved ambient music manifest (${mergedTracks.length} tracks) -> ${manifestPath}`);
	}

	return {
		dryRun: options.dryRun,
		hasFfmpeg,
		hasFfprobe,
		scannedCount: inputFiles.length,
		planned,
		processed,
		manifestPath,
	};
}

async function main() {
	const options = parseCliArgs(process.argv.slice(2));
	if (options.help) {
		printUsage();
		return;
	}
	await ingestAmbientMusic(options);
}

const isEntrypoint =
	process.argv[1] && path.resolve(process.argv[1]).endsWith("ingest-ambient-music.mjs");
if (isEntrypoint) {
	main().catch((err) => {
		console.error("FATAL ERROR in ingest-ambient-music:", err);
		process.exit(1);
	});
}
