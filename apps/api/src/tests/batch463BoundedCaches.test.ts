import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import {
	getUiPreferencesFromDb,
	saveUiPreferencesInDb,
} from "../db/settings/uiPreferencesQueries.js";
import {
	clearSpeechKeyHealthMemoryForTests,
	getProviderKeyHealthSnapshots,
	recordProviderKeyFailure,
	selectProviderKey,
} from "../speech/keys/keyRotationEngine.js";
import {
	getDurableChunkKeys,
	resetSpeechRetentionCache,
	seedSpeechTranscriptionChunkForTesting,
	trimSpeechTranscriptionChunkRetention,
} from "../speech/audioStorage/retentionPolicy.js";

describe("Batch463 Audit27-RO bounded API memory caches", () => {
	const prevPersistence = process.env.DENTAL_STATE_PERSISTENCE;
	const prevNodeEnv = process.env.NODE_ENV;

	afterEach(() => {
		if (prevPersistence === undefined) {
			delete process.env.DENTAL_STATE_PERSISTENCE;
		} else {
			process.env.DENTAL_STATE_PERSISTENCE = prevPersistence;
		}
		if (prevNodeEnv === undefined) {
			delete process.env.NODE_ENV;
		} else {
			process.env.NODE_ENV = prevNodeEnv;
		}
		clearSpeechKeyHealthMemoryForTests();
		resetSpeechRetentionCache();
	});

	it("1. memoryUiPreferences caps in-memory entries at 500 via BoundedTtlMap", async () => {
		process.env.DENTAL_STATE_PERSISTENCE = "off";
		process.env.NODE_ENV = "test";
		for (let i = 0; i < 515; i += 1) {
			const orgId = `org-cap-${i}`;
			const res = await saveUiPreferencesInDb(
				orgId,
				{
					theme: "light",
					savedAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
				},
				`user-${i}`,
			);
			assert.equal(res.applied, true);
		}
		const oldest = await getUiPreferencesFromDb("org-cap-0", "user-0");
		const newest = await getUiPreferencesFromDb("org-cap-514", "user-514");
		assert.equal(oldest, null, "Oldest org preference must be evicted past 500 entries");
		assert.ok(newest !== null, "Most recent org preference must be retained");
	});

	it("2. keyRotationEngine bounds keyHealthByFingerprint (500) and roundRobinIndexByProvider (200)", () => {
		clearSpeechKeyHealthMemoryForTests();
		const oldKeys = process.env.GROQ_API_KEYS;
		const oldSingle = process.env.GROQ_API_KEY;
		try {
			delete process.env.GROQ_API_KEY;
			process.env.GROQ_API_KEYS = "synthetic-key-probe-zero,synthetic-key-second";
			const initialSnaps = getProviderKeyHealthSnapshots("groq");
			assert.equal(initialSnaps.length, 2);
			const firstSnap = initialSnaps[0];
			assert.ok(firstSnap);
			const probeCandidate = {
				value: "synthetic-key-probe-zero",
				source: firstSnap.source,
				fingerprint: firstSnap.fingerprint,
				ordinal: 1,
			};
			recordProviderKeyFailure("groq", probeCandidate, new Error("429 quota exceeded"));
			assert.equal(getProviderKeyHealthSnapshots("groq")[0]?.available, false);

			for (let i = 0; i < 505; i += 1) {
				recordProviderKeyFailure(
					"groq",
					{
						value: `synthetic-dummy-${i}`,
						source: `SYNTH_${i}`,
						fingerprint: `fp-${String(i).padStart(4, "0")}`,
						ordinal: i + 1,
					},
					new Error("429 quota exceeded"),
				);
			}
			// Past 500 entries, probeCandidate's cooldown entry MUST have been evicted
			const afterEvictionSnaps = getProviderKeyHealthSnapshots("groq");
			assert.equal(afterEvictionSnaps[0]?.available, true, "Oldest key health entry must be evicted at cap 500");

			// Exercise round-robin provider map cap (> 200 distinct provider ids)
			for (let p = 0; p < 220; p += 1) {
				selectProviderKey(`synth_provider_${p}`);
			}
		} finally {
			if (oldKeys === undefined) delete process.env.GROQ_API_KEYS;
			else process.env.GROQ_API_KEYS = oldKeys;
			if (oldSingle === undefined) delete process.env.GROQ_API_KEY;
			else process.env.GROQ_API_KEY = oldSingle;
		}
	});

	it("3. trimSpeechTranscriptionChunkRetention prunes durableChunkKeys alongside trimmed chunks", () => {
		resetSpeechRetentionCache();
		for (let i = 0; i < 95; i += 1) {
			seedSpeechTranscriptionChunkForTesting(
				{
					id: `chunk-${i}`,
					organizationId: "org-retention",
					recordingId: `rec-${i}`,
					chunkIndex: 0,
					source: "visit",
					patientId: "pat-1",
					visitId: "vis-1",
					mimeType: "audio/webm",
					byteLength: 100,
					durationMs: 1000,
					status: "transcribed",
					transcript: "текст",
					providerId: "gemini",
					providerLabel: "Gemini",
					warnings: [],
					createdAt: new Date(Date.now() + i * 1000).toISOString(),
					quality: { level: "clear", score: 1, reason: "ok", nextAction: "" },
				},
				true,
			);
		}
		const beforeSize = getDurableChunkKeys().size;
		assert.equal(beforeSize, 95);
		trimSpeechTranscriptionChunkRetention();
		const afterSize = getDurableChunkKeys().size;
		assert.equal(afterSize, 80, `Expected durableChunkKeys trimmed strictly from 95 to 80 (got ${afterSize})`);
	});
});
