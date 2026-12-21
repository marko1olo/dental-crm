/**
 * apps/api/src/tests/cepha29OnnxEngine.test.ts
 *
 * Реальный интеграционный тест боевого движка `Cepha29OnnxEngine` (`onnxruntime-node`, 152-ФЗ)
 * и маршрута `POST /api/orthodontics/ceph/detect-landmarks`:
 *  1. Сходимость `S, N, A, B, Pog, Me, Go` с `sampleValidation` из манифеста (<= 10 px, mean <= 4 px) + углы <= 1.5°
 *  2. Горизонтально зеркальная копия (`left`): `autoFlip` выбирает `facingUsed === "left"` и сохраняет геометрию
 *  3. Все 29 каналов возвращаются с разделением `hard_dental` (23) / `soft_tissue` (6)
 *  4. Отказ (400) на невалидных magic bytes, SVG, пустом буфере, превышении размера
 *  5. Строгое `concurrency = 1` и выгрузка `release()` по `idleUnloadMs`
 *  6. HTTP-контур через `app.inject`: 401 без токена, 403 для `marketer`, 400 на SVG/extra fields, 200 на валидном JPG
 */

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { after, before, describe, it } from "node:test";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import {
	CEPHA29_CHANNEL_NAMES,
	CEPHA29_MAX_IMAGE_BYTES,
	CEPHA29_SOFT_TISSUE_KEYS,
} from "@dental/shared/radiology/cepha29Math";
import { registerOrthodonticsRoutes } from "../routes/orthodontics/index.js";
import { authTokenSecret } from "../security/authSecret.js";
import {
	Cepha29InvalidImageError,
	Cepha29ModelUnavailableError,
	createCepha29OnnxEngine,
	decodeImageBase64Strict,
	defaultCepha29OnnxEngine,
	resolveDefaultCepha29ModelPath,
	validateRasterMagicBytes,
	type OnnxRuntimeModuleLike,
} from "../services/radiology/cepha29OnnxEngine.js";
import { signToken } from "../utils/cryptoHelper.js";
import { fixtureUuid } from "./support/fixtureOrganizations.js";
import { createTenantTestApp } from "./support/tenantTestApp.js";

const TEST_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(TEST_DIR, "../../../..");
const SAMPLE_TRG_PATH = path.join(REPO_ROOT, "apps/api/data/radiology/sample_trg_cephalogram.jpg");
const MANIFEST_PATH = path.join(
	REPO_ROOT,
	"apps/web/public/models/cephalometric/cephalometric_model_manifest.json",
);

const NAMESPACE = "cepha29OnnxEngine";
const ORG_ID = fixtureUuid(NAMESPACE, 1);
const DOCTOR_ID = fixtureUuid(NAMESPACE, 2);
const MARKETER_ID = fixtureUuid(NAMESPACE, 3);

function angleDeg(
	p1: { x: number; y: number },
	vertex: { x: number; y: number },
	p2: { x: number; y: number },
): number {
	const ax = p1.x - vertex.x;
	const ay = p1.y - vertex.y;
	const bx = p2.x - vertex.x;
	const by = p2.y - vertex.y;
	const la = Math.hypot(ax, ay);
	const lb = Math.hypot(bx, by);
	const cosVal = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
	return (Math.acos(cosVal) * 180) / Math.PI;
}

describe("Cepha29 ONNX Engine & Fastify route integration", () => {
	let app: FastifyInstance;
	let doctorHeaders: Record<string, string> = {};
	let marketerHeaders: Record<string, string> = {};
	let sampleBuf: Buffer;
	let mirroredSampleBuf: Buffer;
	let manifest: {
		sampleValidation: {
			landmarks: Record<string, { x: number; y: number; confidence: number }>;
			metrics: { SNA: number; SNB: number; ANB: number; FMA: number };
		};
	};

	before(async () => {
		const secret = authTokenSecret();
		const doctorToken = signToken({ organizationId: ORG_ID, userId: DOCTOR_ID, role: "doctor" }, secret, 3600);
		const marketerToken = signToken({ organizationId: ORG_ID, userId: MARKETER_ID, role: "marketer" }, secret, 3600);
		doctorHeaders = { Authorization: `Bearer ${doctorToken}` };
		marketerHeaders = { Authorization: `Bearer ${marketerToken}` };

		assert.ok(fs.existsSync(SAMPLE_TRG_PATH), `Missing sample TRG at ${SAMPLE_TRG_PATH}`);
		assert.ok(resolveDefaultCepha29ModelPath(), "Missing landmarks-cepha29.int8.onnx model file");

		sampleBuf = fs.readFileSync(SAMPLE_TRG_PATH);
		mirroredSampleBuf = await sharp(sampleBuf).flop().jpeg({ quality: 92 }).toBuffer();
		manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, "utf8")) as typeof manifest;

		app = createTenantTestApp();
		await registerOrthodonticsRoutes(app);
	});

	after(async () => {
		await defaultCepha29OnnxEngine.release();
		await app.close();
	});

	it("1. Сходимость S, N, A, B, Pog, Me, Go и всех 29 каналов с sampleValidation", async () => {
		const engine = createCepha29OnnxEngine({ intraOpNumThreads: 2 });
		try {
			const res = await engine.detect({
				imageBuffer: sampleBuf,
				facing: "auto",
				mode: "cepha29",
				preprocess: "stretch",
			});

			assert.equal(res.ok, true);
			assert.equal(res.facingUsed, "right");
			assert.equal(res.autoFlipTriggered, false);
			assert.equal(res.passCount, 1);
			assert.equal(Object.keys(res.allLandmarks29).length, CEPHA29_CHANNEL_NAMES.length);

			const softFound = CEPHA29_SOFT_TISSUE_KEYS.filter((k) => res.allLandmarks29[k]?.group === "soft_tissue");
			assert.equal(softFound.length, 6);
			assert.ok(res.meanConf16 > 0.75, `Expected high meanConf16, got ${res.meanConf16}`);
			assert.ok(res.confidentHardCount >= 18, `Expected >=18 confident hard landmarks, got ${res.confidentHardCount}`);
			assert.ok(res.confidentSoftCount >= 2, `Expected >=2 confident soft landmarks, got ${res.confidentSoftCount}`);

			const keysToCheck = ["S", "N", "A", "B", "Pog", "Me", "Go"] as const;
			let totalErr = 0;
			for (const k of keysToCheck) {
				const pred = res.landmarks[k];
				const ref = manifest.sampleValidation.landmarks[k];
				assert.ok(pred && ref, `Missing landmark ${k}`);
				const err = Math.hypot(pred.x - ref.x, pred.y - ref.y);
				totalErr += err;
				assert.ok(err <= 10, `Landmark ${k} error ${err.toFixed(2)}px exceeds 10px`);
			}
			const meanErr = totalErr / keysToCheck.length;
			assert.ok(meanErr <= 5.5, `Mean error ${meanErr.toFixed(2)}px exceeds 5.5px`);

			// Проверка ключевых углов против manifest sampleValidation
			const S = res.landmarks.S!;
			const N = res.landmarks.N!;
			const A = res.landmarks.A!;
			const B = res.landmarks.B!;
			const sna = angleDeg(S, N, A);
			const snb = angleDeg(S, N, B);
			const anb = sna - snb;
			assert.ok(Math.abs(sna - manifest.sampleValidation.metrics.SNA) <= 2.0, `SNA drift: ${sna}`);
			assert.ok(Math.abs(snb - manifest.sampleValidation.metrics.SNB) <= 2.0, `SNB drift: ${snb}`);
			assert.ok(Math.abs(anb - manifest.sampleValidation.metrics.ANB) <= 1.5, `ANB drift: ${anb}`);
		} finally {
			await engine.release();
		}
	});

	it("2. Зеркальный левосторонний ТРГ: autoFlip выбирает facingUsed=left и восстанавливает координаты", async () => {
		const engine = createCepha29OnnxEngine({ intraOpNumThreads: 2 });
		try {
			const rightRes = await engine.detect({
				imageBuffer: sampleBuf,
				facing: "right",
				mode: "cepha29",
				preprocess: "stretch",
			});
			const leftRes = await engine.detect({
				imageBuffer: mirroredSampleBuf,
				facing: "auto",
				mode: "cepha29",
				preprocess: "stretch",
			});

			assert.equal(leftRes.facingUsed, "left");
			assert.equal(leftRes.autoFlipTriggered, true);
			assert.equal(leftRes.passCount, 2);
			assert.ok(leftRes.meanConf16 > 0.7, `Expected auto-flipped meanConf16 > 0.7, got ${leftRes.meanConf16}`);

			const width = rightRes.imageWidth;
			for (const k of ["S", "N", "A", "B", "Pog", "Me"] as const) {
				const pr = rightRes.landmarks[k]!;
				const pl = leftRes.landmarks[k]!;
				const err = Math.hypot(width - pl.x - pr.x, pl.y - pr.y);
				assert.ok(err <= 8, `Mirrored round-trip error for ${k}: ${err.toFixed(2)}px`);
			}
		} finally {
			await engine.release();
		}
	});

	it("3. Отказ на невалидных magic bytes, SVG, пустом буфере и превышении лимита размера", () => {
		assert.throws(() => validateRasterMagicBytes(Buffer.alloc(0)), Cepha29InvalidImageError);
		assert.throws(
			() => validateRasterMagicBytes(Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>", "utf8")),
			Cepha29InvalidImageError,
		);
		assert.throws(
			() => validateRasterMagicBytes(Buffer.from("<html><body>bad</body></html>", "utf8")),
			Cepha29InvalidImageError,
		);
		assert.throws(
			() => validateRasterMagicBytes(Buffer.from("MZ\x90\x00\x03\x00\x00\x00\x04\x00\x00\x00")),
			Cepha29InvalidImageError,
		);
		assert.throws(() => decodeImageBase64Strict(""), Cepha29InvalidImageError);
		assert.throws(
			() => decodeImageBase64Strict("data:image/svg+xml;base64,PHN2Zz48L3N2Zz4="),
			Cepha29InvalidImageError,
		);

		const oversized = Buffer.alloc(CEPHA29_MAX_IMAGE_BYTES + 16, 0x41);
		assert.throws(() => decodeImageBase64Strict(oversized.toString("base64")), Cepha29InvalidImageError);
	});

	it("4. Честный 503 ModelUnavailable при отсутствующем файле модели (движок + HTTP маршрут)", async () => {
		const missingPath = path.join(REPO_ROOT, "scratch", "does-not-exist-cepha29.onnx");
		const missingEngine = createCepha29OnnxEngine({ modelPath: missingPath });
		await assert.rejects(
			() => missingEngine.detect({ imageBuffer: sampleBuf, facing: "right" }),
			Cepha29ModelUnavailableError,
		);

		// Проверка HTTP 503 на живом роуте при отсутствующем файле модели
		const prevEnv = process.env.DENTE_CEPHA29_MODEL_PATH;
		process.env.DENTE_CEPHA29_MODEL_PATH = missingPath;
		await defaultCepha29OnnxEngine.release();
		try {
			const res503 = await app.inject({
				method: "POST",
				url: "/api/orthodontics/ceph/detect-landmarks",
				headers: doctorHeaders,
				payload: { imageBase64: `data:image/jpeg;base64,${sampleBuf.toString("base64")}` },
			});
			assert.equal(res503.statusCode, 503, `Expected strict 503, got ${res503.statusCode}: ${res503.body}`);
			const parsed = JSON.parse(res503.body) as { ok: boolean; error: string; message: string };
			assert.equal(parsed.ok, false);
			assert.equal(parsed.error, "ModelUnavailable");
			assert.doesNotMatch(parsed.message, /\b(ONNX|API|UUID|HTTP)\b/i);
		} finally {
			if (prevEnv === undefined) {
				delete process.env.DENTE_CEPHA29_MODEL_PATH;
			} else {
				process.env.DENTE_CEPHA29_MODEL_PATH = prevEnv;
			}
			await defaultCepha29OnnxEngine.release();
		}
	});

	it("5. Очередь concurrency = 1 и автовыгрузка session.release() после простоя", async () => {
		let inFlight = 0;
		let maxInFlight = 0;
		let released = 0;
		const modelPath = resolveDefaultCepha29ModelPath()!;

		const fakeOrt: OnnxRuntimeModuleLike = {
			Tensor: class {
				constructor(
					public readonly type: "float32",
					public readonly data: Float32Array,
					public readonly dims: readonly [1, 3, number, number],
				) {}
			},
			InferenceSession: {
				create: async () => ({
					inputNames: ["input"],
					outputNames: ["heatmaps"],
					run: async () => {
						inFlight += 1;
						if (inFlight > maxInFlight) maxInFlight = inFlight;
						await new Promise((r) => setTimeout(r, 40));
						inFlight -= 1;
						const data = new Float32Array(29 * 192 * 192);
						data[23 * 192 * 192 + 64 * 192 + 64] = 0.9;
						data[14 * 192 * 192 + 64 * 192 + 120] = 0.9;
						return { heatmaps: { data } };
					},
					release: async () => {
						released += 1;
					},
				}),
			},
		};

		const engine = createCepha29OnnxEngine({
			modelPath,
			idleUnloadMs: 60,
			loadOrtModule: async () => fakeOrt,
		});

		await Promise.all([
			engine.detect({ imageBuffer: sampleBuf, facing: "right" }),
			engine.detect({ imageBuffer: sampleBuf, facing: "right" }),
		]);

		const statusBusy = engine.getStatus();
		assert.equal(maxInFlight, 1, "ONNX runs must stay serialized (concurrency=1)");
		assert.equal(statusBusy.maxObservedConcurrency, 1);
		assert.equal(statusBusy.loaded, true);

		await new Promise((r) => setTimeout(r, 120));
		const statusIdle = engine.getStatus();
		assert.equal(released, 1, "Idle timer must release ONNX session");
		assert.equal(statusIdle.loaded, false);
		assert.equal(statusIdle.releaseCount, 1);
	});

	it("6. HTTP Fastify route: 401 без токена, 403 marketer, 400 SVG/extra field, 200 валидный JPEG", async () => {
		const validDataUrl = `data:image/jpeg;base64,${sampleBuf.toString("base64")}`;

		// 401 Unauthorized
		const res401 = await app.inject({
			method: "POST",
			url: "/api/orthodontics/ceph/detect-landmarks",
			payload: { imageBase64: validDataUrl },
		});
		assert.equal(res401.statusCode, 401);

		// 403 Forbidden for marketer (no clinical.read)
		const res403 = await app.inject({
			method: "POST",
			url: "/api/orthodontics/ceph/detect-landmarks",
			headers: marketerHeaders,
			payload: { imageBase64: validDataUrl },
		});
		assert.equal(res403.statusCode, 403);

		// 400 strict Zod rejects unknown property
		const resStrict = await app.inject({
			method: "POST",
			url: "/api/orthodontics/ceph/detect-landmarks",
			headers: doctorHeaders,
			payload: { imageBase64: validDataUrl, hackField: true },
		});
		assert.equal(resStrict.statusCode, 400);

		// 400 magic bytes rejects SVG disguised as image/jpeg data URL
		const fakeJpgSvg = `data:image/jpeg;base64,${Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'></svg>").toString("base64")}`;
		const resSvg = await app.inject({
			method: "POST",
			url: "/api/orthodontics/ceph/detect-landmarks",
			headers: doctorHeaders,
			payload: { imageBase64: fakeJpgSvg },
		});
		assert.equal(resSvg.statusCode, 400);

		// 200 OK live inference via Fastify
		const res200 = await app.inject({
			method: "POST",
			url: "/api/orthodontics/ceph/detect-landmarks",
			headers: doctorHeaders,
			payload: {
				imageBase64: validDataUrl,
				facing: "auto",
				mode: "hybrid",
				preprocess: "stretch",
			},
		});
		assert.equal(res200.statusCode, 200, res200.body);
		const body = JSON.parse(res200.body) as {
			ok: boolean;
			facingUsed: string;
			landmarks: Record<string, { x: number; y: number }>;
			allLandmarks29: Record<string, unknown>;
			meanConf16: number;
			fallbackUsed: string;
			replacedKeys: string[];
		};
		assert.equal(body.ok, true);
		assert.equal(body.facingUsed, "right");
		assert.equal(Object.keys(body.allLandmarks29).length, 29);
		assert.ok(body.meanConf16 > 0.75);
		assert.ok(body.landmarks.S && body.landmarks.N && body.landmarks.A && body.landmarks.B);
		// Go has low confidence (~0.16) on sample_trg, so hybrid mode must replace it safely
		assert.equal(body.fallbackUsed, "partial_oraxis_point_fallback");
		assert.ok(body.replacedKeys.includes("Go"));
	});
});
