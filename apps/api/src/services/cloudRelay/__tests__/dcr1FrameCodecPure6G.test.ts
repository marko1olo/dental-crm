import assert from "node:assert/strict";
import { generateKeyPairSync, verify } from "node:crypto";
import { describe, it } from "node:test";
import {
	decodeDcr1Frame,
	encodeDcr1Frame,
	isDcr1Buffer,
	toFrameTypeCode,
} from "../dcr1FrameCodec.js";
import {
	getCalibratedNow,
	getNetworkClockSkewMs,
	sanitizeTunnelHeaders,
	setNetworkClockSkewMs,
} from "../relaySecurity.js";
import {
	FrameType,
	isTunnelRequestPayload,
	toTunnelHttpMethod,
} from "../relayTypes.js";

describe("W23-B / H-17: Cloud Relay DCR1 Codec & Security Pure 6G", () => {
	it("encodeDcr1Frame & decodeDcr1Frame roundtrip signed Ed25519 binary frames and reject forged/corrupted frames", () => {
		const { privateKey, publicKey } = generateKeyPairSync("ed25519");
		const payload = Buffer.from(JSON.stringify({ hello: "world", size: 42 }), "utf8");
		const encoded = encodeDcr1Frame(FrameType.REQ_CHUNK, "stream-01", 7, payload, privateKey);

		assert.equal(isDcr1Buffer(encoded), true);
		const decoded = decodeDcr1Frame(encoded);
		assert.equal(decoded.ok, true);
		if (!decoded.ok) throw new Error("Expected decoded frame ok=true");

		assert.equal(decoded.frameType, FrameType.REQ_CHUNK);
		assert.equal(decoded.streamId, "stream-01");
		assert.equal(decoded.seq, 7);
		assert.deepEqual(decoded.payload, payload);
		assert.equal(verify(null, decoded.signedInput, publicKey, decoded.signature), true);

		// Tampering payload breaks Ed25519 verification
		const tampered = Buffer.from(encoded);
		tampered[tampered.byteLength - 1] = (tampered[tampered.byteLength - 1] ?? 0) ^ 0xff;
		const decodedTampered = decodeDcr1Frame(tampered);
		assert.equal(decodedTampered.ok, true);
		if (decodedTampered.ok) {
			assert.equal(
				verify(null, decodedTampered.signedInput, publicKey, decodedTampered.signature),
				false,
			);
		}

		// Corrupted magic, version, frameType, and truncated length
		const badMagic = Buffer.from(encoded);
		badMagic[0] = 0x58;
		assert.deepEqual(decodeDcr1Frame(badMagic), { ok: false, reason: "INVALID_MAGIC" });

		const badVersion = Buffer.from(encoded);
		badVersion[4] = 99;
		assert.deepEqual(decodeDcr1Frame(badVersion), { ok: false, reason: "UNSUPPORTED_VERSION" });

		const badFrameType = Buffer.from(encoded);
		badFrameType[5] = 250;
		assert.deepEqual(decodeDcr1Frame(badFrameType), { ok: false, reason: "INVALID_FRAME_TYPE" });

		assert.deepEqual(decodeDcr1Frame(encoded.subarray(0, encoded.byteLength - 1)), {
			ok: false,
			reason: "FRAME_LENGTH_MISMATCH",
		});
	});

	it("sanitizeTunnelHeaders strips privileged internal headers and preserves safe headers", () => {
		const cleaned = sanitizeTunnelHeaders({
			Host: "evil.internal",
			"X-Organization-Id": "forged-org",
			"x-dente-admin-secret": "secret",
			"x-dente-superadmin-secret": "super",
			"X-Forwarded-For": "1.2.3.4",
			"Content-Type": "application/json",
			Accept: ["application/json", "text/plain"],
		});

		assert.deepEqual(cleaned, {
			"content-type": "application/json",
			accept: "application/json, text/plain",
		});
	});

	it("toFrameTypeCode, toTunnelHttpMethod, isTunnelRequestPayload, and clock skew helpers work deterministically", () => {
		assert.equal(toFrameTypeCode(FrameType.RES_END), FrameType.RES_END);
		assert.equal(toFrameTypeCode(999), null);
		assert.equal(toTunnelHttpMethod("post"), "POST");
		assert.equal(toTunnelHttpMethod("TRACE"), null);

		assert.equal(
			isTunnelRequestPayload({
				type: "HTTP_REQUEST",
				id: "req-1",
				clinicId: "c-1",
				method: "GET",
				url: "/health",
				headers: {},
			}),
			true,
		);
		assert.equal(isTunnelRequestPayload({ type: "PING" }), false);

		const prevSkew = getNetworkClockSkewMs();
		try {
			setNetworkClockSkewMs(60_000);
			assert.equal(getNetworkClockSkewMs(), 60_000);
			const nowDelta = getCalibratedNow().getTime() - Date.now();
			assert.ok(nowDelta >= 59_500 && nowDelta <= 60_500);
		} finally {
			setNetworkClockSkewMs(prevSkew);
		}
	});
});
