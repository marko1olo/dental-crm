import { sign, type KeyObject } from "node:crypto";
import {
	DCR1_MAGIC,
	DCR1_VERSION,
	ED25519_SIGNATURE_BYTES,
	FIXED_PREFIX_BYTES,
	FRAME_FLAG_ED25519_SIGNED,
	FrameType,
	type FrameTypeCode,
	SIGNING_PREFIX_BYTES,
} from "./relayTypes.js";

export function buildDcr1SigningInput(
	version: number,
	frameType: FrameTypeCode,
	idBytes: Uint8Array,
	seq: number,
	payload: Uint8Array,
): Buffer {
	const out = Buffer.allocUnsafe(SIGNING_PREFIX_BYTES + idBytes.byteLength + payload.byteLength);
	DCR1_MAGIC.copy(out, 0);
	out[4] = version;
	out[5] = frameType;
	out[6] = FRAME_FLAG_ED25519_SIGNED;
	out[7] = idBytes.byteLength;
	out.writeUInt32BE(seq >>> 0, 8);
	out.writeUInt32BE(payload.byteLength >>> 0, 12);
	Buffer.from(idBytes).copy(out, SIGNING_PREFIX_BYTES);
	Buffer.from(payload).copy(out, SIGNING_PREFIX_BYTES + idBytes.byteLength);
	return out;
}

export function encodeDcr1Frame(
	frameType: FrameTypeCode,
	streamId: string,
	seq: number,
	payload: Uint8Array,
	privateKey?: KeyObject,
): Buffer {
	const idBytes = Buffer.from(streamId, "utf8");
	let flags = 0;
	let signature: Uint8Array = new Uint8Array(0);
	if (privateKey) {
		flags = FRAME_FLAG_ED25519_SIGNED;
		const signingInput = buildDcr1SigningInput(DCR1_VERSION, frameType, idBytes, seq, payload);
		signature = sign(null, signingInput, privateKey);
	}
	const totalLen = FIXED_PREFIX_BYTES + idBytes.byteLength + signature.byteLength + payload.byteLength;
	const frame = Buffer.allocUnsafe(totalLen);
	DCR1_MAGIC.copy(frame, 0);
	frame[4] = DCR1_VERSION;
	frame[5] = frameType;
	frame[6] = flags;
	frame[7] = idBytes.byteLength;
	frame.writeUInt32BE(seq >>> 0, 8);
	frame.writeUInt32BE(payload.byteLength >>> 0, 12);
	frame.writeUInt16BE(signature.byteLength, 16);

	let offset = FIXED_PREFIX_BYTES;
	idBytes.copy(frame, offset);
	offset += idBytes.byteLength;
	if (signature.byteLength > 0) {
		Buffer.from(signature.buffer, signature.byteOffset, signature.byteLength).copy(frame, offset);
		offset += signature.byteLength;
	}
	if (payload.byteLength > 0) {
		Buffer.from(payload).copy(frame, offset);
	}
	return frame;
}

export function isDcr1Buffer(buf: Buffer): boolean {
	return (
		buf.byteLength >= FIXED_PREFIX_BYTES &&
		buf[0] === 0x44 &&
		buf[1] === 0x43 &&
		buf[2] === 0x52 &&
		buf[3] === 0x31
	);
}

export function toFrameTypeCode(value: number): FrameTypeCode | null {
	switch (value) {
		case FrameType.REQ_HEAD:
			return FrameType.REQ_HEAD;
		case FrameType.REQ_CHUNK:
			return FrameType.REQ_CHUNK;
		case FrameType.REQ_END:
			return FrameType.REQ_END;
		case FrameType.RES_HEAD:
			return FrameType.RES_HEAD;
		case FrameType.RES_CHUNK:
			return FrameType.RES_CHUNK;
		case FrameType.RES_END:
			return FrameType.RES_END;
		case FrameType.STREAM_ABORT:
			return FrameType.STREAM_ABORT;
		default:
			return null;
	}
}

export type DecodedDcr1Frame =
	| {
			readonly ok: true;
			readonly frameType: FrameTypeCode;
			readonly flags: number;
			readonly streamId: string;
			readonly seq: number;
			readonly signature: Buffer;
			readonly payload: Buffer;
			readonly signedInput: Buffer;
	  }
	| { readonly ok: false; readonly reason: string };

export function decodeDcr1Frame(raw: Buffer): DecodedDcr1Frame {
	if (!isDcr1Buffer(raw)) return { ok: false, reason: "INVALID_MAGIC" };
	const version = raw[4] ?? 0;
	if (version !== DCR1_VERSION) return { ok: false, reason: "UNSUPPORTED_VERSION" };
	const frameType = toFrameTypeCode(raw[5] ?? 0);
	if (frameType === null) return { ok: false, reason: "INVALID_FRAME_TYPE" };
	const flags = raw[6] ?? 0;
	const idLen = raw[7] ?? 0;
	if (idLen === 0 || idLen > 128) return { ok: false, reason: "INVALID_STREAM_ID" };
	const seq = raw.readUInt32BE(8);
	const payloadLen = raw.readUInt32BE(12);
	const sigLen = raw.readUInt16BE(16);
	if (payloadLen > 256 * 1024 || (sigLen !== 0 && sigLen !== ED25519_SIGNATURE_BYTES)) {
		return { ok: false, reason: "INVALID_FRAME_SIZE" };
	}
	if (raw.byteLength !== FIXED_PREFIX_BYTES + idLen + sigLen + payloadLen) {
		return { ok: false, reason: "FRAME_LENGTH_MISMATCH" };
	}
	const idStart = FIXED_PREFIX_BYTES;
	const sigStart = idStart + idLen;
	const payloadStart = sigStart + sigLen;
	const idBytes = raw.subarray(idStart, sigStart);
	const signature = raw.subarray(sigStart, payloadStart);
	const payload = raw.subarray(payloadStart, payloadStart + payloadLen);
	return {
		ok: true,
		frameType,
		flags,
		streamId: idBytes.toString("utf8"),
		seq,
		signature,
		payload,
		signedInput: buildDcr1SigningInput(version, frameType, idBytes, seq, payload),
	};
}
