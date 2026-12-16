import {
	createHash,
	createPrivateKey,
	createPublicKey,
	generateKeyPairSync,
	sign,
	verify,
	type KeyObject,
} from "node:crypto";
import { and, asc, eq, inArray, ne, sql } from "drizzle-orm";
import type {
	BranchOfflineLeaseRefreshRequest,
	BranchOfflineLeaseRevokeRequest,
	BranchOfflineLeaseSettleRequest,
} from "@dental/shared";
import type { TenantDb } from "../../db/client.js";
import { clinics, organizations } from "../../db/schema/auth.js";
import { advanceDepositTaggings } from "../../db/schema/billingModules/billingPaymentsAndFiscalSchema.js";
import { familyGroups } from "../../db/schema/patientsSchema/loyaltyModules/familyGroupsTable.js";
import {
	branchDepositEscrowReserves,
	branchOfflineLeases,
	type BranchOfflineLeaseRow,
} from "../../db/schema/v3F1F2FiscalAndFleet.js";

interface LeaseKeypairBundle {
	readonly keyId: string;
	readonly privateKey: KeyObject;
	readonly publicKeyPem: string;
}

let cachedKeypair: LeaseKeypairBundle | null = null;

function getLeaseSigningBundle(): LeaseKeypairBundle {
	if (cachedKeypair) return cachedKeypair;

	const envPrivPem = process.env.DENTE_LEASE_SIGNING_PRIVATE_KEY_PEM;
	const envKeyId = process.env.DENTE_LEASE_SIGNING_KEY_ID ?? "dente-lease-ed25519-v1";
	if (envPrivPem && envPrivPem.trim() !== "") {
		const privateKey = createPrivateKey(envPrivPem);
		const publicKey = createPublicKey(privateKey);
		const publicKeyPem = publicKey.export({
			type: "spki",
			format: "pem",
		}).toString();
		cachedKeypair = { keyId: envKeyId, privateKey, publicKeyPem };
		return cachedKeypair;
	}

	const pair = generateKeyPairSync("ed25519");
	cachedKeypair = {
		keyId: envKeyId,
		privateKey: pair.privateKey,
		publicKeyPem: pair.publicKey.export({
			type: "spki",
			format: "pem",
		}).toString(),
	};
	return cachedKeypair;
}

export function buildCanonicalLeaseSigningPayload(payload: {
	readonly leaseId: string;
	readonly organizationId: string;
	readonly clinicId: string;
	readonly deviceId: string;
	readonly legalInn: string;
	readonly leaseEpoch: number;
	readonly issuedAtIso: string;
	readonly expiresAtIso: string;
	readonly maxOfflineReceipts: number;
	readonly escrowReserves: ReadonlyArray<{
		readonly walletSourceType: string;
		readonly walletId: string;
		readonly reserveKopecks: number;
	}>;
}): string {
	return JSON.stringify(payload);
}

export function verifyBranchLeaseSignature(params: {
	readonly canonicalPayload: string;
	readonly signatureB64: string;
	readonly publicKeyPem?: string | undefined;
}): boolean {
	const pem = params.publicKeyPem ?? getLeaseSigningBundle().publicKeyPem;
	const pubKey = createPublicKey(pem);
	return verify(
		null,
		Buffer.from(params.canonicalPayload, "utf8"),
		pubKey,
		Buffer.from(params.signatureB64, "base64"),
	);
}

export type LeaseSignatureIntegrityCheck =
	| { readonly intact: true }
	| { readonly intact: false; readonly reason: string };

/**
 * Rebuilds the canonical signing payload from the persisted lease row plus its
 * escrow reserves, then re-verifies both the payload SHA-256 and the stored
 * Ed25519 signature. Called on the money-moving path (settle) so a lease row
 * tampered in the database cannot silently move family/deposit money.
 */
export function verifyPersistedBranchLeaseRecord(params: {
	readonly lease: BranchOfflineLeaseRow;
	readonly escrowReserves: ReadonlyArray<{
		readonly walletSourceType: string;
		readonly walletId: string;
		readonly offlineSpendReserveKopecks: bigint | number;
	}>;
	readonly publicKeyPem?: string | undefined;
}): LeaseSignatureIntegrityCheck {
	// Same deterministic order as the issuing path: escrow requests are sorted
	// by walletId before reserves are written, so a stable sort reproduces the
	// exact signed payload from DB rows.
	const orderedReserves = [...params.escrowReserves].sort((a, b) =>
		a.walletId.localeCompare(b.walletId),
	);
	const canonicalPayload = buildCanonicalLeaseSigningPayload({
		leaseId: params.lease.id,
		organizationId: params.lease.organizationId,
		clinicId: params.lease.clinicId,
		deviceId: params.lease.deviceId,
		legalInn: params.lease.legalInn,
		leaseEpoch: params.lease.leaseEpoch,
		issuedAtIso: params.lease.issuedAt.toISOString(),
		expiresAtIso: params.lease.expiresAt.toISOString(),
		maxOfflineReceipts: params.lease.maxOfflineReceipts,
		escrowReserves: orderedReserves.map((r) => ({
			walletSourceType: r.walletSourceType,
			walletId: r.walletId,
			reserveKopecks: Number(r.offlineSpendReserveKopecks),
		})),
	});
	const recomputedSha256 = createHash("sha256")
		.update(canonicalPayload, "utf8")
		.digest("hex");
	if (recomputedSha256 !== params.lease.payloadSha256) {
		return {
			intact: false,
			reason: "payload_sha256 mismatch: the persisted lease payload was modified after signing",
		};
	}
	const signatureValid = verifyBranchLeaseSignature({
		canonicalPayload,
		signatureB64: params.lease.ed25519SignatureB64,
		publicKeyPem: params.publicKeyPem,
	});
	if (!signatureValid) {
		return {
			intact: false,
			reason: "ed25519 signature does not verify under the lease signing key",
		};
	}
	return { intact: true };
}

export class HybridBranchLeaseError extends Error {
	readonly code: string;
	readonly statusCode: number;

	constructor(code: string, message: string, statusCode = 409) {
		super(message);
		this.name = "HybridBranchLeaseError";
		this.code = code;
		this.statusCode = statusCode;
	}
}

/**
 * Issues/refreshes an Ed25519-signed branch offline lease and atomically partitions
 * patient/family deposits into branch_deposit_escrow_reserves with strict Cross-INN 54-FZ guard.
 */
export async function refreshBranchOfflineLeaseInTx(
	tx: TenantDb,
	organizationId: string,
	request: BranchOfflineLeaseRefreshRequest,
) {
	const clinicRows = await tx
		.select({
			id: clinics.id,
			legalInn: clinics.legalInn,
		})
		.from(clinics)
		.where(
			and(
				eq(clinics.id, request.clinicId),
				eq(clinics.organizationId, organizationId),
			),
		)
		.limit(1);

	const clinic = clinicRows[0];
	if (!clinic) {
		throw new HybridBranchLeaseError(
			"CLINIC_NOT_FOUND",
			`Clinic ${request.clinicId} not found in organization`,
			404,
		);
	}

	const orgRows = await tx
		.select({ inn: organizations.inn })
		.from(organizations)
		.where(eq(organizations.id, organizationId))
		.limit(1);

	const legalInn = clinic.legalInn?.trim() || orgRows[0]?.inn?.trim() || "";
	if (!legalInn) {
		throw new HybridBranchLeaseError(
			"BRANCH_LEGAL_INN_REQUIRED",
			"Legal INN must be configured on clinic or organization before issuing an offline lease",
			422,
		);
	}

	await tx.execute(
		sql`SELECT pg_advisory_xact_lock(hashtextextended(${`branch_lease:${organizationId}:${request.clinicId}:${request.deviceId}`}, 0))`,
	);

	// Expire any previous active leases for the same device/clinic cleanly (releasing unused reserves)
	const priorActive = await tx
		.select({
			id: branchOfflineLeases.id,
			leaseEpoch: branchOfflineLeases.leaseEpoch,
		})
		.from(branchOfflineLeases)
		.where(
			and(
				eq(branchOfflineLeases.organizationId, organizationId),
				eq(branchOfflineLeases.clinicId, request.clinicId),
				eq(branchOfflineLeases.deviceId, request.deviceId),
			),
		);

	let maxEpoch = 0;
	const activePriorIds: string[] = [];
	for (const row of priorActive) {
		if (row.leaseEpoch > maxEpoch) {
			maxEpoch = row.leaseEpoch;
		}
		activePriorIds.push(row.id);
	}

	if (activePriorIds.length > 0) {
		await tx
			.update(branchOfflineLeases)
			.set({
				status: "expired",
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(branchOfflineLeases.organizationId, organizationId),
					inArray(branchOfflineLeases.id, activePriorIds),
					eq(branchOfflineLeases.status, "active"),
				),
			);

		await tx
			.update(branchDepositEscrowReserves)
			.set({
				status: "released",
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(branchDepositEscrowReserves.organizationId, organizationId),
					inArray(branchDepositEscrowReserves.leaseId, activePriorIds),
					inArray(branchDepositEscrowReserves.status, ["reserved", "partially_spent"]),
				),
			);
	}

	const issuedAt = new Date();
	const expiresAt = new Date(issuedAt.getTime() + request.ttlMinutes * 60_000);
	const nextEpoch = maxEpoch + 1;

	// Lock requested wallets in deterministic ascending walletId order to prevent deadlocks
	const sortedRequests = [...request.escrowRequests].sort((a, b) =>
		a.walletId.localeCompare(b.walletId),
	);

	const escrowEntries: Array<{
		readonly walletSourceType: "family_group" | "patient_advance";
		readonly walletId: string;
		readonly sourceLegalInn: string;
		readonly reserveKopecks: number;
	}> = [];

	for (const item of sortedRequests) {
		await tx.execute(
			sql`SELECT pg_advisory_xact_lock(hashtextextended(${`${item.walletSourceType}:${item.walletId}`}, 0))`,
		);

		let walletBalanceBigInt = 0n;
		if (item.walletSourceType === "family_group") {
			const fgRows = await tx
				.select({
					id: familyGroups.id,
					balanceKopecks: familyGroups.balanceKopecks,
				})
				.from(familyGroups)
				.where(
					and(
						eq(familyGroups.id, item.walletId),
						eq(familyGroups.organizationId, organizationId),
					),
				)
				.orderBy(asc(familyGroups.id))
				.for("update");
			const fg = fgRows[0];
			if (!fg) {
				throw new HybridBranchLeaseError(
					"WALLET_NOT_FOUND",
					`Family group wallet ${item.walletId} not found`,
					404,
				);
			}
			walletBalanceBigInt = BigInt(fg.balanceKopecks);
		} else {
			const adtRows = await tx
				.select({
					id: advanceDepositTaggings.id,
					depositAmountKopecks: advanceDepositTaggings.depositAmountKopecks,
				})
				.from(advanceDepositTaggings)
				.where(
					and(
						eq(advanceDepositTaggings.id, item.walletId),
						eq(advanceDepositTaggings.organizationId, organizationId),
					),
				)
				.orderBy(asc(advanceDepositTaggings.id))
				.for("update");
			const adt = adtRows[0];
			if (!adt) {
				throw new HybridBranchLeaseError(
					"WALLET_NOT_FOUND",
					`Advance wallet ${item.walletId} not found`,
					404,
				);
			}
			walletBalanceBigInt = BigInt(adt.depositAmountKopecks);
		}

		// Check if wallet is currently reserved on ANOTHER clinic with a DIFFERENT legal INN
		const existingActiveReserves = await tx
			.select({
				id: branchDepositEscrowReserves.id,
				offlineSpendReserveKopecks:
					branchDepositEscrowReserves.offlineSpendReserveKopecks,
				spentOfflineKopecks:
					branchDepositEscrowReserves.spentOfflineKopecks,
				sourceLegalInn: branchDepositEscrowReserves.sourceLegalInn,
			})
			.from(branchDepositEscrowReserves)
			.where(
				and(
					eq(branchDepositEscrowReserves.organizationId, organizationId),
					eq(
						branchDepositEscrowReserves.walletSourceType,
						item.walletSourceType,
					),
					eq(branchDepositEscrowReserves.walletId, item.walletId),
					inArray(branchDepositEscrowReserves.status, [
						"reserved",
						"partially_spent",
					]),
				),
			)
			.orderBy(asc(branchDepositEscrowReserves.id))
			.for("update");

		let alreadyReserved = 0n;
		for (const resRow of existingActiveReserves) {
			if (resRow.sourceLegalInn !== legalInn) {
				throw new HybridBranchLeaseError(
					"ESCROW_CROSS_INN_VIOLATION",
					`Wallet ${item.walletId} is bound to INN ${resRow.sourceLegalInn}, incompatible with branch INN ${legalInn}`,
					409,
				);
			}
			const remainingReserve =
				resRow.offlineSpendReserveKopecks > resRow.spentOfflineKopecks
					? resRow.offlineSpendReserveKopecks - resRow.spentOfflineKopecks
					: 0n;
			alreadyReserved += remainingReserve;
		}

		const requested = BigInt(item.requestedReserveKopecks);
		const available = walletBalanceBigInt - alreadyReserved;
		if (requested > available) {
			throw new HybridBranchLeaseError(
				"ESCROW_INSUFFICIENT_WALLET_BALANCE",
				`Requested offline reserve ${requested.toString()} exceeds unreserved wallet balance ${available.toString()}`,
				409,
			);
		}

		escrowEntries.push({
			walletSourceType: item.walletSourceType,
			walletId: item.walletId,
			sourceLegalInn: legalInn,
			reserveKopecks: item.requestedReserveKopecks,
		});
	}

	const signingBundle = getLeaseSigningBundle();
	const insertedLeases = await tx
		.insert(branchOfflineLeases)
		.values({
			organizationId,
			clinicId: request.clinicId,
			deviceId: request.deviceId,
			legalInn,
			leaseEpoch: nextEpoch,
			status: "active",
			maxOfflineReceipts: request.maxOfflineReceipts,
			issuedAt,
			expiresAt,
			ed25519KeyId: signingBundle.keyId,
			ed25519SignatureB64: "pending",
			payloadSha256: "pending",
		})
		.returning();

	const lease = insertedLeases[0];
	if (!lease) {
		throw new Error("Failed to create branch_offline_leases record");
	}

	const canonicalPayload = buildCanonicalLeaseSigningPayload({
		leaseId: lease.id,
		organizationId,
		clinicId: request.clinicId,
		deviceId: request.deviceId,
		legalInn,
		leaseEpoch: nextEpoch,
		issuedAtIso: issuedAt.toISOString(),
		expiresAtIso: expiresAt.toISOString(),
		maxOfflineReceipts: request.maxOfflineReceipts,
		escrowReserves: escrowEntries.map((e) => ({
			walletSourceType: e.walletSourceType,
			walletId: e.walletId,
			reserveKopecks: e.reserveKopecks,
		})),
	});
	const payloadSha256 = createHash("sha256")
		.update(canonicalPayload, "utf8")
		.digest("hex");
	const signatureB64 = sign(
		null,
		Buffer.from(canonicalPayload, "utf8"),
		signingBundle.privateKey,
	).toString("base64");

	const updatedLeaseRows = await tx
		.update(branchOfflineLeases)
		.set({
			ed25519SignatureB64: signatureB64,
			payloadSha256,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(branchOfflineLeases.id, lease.id),
				eq(branchOfflineLeases.organizationId, organizationId),
			),
		)
		.returning();

	const persistedReserves =
		escrowEntries.length > 0
			? await tx
					.insert(branchDepositEscrowReserves)
					.values(
						escrowEntries.map((entry) => ({
							organizationId,
							leaseId: lease.id,
							clinicId: request.clinicId,
							walletSourceType: entry.walletSourceType,
							walletId: entry.walletId,
							sourceLegalInn: entry.sourceLegalInn,
							offlineSpendReserveKopecks: BigInt(entry.reserveKopecks),
							spentOfflineKopecks: 0n,
							status: "reserved",
						})),
					)
					.returning()
			: [];

	return {
		lease: updatedLeaseRows[0] ?? lease,
		reserves: persistedReserves,
		signingPublicKeyPem: signingBundle.publicKeyPem,
		canonicalPayload,
	};
}

/**
 * Atomically settles offline lease mutations against escrow reserves & wallets,
 * deduplicating settled_mutation_ids idempotently and flagging overdrafts safely.
 */
export async function settleBranchOfflineLeaseInTx(
	tx: TenantDb,
	organizationId: string,
	request: BranchOfflineLeaseSettleRequest,
) {
	const leaseRows = await tx
		.select()
		.from(branchOfflineLeases)
		.where(
			and(
				eq(branchOfflineLeases.id, request.leaseId),
				eq(branchOfflineLeases.organizationId, organizationId),
			),
		)
		.orderBy(asc(branchOfflineLeases.id))
		.for("update");

	const lease = leaseRows[0];
	if (!lease) {
		throw new HybridBranchLeaseError(
			"LEASE_NOT_FOUND",
			`Offline lease ${request.leaseId} not found`,
			404,
		);
	}

	// Signature integrity before ANY money moves: a lease row tampered in DB
	// (amounts, dates, signature) must fail loudly instead of settling against
	// escrow reserves it was never signed for.
	const persistedReservesForIntegrity = await tx
		.select({
			walletSourceType: branchDepositEscrowReserves.walletSourceType,
			walletId: branchDepositEscrowReserves.walletId,
			offlineSpendReserveKopecks:
				branchDepositEscrowReserves.offlineSpendReserveKopecks,
		})
		.from(branchDepositEscrowReserves)
		.where(
			and(
				eq(branchDepositEscrowReserves.leaseId, lease.id),
				eq(branchDepositEscrowReserves.organizationId, organizationId),
			),
		)
		.orderBy(asc(branchDepositEscrowReserves.id));
	const leaseIntegrity = verifyPersistedBranchLeaseRecord({
		lease,
		escrowReserves: persistedReservesForIntegrity,
	});
	if (!leaseIntegrity.intact) {
		throw new HybridBranchLeaseError(
			"LEASE_SIGNATURE_INVALID",
			`Offline lease ${lease.id} failed signature integrity check: ${leaseIntegrity.reason}`,
			409,
		);
	}

	const alreadySettledIds = new Set<string>(
		Array.isArray(lease.settledMutationIds)
			? lease.settledMutationIds.filter(
					(item): item is string => typeof item === "string",
				)
			: [],
	);

	const pendingMutations = request.mutations.filter(
		(m) => !alreadySettledIds.has(m.mutationId),
	);

	if (pendingMutations.length === 0 && lease.status === "settled") {
		const reserves = await tx
			.select()
			.from(branchDepositEscrowReserves)
			.where(
				and(
					eq(branchDepositEscrowReserves.leaseId, lease.id),
					eq(branchDepositEscrowReserves.organizationId, organizationId),
				),
			);
		return {
			lease,
			reserves,
			idempotentReplay: true,
			overdraftDetected: false,
		};
	}

	const reserveRows = await tx
		.select()
		.from(branchDepositEscrowReserves)
		.where(
			and(
				eq(branchDepositEscrowReserves.leaseId, lease.id),
				eq(branchDepositEscrowReserves.organizationId, organizationId),
			),
		)
		.orderBy(asc(branchDepositEscrowReserves.id))
		.for("update");

	let overdraftDetected = false;
	const newMutationIds = new Set(alreadySettledIds);

	if (lease.status === "revoked" || lease.status === "expired") {
		if (pendingMutations.length > 0) {
			overdraftDetected = true;
			const updatedRevoked = await tx
				.update(branchOfflineLeases)
				.set({
					status: "overdraft_reconciliation",
					settledMutationIds: Array.from(
						new Set([
							...alreadySettledIds,
							...pendingMutations.map((m) => m.mutationId),
						]),
					),
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(branchOfflineLeases.id, lease.id),
						eq(branchOfflineLeases.organizationId, organizationId),
					),
				)
				.returning();
			return {
				lease: updatedRevoked[0] ?? lease,
				reserves: reserveRows,
				idempotentReplay: false,
				overdraftDetected: true,
			};
		}
	}

	const reserveSpentAccumulator = new Map<string, bigint>();
	for (const r of reserveRows) {
		reserveSpentAccumulator.set(r.id, BigInt(r.spentOfflineKopecks));
	}

	const orderedMutations = [...pendingMutations].sort((a, b) =>
		a.walletId.localeCompare(b.walletId),
	);

	for (const mutation of orderedMutations) {
		newMutationIds.add(mutation.mutationId);
		const reserve = reserveRows.find(
			(r) =>
				r.walletSourceType === mutation.walletSourceType &&
				r.walletId === mutation.walletId,
		);

		const spentBigInt = BigInt(mutation.spentKopecks);
		if (
			!reserve ||
			reserve.status === "released" ||
			reserve.status === "overdraft_reconciliation"
		) {
			overdraftDetected = true;
			continue;
		}

		const currentSpent =
			reserveSpentAccumulator.get(reserve.id) ?? BigInt(reserve.spentOfflineKopecks);
		const totalReserve = BigInt(reserve.offlineSpendReserveKopecks);
		const nextSpent = currentSpent + spentBigInt;

		if (nextSpent > totalReserve) {
			overdraftDetected = true;
			await tx
				.update(branchDepositEscrowReserves)
				.set({
					status: "overdraft_reconciliation",
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(branchDepositEscrowReserves.id, reserve.id),
						eq(branchDepositEscrowReserves.organizationId, organizationId),
					),
				);
			continue;
		}

		reserveSpentAccumulator.set(reserve.id, nextSpent);

		if (mutation.walletSourceType === "family_group") {
			await tx
				.update(familyGroups)
				.set({
					balanceKopecks: sql`GREATEST(0, ${familyGroups.balanceKopecks} - ${Number(spentBigInt)})`,
					balance: sql`ROUND(GREATEST(0, ${familyGroups.balanceKopecks} - ${Number(spentBigInt)})::numeric / 100.0, 2)`,
					updatedAt: new Date(),
				})
				.where(
					and(
						eq(familyGroups.id, mutation.walletId),
						eq(familyGroups.organizationId, organizationId),
					),
				);
		} else {
			await tx
				.update(advanceDepositTaggings)
				.set({
					depositAmountKopecks: sql`GREATEST(0, ${advanceDepositTaggings.depositAmountKopecks} - ${Number(spentBigInt)})`,
				})
				.where(
					and(
						eq(advanceDepositTaggings.id, mutation.walletId),
						eq(advanceDepositTaggings.organizationId, organizationId),
					),
				);
		}

		const nextReserveStatus = request.releaseUnusedEscrow
			? "settled"
			: nextSpent < totalReserve
				? "partially_spent"
				: "settled";

		await tx
			.update(branchDepositEscrowReserves)
			.set({
				spentOfflineKopecks: nextSpent,
				status: nextReserveStatus,
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(branchDepositEscrowReserves.id, reserve.id),
					eq(branchDepositEscrowReserves.organizationId, organizationId),
				),
			);
	}

	if (request.releaseUnusedEscrow && !overdraftDetected) {
		await tx
			.update(branchDepositEscrowReserves)
			.set({
				status: "settled",
				updatedAt: new Date(),
			})
			.where(
				and(
					eq(branchDepositEscrowReserves.leaseId, lease.id),
					eq(branchDepositEscrowReserves.organizationId, organizationId),
					ne(branchDepositEscrowReserves.status, "overdraft_reconciliation"),
				),
			);
	}

	const finalLeaseStatus = overdraftDetected
		? "overdraft_reconciliation"
		: request.releaseUnusedEscrow
			? "settled"
			: lease.status;

	const updatedLeases = await tx
		.update(branchOfflineLeases)
		.set({
			status: finalLeaseStatus,
			settledAt: finalLeaseStatus === "settled" ? new Date() : lease.settledAt,
			settledMutationIds: Array.from(newMutationIds),
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(branchOfflineLeases.id, lease.id),
				eq(branchOfflineLeases.organizationId, organizationId),
			),
		)
		.returning();

	const updatedReserves = await tx
		.select()
		.from(branchDepositEscrowReserves)
		.where(
			and(
				eq(branchDepositEscrowReserves.leaseId, lease.id),
				eq(branchDepositEscrowReserves.organizationId, organizationId),
			),
		);

	return {
		lease: updatedLeases[0] ?? lease,
		reserves: updatedReserves,
		idempotentReplay: false,
		overdraftDetected,
	};
}

export async function revokeBranchOfflineLeaseInTx(
	tx: TenantDb,
	organizationId: string,
	request: BranchOfflineLeaseRevokeRequest,
) {
	const updatedLeases = await tx
		.update(branchOfflineLeases)
		.set({
			status: "revoked",
			revokedAt: new Date(),
			revocationReason: request.reason,
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(branchOfflineLeases.id, request.leaseId),
				eq(branchOfflineLeases.organizationId, organizationId),
			),
		)
		.returning();

	const lease = updatedLeases[0];
	if (!lease) {
		throw new HybridBranchLeaseError(
			"LEASE_NOT_FOUND",
			`Offline lease ${request.leaseId} not found`,
			404,
		);
	}

	const releasedReserves = await tx
		.update(branchDepositEscrowReserves)
		.set({
			status: "released",
			updatedAt: new Date(),
		})
		.where(
			and(
				eq(branchDepositEscrowReserves.leaseId, lease.id),
				eq(branchDepositEscrowReserves.organizationId, organizationId),
				inArray(branchDepositEscrowReserves.status, ["reserved", "partially_spent"]),
			),
		)
		.returning();

	return {
		lease,
		releasedReserves,
	};
}
