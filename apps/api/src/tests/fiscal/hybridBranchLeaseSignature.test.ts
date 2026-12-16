import assert from "node:assert";
import { createHash, generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { describe, test } from "node:test";
import type { BranchOfflineLeaseRow } from "../../db/schema/v3F1F2FiscalAndFleet.js";
import {
	buildCanonicalLeaseSigningPayload,
	verifyPersistedBranchLeaseRecord,
} from "../../services/fiscal/hybridBranchLeaseService.js";

/**
 * Финансовый контур оффлайн-лизги филиала: подпись, писавшаяся «на бумагу»,
 * обязана проверяться на точке потребления денег (settle). Регресс на находку
 * S10/F-02: verifyBranchLeaseSignature существовал, но не вызывался нигде.
 */

interface SignedFixture {
	readonly lease: BranchOfflineLeaseRow;
	readonly reserves: ReadonlyArray<{
		readonly walletSourceType: string;
		readonly walletId: string;
		readonly offlineSpendReserveKopecks: bigint;
	}>;
}

function makeLeaseRow(
	overrides: Partial<BranchOfflineLeaseRow> = {},
): BranchOfflineLeaseRow {
	const base = {
		id: "0195aaaa-0000-7aaa-8aaa-aaaaaaaaaaaa",
		organizationId: "0195aaaa-0000-7aaa-8aaa-bbbbbbbbbbbb",
		clinicId: "0195aaaa-0000-7aaa-8aaa-cccccccccccc",
		deviceId: "pos-01",
		legalInn: "7801123456",
		leaseEpoch: 3,
		status: "active",
		maxOfflineReceipts: 500,
		issuedAt: new Date("2026-12-16T10:00:00.000Z"),
		expiresAt: new Date("2026-12-16T22:00:00.000Z"),
		ed25519KeyId: "dente-lease-ed25519-v1",
		ed25519SignatureB64: "",
		payloadSha256: "",
		revokedAt: null,
		settledAt: null,
		revocationReason: null,
		settledMutationIds: [],
		createdAt: new Date("2026-12-16T10:00:00.000Z"),
		updatedAt: new Date("2026-12-16T10:00:00.000Z"),
	};
	return { ...base, ...overrides } as BranchOfflineLeaseRow;
}

/** Подписывает лизгу так же, как refreshBranchOfflineLeaseInTx (stable sort по walletId). */
function signLeaseFixture(
	signingKey: KeyObject,
	reserveKopecksOverride?: (walletId: string) => bigint,
): SignedFixture {
	const reserves = [
		{ walletSourceType: "family_group", walletId: "w-2", reserveKopecks: 150_000 },
		{ walletSourceType: "patient_advance", walletId: "w-1", reserveKopecks: 25_000 },
	];
	const orderedReserves = [...reserves].sort((a, b) => a.walletId.localeCompare(b.walletId));
	const lease = makeLeaseRow();
	const canonicalPayload = buildCanonicalLeaseSigningPayload({
		leaseId: lease.id,
		organizationId: lease.organizationId,
		clinicId: lease.clinicId,
		deviceId: lease.deviceId,
		legalInn: lease.legalInn,
		leaseEpoch: lease.leaseEpoch,
		issuedAtIso: lease.issuedAt.toISOString(),
		expiresAtIso: lease.expiresAt.toISOString(),
		maxOfflineReceipts: lease.maxOfflineReceipts,
		escrowReserves: orderedReserves,
	});
	const signatureB64 = sign(
		null,
		Buffer.from(canonicalPayload, "utf8"),
		signingKey,
	).toString("base64");
	const payloadSha256 = createHash("sha256").update(canonicalPayload, "utf8").digest("hex");
	return {
		lease: makeLeaseRow({ ed25519SignatureB64: signatureB64, payloadSha256 }),
		reserves: reserves.map((r) => ({
			walletSourceType: r.walletSourceType,
			walletId: r.walletId,
			offlineSpendReserveKopecks: reserveKopecksOverride?.(r.walletId) ?? r.reserveKopecks,
		})),
	};
}

describe("verifyPersistedBranchLeaseRecord (S10/F-02)", () => {
	const issuing = generateKeyPairSync("ed25519");
	const issuingPublicPem = issuing.publicKey
		.export({ type: "spki", format: "pem" })
		.toString();

	test("честная подписанная лизга проходит проверку целостности (порядок резервов не важен)", () => {
		const fixture = signLeaseFixture(issuing.privateKey);
		const result = verifyPersistedBranchLeaseRecord({
			lease: fixture.lease,
			escrowReserves: [...fixture.reserves].reverse(),
			publicKeyPem: issuingPublicPem,
		});
		assert.deepEqual(result, { intact: true });
	});

	test("подмена суммы резерва в БД ловится расхождением payload_sha256", () => {
		const fixture = signLeaseFixture(issuing.privateKey, (walletId) =>
			walletId === "w-1" ? 999_999_999n : 25_000n,
		);
		const result = verifyPersistedBranchLeaseRecord({
			lease: fixture.lease,
			escrowReserves: fixture.reserves,
			publicKeyPem: issuingPublicPem,
		});
		assert.ok(!result.intact);
		assert.ok(
			!result.intact && result.reason.includes("payload_sha256"),
			`неожиданная причина: ${!result.intact ? result.reason : "intact"}`,
		);
	});

	test("подпись чужим ключом не проходит проверку", () => {
		const foreign = generateKeyPairSync("ed25519");
		const fixture = signLeaseFixture(foreign.privateKey);
		// Верифицируем под ключом выпуска (как в бою), а не под чужим публичным.
		const result = verifyPersistedBranchLeaseRecord({
			lease: fixture.lease,
			escrowReserves: fixture.reserves,
			publicKeyPem: issuingPublicPem,
		});
		assert.ok(!result.intact);
		assert.ok(
			!result.intact && result.reason.includes("ed25519"),
			`неожиданная причина: ${!result.intact ? result.reason : "intact"}`,
		);
	});
});
