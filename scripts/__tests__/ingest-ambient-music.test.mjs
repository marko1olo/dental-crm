import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { promisify } from "node:util";
import {
	checkToolAvailable,
	inferMoodFromFilename,
	ingestAmbientMusic,
	loadExistingManifest,
	parseCliArgs,
	parseLoudnormStats,
	sanitizeTrackId,
} from "../ingest-ambient-music.mjs";

const execFileAsync = promisify(execFile);

describe("ingest-ambient-music CLI pipeline", () => {
	let tempRoot = "";
	let inputDir = "";
	let outDir = "";

	before(() => {
		tempRoot = mkdtempSync(path.join(tmpdir(), "dente-ambient-ingest-test-"));
		inputDir = path.join(tempRoot, "input");
		outDir = path.join(tempRoot, "out");
		mkdirSync(inputDir, { recursive: true });
		mkdirSync(outDir, { recursive: true });
	});

	after(() => {
		if (tempRoot) {
			rmSync(tempRoot, { recursive: true, force: true });
		}
	});

	it("parses CLI flags, sanitizes track IDs, infers moods, and parses loudnorm JSON", () => {
		const opts = parseCliArgs([
			"--input",
			inputDir,
			"--out",
			outDir,
			"--mood",
			"lounge_jazz",
			"--license",
			"cc0",
			"--min-duration",
			"1.5",
			"--dry-run",
		]);
		assert.equal(opts.dryRun, true);
		assert.equal(opts.mood, "lounge_jazz");
		assert.equal(opts.license, "cc0");
		assert.equal(opts.minDurationSec, 1.5);

		assert.equal(sanitizeTrackId("01 Morning Piano (Soft Mix).wav"), "01_morning_piano_soft_mix");
		assert.equal(inferMoodFromFilename("morning_sun_lounge.mp3"), "morning_light");
		assert.equal(inferMoodFromFilename("kids_pediatric_theme.wav"), "pediatric_soft");
		assert.equal(inferMoodFromFilename("bossa_lounge_evening.ogg"), "lounge_jazz");
		assert.equal(inferMoodFromFilename("zen_spa_water.flac"), "ambient_spa");
		assert.equal(inferMoodFromFilename("neutral_piano.mp3"), "calm_focus");

		const parsed = parseLoudnormStats(
			'frame=100\n{\n\t"input_i" : "-21.34",\n\t"input_tp" : "-4.10",\n\t"input_lra" : "5.20",\n\t"input_thresh" : "-31.50",\n\t"output_i" : "-18.02",\n\t"target_offset" : "0.12"\n}',
		);
		assert.deepEqual(parsed, {
			inputI: "-21.34",
			inputTp: "-4.10",
			inputLra: "5.20",
			inputThresh: "-31.50",
			targetOffset: "0.12",
			outputI: -18.02,
		});
		assert.equal(parseLoudnormStats("invalid output without json"), null);
	});

	it("runs dry-run and full 2-pass loudnorm transcoding pipeline with valid manifest output", async () => {
		const hasFfmpeg = await checkToolAvailable("ffmpeg");
		const hasFfprobe = await checkToolAvailable("ffprobe");

		const syntheticWav = path.join(inputDir, "morning_clinical_test.wav");
		if (hasFfmpeg && hasFfprobe) {
			await execFileAsync("ffmpeg", [
				"-y",
				"-f",
				"lavfi",
				"-i",
				"sine=frequency=440:duration=2.5",
				"-ar",
				"44100",
				"-ac",
				"2",
				syntheticWav,
			]);
		} else {
			writeFileSync(syntheticWav, Buffer.from("RIFF0000WAVEfmt-placeholder-audio-data"));
		}

		writeFileSync(path.join(inputDir, ".hidden.wav"), Buffer.from("ignored"));
		writeFileSync(path.join(inputDir, "notes.txt"), "ignored");

		const dryRunRes = await ingestAmbientMusic(
			parseCliArgs(["--input", inputDir, "--out", outDir, "--min-duration", "1", "--dry-run"]),
			{ log: () => {} },
		);
		assert.equal(dryRunRes.dryRun, true);
		assert.equal(dryRunRes.scannedCount, 1);
		assert.equal(dryRunRes.planned.length, 1);
		assert.equal(dryRunRes.planned[0].id, "morning_clinical_test");
		assert.equal(dryRunRes.planned[0].mood, "morning_light");
		assert.equal(existsSync(path.join(outDir, "manifest.json")), false);

		// Test full 2-pass loudnorm pipeline either with real ffmpeg/ffprobe or deterministic runner
		const runner =
			hasFfmpeg && hasFfprobe
				? undefined
				: async (cmd, args) => {
						if (args[0] === "-version") {
							return { stdout: `${cmd} version 7.0`, stderr: "" };
						}
						if (cmd === "ffprobe") {
							return { stdout: "2.45\n", stderr: "" };
						}
						if (cmd === "ffmpeg") {
							if (args.includes("null")) {
								return {
									stdout: "",
									stderr:
										'{\n"input_i":"-22.5","input_tp":"-3.1","input_lra":"4.2","input_thresh":"-32.0","output_i":"-18.0","target_offset":"0.1"\n}',
								};
							}
							const outPath = args[args.length - 1];
							const isOpus = outPath.endsWith(".ogg");
							writeFileSync(
								outPath,
								Buffer.from(isOpus ? "OggS-normalized-opus-stream" : "\x00\x00\x00\x18ftypM4A "),
							);
							return { stdout: "", stderr: "" };
						}
						throw new Error(`Unexpected command: ${cmd}`);
					};

		const realRes = await ingestAmbientMusic(
			parseCliArgs([
				"--input",
				inputDir,
				"--out",
				outDir,
				"--min-duration",
				"1",
				"--license",
				"google_lyria_commercial_free",
			]),
			{ log: () => {}, ...(runner ? { execRunner: runner } : {}) },
		);
		assert.equal(realRes.processed.length, 1);
		const track = realRes.processed[0];
		assert.equal(track.id, "morning_clinical_test");
		assert.equal(track.mood, "morning_light");
		assert.equal(track.licenseKind, "google_lyria_commercial_free");
		assert.match(track.sha256, /^[0-9a-f]{64}$/);
		assert.ok(track.durationSec >= 1 && track.durationSec <= 3);
		assert.ok(existsSync(path.join(outDir, track.opusFile)));
		assert.ok(existsSync(path.join(outDir, track.m4aFile)));

		const savedManifest = loadExistingManifest(path.join(outDir, "manifest.json"));
		assert.equal(savedManifest.schemaVersion, 1);
		assert.equal(savedManifest.targetLufs, -18);
		assert.equal(savedManifest.tracks.length, 1);
		assert.equal(savedManifest.tracks[0].id, "morning_clinical_test");
	});
});
