import { logger } from "../../../utils/logger";
import type { CachedPatientCard, PriceList804nItem } from "../types";
import {
	isRecordObject,
	type SqliteIndexedPatientRecord,
	type SqliteIndexedServiceRecord,
	type SqliteOpfsSnapshotPayload,
	type SqliteTombstoneInput,
} from "./types";

const OPFS_JOURNAL_MAGIC = "DSQLFTS1";
const OPFS_MAGIC_BYTE_LEN = 8;
const FRAME_HEADER_BYTE_LEN = 5; // 1 byte tag + 4 bytes uint32 LE length

export const FRAME_TAG_UPSERT_PATIENTS = 1;
export const FRAME_TAG_UPSERT_SERVICES = 2;
export const FRAME_TAG_DELETE_TOMBSTONES = 3;
export const FRAME_TAG_FULL_SNAPSHOT = 4;

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder();

const PATIENT_TOMBSTONE_KINDS = new Set([
	"patient",
	"patient_administrative_profile",
	"patient_card",
	"patient_card_043",
]);

const SERVICE_TOMBSTONE_KINDS = new Set([
	"service_catalog_item",
	"service_item",
	"pricelist",
	"pricelist_804n",
]);

interface IndexedPatientSlot {
	readonly docId: number;
	readonly patientId: string;
	readonly organizationId: string | undefined;
	readonly fullName: string;
	readonly phone: string;
	readonly birthDate: string | undefined;
	readonly card043: CachedPatientCard["card043"] | undefined;
	readonly odontogram: Record<string, unknown> | undefined;
	readonly cachedAt: string;
	readonly cachedAtMs: number;
	readonly fullNameNorm: string;
	readonly phoneDigits: string;
}

interface IndexedServiceSlot {
	readonly docId: number;
	readonly storageKey: string;
	readonly id: string | undefined;
	readonly code804n: string;
	readonly name: string;
	readonly title: string | undefined;
	readonly category: string | undefined;
	readonly priceRub: number;
	readonly priceKopecks: number;
	readonly unit: string | undefined;
	readonly isActive: boolean | undefined;
	readonly organizationId: string | undefined;
	readonly codeNorm: string;
	readonly nameNorm: string;
	readonly categoryNorm: string;
}

type IndexKey = number | string;

export function normalizeSearchText(raw: string): string {
	return raw.trim().toLowerCase().replace(/ё/g, "е");
}

export function extractPhoneDigits(raw: string): string {
	let out = "";
	for (let i = 0; i < raw.length; i++) {
		const code = raw.charCodeAt(i);
		if (code >= 48 && code <= 57) {
			out += raw[i] ?? "";
		}
	}
	return out;
}

function makeTrigramKey(s: string, offset: number): IndexKey {
	const c0 = s.charCodeAt(offset);
	const c1 = s.charCodeAt(offset + 1);
	const c2 = s.charCodeAt(offset + 2);
	if (c0 < 4096 && c1 < 4096 && c2 < 4096) {
		return (c0 * 4096 + c1) * 4096 + c2;
	}
	return s.slice(offset, offset + 3);
}

function makeBigramKey(s: string, offset: number): IndexKey {
	const c0 = s.charCodeAt(offset);
	const c1 = s.charCodeAt(offset + 1);
	if (c0 < 4096 && c1 < 4096) {
		return -(c0 * 4096 + c1 + 1);
	}
	return `2:${s.slice(offset, offset + 2)}`;
}

function appendToSortedPostingList(
	index: Map<IndexKey, number[]>,
	key: IndexKey,
	docId: number,
): void {
	const existing = index.get(key);
	if (!existing) {
		index.set(key, [docId]);
		return;
	}
	const last = existing[existing.length - 1];
	if (last !== docId) {
		existing.push(docId);
	}
}

function binarySearchIncludes(sortedArr: readonly number[], target: number): boolean {
	let lo = 0;
	let hi = sortedArr.length - 1;
	while (lo <= hi) {
		const mid = (lo + hi) >>> 1;
		const val = sortedArr[mid];
		if (val === undefined) return false;
		if (val === target) return true;
		if (val < target) {
			lo = mid + 1;
		} else {
			hi = mid - 1;
		}
	}
	return false;
}

function splitTokens(norm: string): string[] {
	const tokens: string[] = [];
	let start = -1;
	for (let i = 0; i <= norm.length; i++) {
		const ch = i < norm.length ? norm.charCodeAt(i) : 32;
		const isDelim =
			ch === 32 ||
			ch === 9 ||
			ch === 10 ||
			ch === 13 ||
			ch === 44 ||
			ch === 59 ||
			ch === 47 ||
			ch === 40 ||
			ch === 41;
		if (isDelim) {
			if (start !== -1 && i > start) {
				tokens.push(norm.slice(start, i));
				start = -1;
			}
		} else if (start === -1) {
			start = i;
		}
	}
	return tokens;
}

function hasAnyLetter(raw: string): boolean {
	for (let i = 0; i < raw.length; i++) {
		const code = raw.charCodeAt(i);
		if (
			(code >= 97 && code <= 122) ||
			(code >= 65 && code <= 90) ||
			(code >= 1040 && code <= 1105)
		) {
			return true;
		}
	}
	return false;
}

function addTextToInvertedIndexes(
	textNorm: string,
	docId: number,
	trigramIndex: Map<IndexKey, number[]>,
	bigramIndex: Map<IndexKey, number[]>,
	seenTrigrams: Set<IndexKey>,
	seenBigrams: Set<IndexKey>,
): void {
	if (!textNorm) return;

	if (textNorm.length >= 3) {
		for (let i = 0; i <= textNorm.length - 3; i++) {
			const c0 = textNorm.charCodeAt(i);
			const c1 = textNorm.charCodeAt(i + 1);
			const c2 = textNorm.charCodeAt(i + 2);
			if (c0 === 32 || c1 === 32 || c2 === 32) continue;
			const key = makeTrigramKey(textNorm, i);
			if (!seenTrigrams.has(key)) {
				seenTrigrams.add(key);
				appendToSortedPostingList(trigramIndex, key, docId);
			}
		}
	}

	// Index word/code 2-char prefixes + code segments (after '.' or '-') for instant short queries
	let atTokenStart = true;
	for (let i = 0; i < textNorm.length - 1; i++) {
		const c0 = textNorm.charCodeAt(i);
		const isBoundary = c0 === 32 || c0 === 46 || c0 === 45 || c0 === 47 || c0 === 95;
		if (isBoundary) {
			atTokenStart = true;
			continue;
		}
		if (atTokenStart) {
			const c1 = textNorm.charCodeAt(i + 1);
			if (c1 !== 32 && c1 !== 46 && c1 !== 45) {
				const bKey = makeBigramKey(textNorm, i);
				if (!seenBigrams.has(bKey)) {
					seenBigrams.add(bKey);
					appendToSortedPostingList(bigramIndex, bKey, docId);
				}
			}
			atTokenStart = false;
		}
	}
}

function collectQueryKeys(
	tokens: readonly string[],
	isPatientQuery: boolean,
): { readonly trigramKeys: IndexKey[]; readonly bigramKeys: IndexKey[]; readonly phoneDigitsQuery: string } {
	const trigramKeys: IndexKey[] = [];
	const bigramKeys: IndexKey[] = [];
	const seenTri = new Set<IndexKey>();
	const seenBi = new Set<IndexKey>();
	let phoneDigitsQuery = "";

	for (const token of tokens) {
		let effective = token;
		if (isPatientQuery && !hasAnyLetter(token)) {
			const digits = extractPhoneDigits(token);
			if (digits.length > 0) {
				phoneDigitsQuery = digits;
				effective =
					digits.length >= 4 && (digits.startsWith("7") || digits.startsWith("8"))
						? digits.slice(1)
						: digits;
			}
		}

		if (effective.length >= 3) {
			for (let i = 0; i <= effective.length - 3; i++) {
				const key = makeTrigramKey(effective, i);
				if (!seenTri.has(key)) {
					seenTri.add(key);
					trigramKeys.push(key);
				}
			}
		} else if (effective.length === 2) {
			const bKey = makeBigramKey(effective, 0);
			if (!seenBi.has(bKey)) {
				seenBi.add(bKey);
				bigramKeys.push(bKey);
			}
		}
	}

	return { trigramKeys, bigramKeys, phoneDigitsQuery };
}

function intersectPostingLists(lists: readonly (readonly number[])[]): number[] {
	if (lists.length === 0) return [];
	const ordered = [...lists].sort((a, b) => a.length - b.length);
	const smallest = ordered[0];
	if (!smallest || smallest.length === 0) return [];
	if (ordered.length === 1) return [...smallest];

	const matches: number[] = [];
	for (let i = 0; i < smallest.length; i++) {
		const docId = smallest[i];
		if (docId === undefined) continue;
		let inAll = true;
		for (let j = 1; j < ordered.length; j++) {
			const other = ordered[j];
			if (!other || !binarySearchIncludes(other, docId)) {
				inAll = false;
				break;
			}
		}
		if (inAll) {
			matches.push(docId);
		}
	}
	return matches;
}

export class SqliteFtsCore {
	private patientDocs: Array<IndexedPatientSlot | null> = [];
	private serviceDocs: Array<IndexedServiceSlot | null> = [];
	private patientKeyToDocId = new Map<string, number>();
	private serviceKeyToDocId = new Map<string, number>();
	private serviceAliasToKeys = new Map<string, Set<string>>();

	private patientTrigramIndex = new Map<IndexKey, number[]>();
	private patientBigramIndex = new Map<IndexKey, number[]>();
	private serviceTrigramIndex = new Map<IndexKey, number[]>();
	private serviceBigramIndex = new Map<IndexKey, number[]>();

	private livePatientsCount = 0;
	private liveServicesCount = 0;
	private tombstonesApplied = 0;
	private deletedSlots = 0;

	private readonly reusableSeenTri = new Set<IndexKey>();
	private readonly reusableSeenBi = new Set<IndexKey>();

	public getCounts(): {
		readonly patientsCount: number;
		readonly servicesCount: number;
		readonly tombstonesAppliedCount: number;
		readonly deletedSlotsCount: number;
		readonly totalSlotsCount: number;
	} {
		return {
			patientsCount: this.livePatientsCount,
			servicesCount: this.liveServicesCount,
			tombstonesAppliedCount: this.tombstonesApplied,
			deletedSlotsCount: this.deletedSlots,
			totalSlotsCount: this.patientDocs.length + this.serviceDocs.length,
		};
	}

	public needsCompaction(): boolean {
		const total = this.patientDocs.length + this.serviceDocs.length;
		return total > 500 && this.deletedSlots > total * 0.25;
	}

	public clear(): void {
		this.patientDocs = [];
		this.serviceDocs = [];
		this.patientKeyToDocId.clear();
		this.serviceKeyToDocId.clear();
		this.serviceAliasToKeys.clear();
		this.patientTrigramIndex.clear();
		this.patientBigramIndex.clear();
		this.serviceTrigramIndex.clear();
		this.serviceBigramIndex.clear();
		this.livePatientsCount = 0;
		this.liveServicesCount = 0;
		this.tombstonesApplied = 0;
		this.deletedSlots = 0;
	}

	public upsertPatients(records: readonly SqliteIndexedPatientRecord[]): number {
		let count = 0;
		for (let i = 0; i < records.length; i++) {
			const rec = records[i];
			if (!rec || !rec.patientId) continue;

			const prevDocId = this.patientKeyToDocId.get(rec.patientId);
			if (prevDocId !== undefined) {
				if (this.patientDocs[prevDocId] !== null) {
					this.patientDocs[prevDocId] = null;
					this.livePatientsCount = Math.max(0, this.livePatientsCount - 1);
					this.deletedSlots++;
				}
			}

			const docId = this.patientDocs.length;
			const fullName = rec.fullName || "";
			const phone = rec.phone || "";
			const fullNameNorm = normalizeSearchText(fullName);
			const phoneDigits = extractPhoneDigits(phone);
			const nowMs = rec.cachedAtMs ?? Date.now();

			const slot: IndexedPatientSlot = {
				docId,
				patientId: rec.patientId,
				organizationId: rec.organizationId,
				fullName,
				phone,
				birthDate: rec.birthDate,
				card043: rec.card043,
				odontogram: rec.odontogram,
				cachedAt: rec.cachedAt ?? new Date(nowMs).toISOString(),
				cachedAtMs: nowMs,
				fullNameNorm,
				phoneDigits,
			};

			this.patientDocs.push(slot);
			this.patientKeyToDocId.set(rec.patientId, docId);
			this.livePatientsCount++;
			count++;

			this.reusableSeenTri.clear();
			this.reusableSeenBi.clear();
			addTextToInvertedIndexes(
				fullNameNorm,
				docId,
				this.patientTrigramIndex,
				this.patientBigramIndex,
				this.reusableSeenTri,
				this.reusableSeenBi,
			);
			if (phoneDigits.length >= 2) {
				addTextToInvertedIndexes(
					phoneDigits,
					docId,
					this.patientTrigramIndex,
					this.patientBigramIndex,
					this.reusableSeenTri,
					this.reusableSeenBi,
				);
			}
		}
		return count;
	}

	private registerServiceAlias(alias: string | undefined, storageKey: string): void {
		if (!alias) return;
		const trimmed = alias.trim();
		if (!trimmed) return;
		let set = this.serviceAliasToKeys.get(trimmed);
		if (!set) {
			set = new Set();
			this.serviceAliasToKeys.set(trimmed, set);
		}
		set.add(storageKey);
	}

	public upsertServices(records: readonly SqliteIndexedServiceRecord[]): number {
		let count = 0;
		for (let i = 0; i < records.length; i++) {
			const rec = records[i];
			if (!rec) continue;
			const storageKey = (rec.id && rec.id.trim()) || rec.code804n.trim();
			if (!storageKey) continue;

			const prevDocId = this.serviceKeyToDocId.get(storageKey);
			if (prevDocId !== undefined && this.serviceDocs[prevDocId] !== null) {
				this.serviceDocs[prevDocId] = null;
				this.liveServicesCount = Math.max(0, this.liveServicesCount - 1);
				this.deletedSlots++;
			}

			const docId = this.serviceDocs.length;
			const displayName = rec.name || rec.title || "";
			const code804n = rec.code804n || "";
			const category = rec.category;

			const codeNorm = normalizeSearchText(code804n);
			const nameNorm = normalizeSearchText(
				rec.title && rec.title !== displayName ? `${displayName} ${rec.title}` : displayName,
			);
			const categoryNorm = category ? normalizeSearchText(category) : "";

			const slot: IndexedServiceSlot = {
				docId,
				storageKey,
				id: rec.id,
				code804n,
				name: displayName,
				title: rec.title,
				category,
				priceRub: rec.priceRub,
				priceKopecks: rec.priceKopecks,
				unit: rec.unit,
				isActive: rec.isActive,
				organizationId: rec.organizationId,
				codeNorm,
				nameNorm,
				categoryNorm,
			};

			this.serviceDocs.push(slot);
			this.serviceKeyToDocId.set(storageKey, docId);
			this.registerServiceAlias(rec.id, storageKey);
			this.registerServiceAlias(code804n, storageKey);
			this.liveServicesCount++;
			count++;

			this.reusableSeenTri.clear();
			this.reusableSeenBi.clear();
			addTextToInvertedIndexes(
				codeNorm,
				docId,
				this.serviceTrigramIndex,
				this.serviceBigramIndex,
				this.reusableSeenTri,
				this.reusableSeenBi,
			);
			addTextToInvertedIndexes(
				nameNorm,
				docId,
				this.serviceTrigramIndex,
				this.serviceBigramIndex,
				this.reusableSeenTri,
				this.reusableSeenBi,
			);
			if (categoryNorm) {
				addTextToInvertedIndexes(
					categoryNorm,
					docId,
					this.serviceTrigramIndex,
					this.serviceBigramIndex,
					this.reusableSeenTri,
					this.reusableSeenBi,
				);
			}
		}
		return count;
	}

	private deleteServiceByStorageKey(storageKey: string): boolean {
		const docId = this.serviceKeyToDocId.get(storageKey);
		if (docId === undefined) return false;
		const slot = this.serviceDocs[docId];
		if (!slot) {
			this.serviceKeyToDocId.delete(storageKey);
			return false;
		}
		this.serviceDocs[docId] = null;
		this.serviceKeyToDocId.delete(storageKey);
		this.liveServicesCount = Math.max(0, this.liveServicesCount - 1);
		this.deletedSlots++;

		if (slot.id) {
			this.serviceAliasToKeys.get(slot.id)?.delete(storageKey);
		}
		if (slot.code804n) {
			this.serviceAliasToKeys.get(slot.code804n)?.delete(storageKey);
		}
		return true;
	}

	public deleteTombstones(tombstones: readonly SqliteTombstoneInput[]): number {
		let deletedCount = 0;
		for (const tomb of tombstones) {
			const kind = tomb.entityKind.trim().toLowerCase();
			const targetId = tomb.entityId.trim();
			if (!targetId) continue;

			if (!kind || PATIENT_TOMBSTONE_KINDS.has(kind)) {
				const patDocId = this.patientKeyToDocId.get(targetId);
				if (patDocId !== undefined) {
					if (this.patientDocs[patDocId] !== null) {
						this.patientDocs[patDocId] = null;
						this.livePatientsCount = Math.max(0, this.livePatientsCount - 1);
						this.deletedSlots++;
						deletedCount++;
					}
					this.patientKeyToDocId.delete(targetId);
				}
			}

			if (!kind || SERVICE_TOMBSTONE_KINDS.has(kind)) {
				const directHit = this.deleteServiceByStorageKey(targetId);
				if (directHit) deletedCount++;

				const aliasKeys = this.serviceAliasToKeys.get(targetId);
				if (aliasKeys && aliasKeys.size > 0) {
					for (const key of Array.from(aliasKeys)) {
						if (this.deleteServiceByStorageKey(key)) {
							deletedCount++;
						}
					}
					this.serviceAliasToKeys.delete(targetId);
				}
			}
		}
		this.tombstonesApplied += deletedCount;
		return deletedCount;
	}

	public searchPatients(query: string, limit = 50): CachedPatientCard[] {
		const maxResults = Math.max(1, limit);
		const qNorm = normalizeSearchText(query || "");
		if (!qNorm) {
			const out: CachedPatientCard[] = [];
			for (let i = 0; i < this.patientDocs.length && out.length < maxResults; i++) {
				const doc = this.patientDocs[i];
				if (doc) out.push(this.toCachedPatientCard(doc));
			}
			return out;
		}

		const tokens = splitTokens(qNorm);
		if (tokens.length === 0) return [];

		const { trigramKeys, bigramKeys, phoneDigitsQuery } = collectQueryKeys(tokens, true);
		const candidateIds = this.resolveCandidates(
			trigramKeys,
			bigramKeys,
			this.patientTrigramIndex,
			this.patientBigramIndex,
			this.patientDocs,
		);

		const digitsNeedle =
			phoneDigitsQuery.length >= 4 && (phoneDigitsQuery.startsWith("7") || phoneDigitsQuery.startsWith("8"))
				? phoneDigitsQuery.slice(1)
				: phoneDigitsQuery;

		const scored: Array<{ readonly score: number; readonly card: CachedPatientCard }> = [];
		const scanLimit = candidateIds ? candidateIds.length : this.patientDocs.length;

		for (let i = 0; i < scanLimit; i++) {
			const docId = candidateIds ? candidateIds[i] : i;
			if (docId === undefined) continue;
			const doc = this.patientDocs[docId];
			if (!doc) continue;

			let allMatched = true;
			let score = 0;

			for (const token of tokens) {
				if (doc.fullNameNorm.includes(token)) {
					score += doc.fullNameNorm.startsWith(token) ? 10 : 5;
					continue;
				}
				const tokenDigits = !hasAnyLetter(token) ? extractPhoneDigits(token) : "";
				if (tokenDigits.length > 0 && doc.phoneDigits) {
					const effectiveNeedle =
						tokenDigits.length >= 4 && (tokenDigits.startsWith("7") || tokenDigits.startsWith("8"))
							? tokenDigits.slice(1)
							: tokenDigits;
					if (doc.phoneDigits.includes(tokenDigits) || (effectiveNeedle && doc.phoneDigits.includes(effectiveNeedle))) {
						score += doc.phoneDigits.endsWith(tokenDigits) ? 9 : 6;
						continue;
					}
				}
				if (digitsNeedle && doc.phoneDigits.includes(digitsNeedle)) {
					score += 6;
					continue;
				}
				allMatched = false;
				break;
			}

			if (allMatched) {
				scored.push({ score, card: this.toCachedPatientCard(doc) });
				if (!candidateIds && scored.length >= maxResults * 4) {
					break;
				}
			}
		}

		scored.sort((a, b) => b.score - a.score);
		return scored.slice(0, maxResults).map((entry) => entry.card);
	}

	public searchServices(query: string, limit = 50): PriceList804nItem[] {
		const maxResults = Math.max(1, limit);
		const qNorm = normalizeSearchText(query || "");
		if (!qNorm) {
			const out: PriceList804nItem[] = [];
			for (let i = 0; i < this.serviceDocs.length && out.length < maxResults; i++) {
				const doc = this.serviceDocs[i];
				if (doc) out.push(this.toPriceListItem(doc));
			}
			return out;
		}

		const tokens = splitTokens(qNorm);
		if (tokens.length === 0) return [];

		const { trigramKeys, bigramKeys } = collectQueryKeys(tokens, false);
		const candidateIds = this.resolveCandidates(
			trigramKeys,
			bigramKeys,
			this.serviceTrigramIndex,
			this.serviceBigramIndex,
			this.serviceDocs,
		);

		const scored: Array<{ readonly score: number; readonly item: PriceList804nItem }> = [];
		const scanLimit = candidateIds ? candidateIds.length : this.serviceDocs.length;

		for (let i = 0; i < scanLimit; i++) {
			const docId = candidateIds ? candidateIds[i] : i;
			if (docId === undefined) continue;
			const doc = this.serviceDocs[docId];
			if (!doc) continue;

			let allMatched = true;
			let score = 0;

			for (const token of tokens) {
				if (doc.codeNorm.includes(token)) {
					score += doc.codeNorm === token ? 25 : doc.codeNorm.startsWith(token) ? 15 : 8;
					continue;
				}
				if (doc.nameNorm.includes(token)) {
					score += doc.nameNorm.startsWith(token) ? 10 : 5;
					continue;
				}
				if (doc.categoryNorm.includes(token)) {
					score += 3;
					continue;
				}
				allMatched = false;
				break;
			}

			if (allMatched) {
				scored.push({ score, item: this.toPriceListItem(doc) });
				if (!candidateIds && scored.length >= maxResults * 4) {
					break;
				}
			}
		}

		scored.sort((a, b) => b.score - a.score);
		return scored.slice(0, maxResults).map((entry) => entry.item);
	}

	private resolveCandidates<T>(
		trigramKeys: readonly IndexKey[],
		bigramKeys: readonly IndexKey[],
		trigramIndex: Map<IndexKey, number[]>,
		bigramIndex: Map<IndexKey, number[]>,
		_docs: readonly (T | null)[],
	): number[] | null {
		if (trigramKeys.length > 0) {
			const lists: number[][] = [];
			for (const key of trigramKeys) {
				const list = trigramIndex.get(key);
				if (!list || list.length === 0) {
					return [];
				}
				lists.push(list);
			}
			return intersectPostingLists(lists);
		}

		if (bigramKeys.length > 0) {
			const lists: number[][] = [];
			for (const key of bigramKeys) {
				const list = bigramIndex.get(key);
				if (!list || list.length === 0) {
					return [];
				}
				lists.push(list);
			}
			return intersectPostingLists(lists);
		}

		return null;
	}

	public exportSnapshot(): SqliteOpfsSnapshotPayload {
		const patients: SqliteIndexedPatientRecord[] = [];
		for (const doc of this.patientDocs) {
			if (!doc) continue;
			patients.push({
				patientId: doc.patientId,
				fullName: doc.fullName,
				phone: doc.phone || undefined,
				birthDate: doc.birthDate,
				organizationId: doc.organizationId,
				card043: doc.card043,
				odontogram: doc.odontogram,
				cachedAt: doc.cachedAt,
				cachedAtMs: doc.cachedAtMs,
			});
		}
		const services: SqliteIndexedServiceRecord[] = [];
		for (const doc of this.serviceDocs) {
			if (!doc) continue;
			services.push({
				id: doc.id,
				code804n: doc.code804n,
				name: doc.name,
				title: doc.title,
				category: doc.category,
				priceRub: doc.priceRub,
				priceKopecks: doc.priceKopecks,
				unit: doc.unit,
				isActive: doc.isActive,
				organizationId: doc.organizationId,
			});
		}
		return { patients, services };
	}

	public compact(): void {
		const snapshot = this.exportSnapshot();
		const appliedTombstones = this.tombstonesApplied;
		this.clear();
		this.upsertPatients(snapshot.patients);
		this.upsertServices(snapshot.services);
		this.tombstonesApplied = appliedTombstones;
	}

	private toCachedPatientCard(doc: IndexedPatientSlot): CachedPatientCard {
		return {
			patientId: doc.patientId,
			organizationId: doc.organizationId,
			personalInfo: {
				fullName: doc.fullName,
				phone: doc.phone || undefined,
				birthDate: doc.birthDate,
			},
			card043: doc.card043,
			odontogram: doc.odontogram,
			cachedAt: doc.cachedAt,
			cachedAtMs: doc.cachedAtMs,
		};
	}

	private toPriceListItem(doc: IndexedServiceSlot): PriceList804nItem {
		return {
			code804n: doc.code804n,
			name: doc.name,
			category: doc.category,
			priceRub: doc.priceRub,
			priceKopecks: doc.priceKopecks,
			unit: doc.unit,
			isActive: doc.isActive,
		};
	}
}

export function encodeOpfsMagicHeader(): Uint8Array {
	return textEncoder.encode(OPFS_JOURNAL_MAGIC);
}

export function encodeOpfsFrame(frameTag: number, payload: unknown): Uint8Array {
	const jsonBytes = textEncoder.encode(JSON.stringify(payload));
	const frame = new Uint8Array(FRAME_HEADER_BYTE_LEN + jsonBytes.byteLength);
	const view = new DataView(frame.buffer, frame.byteOffset, frame.byteLength);
	frame[0] = frameTag & 0xff;
	view.setUint32(1, jsonBytes.byteLength, true);
	frame.set(jsonBytes, FRAME_HEADER_BYTE_LEN);
	return frame;
}

export function encodeOpfsFullSnapshotFile(snapshot: SqliteOpfsSnapshotPayload): Uint8Array {
	const header = encodeOpfsMagicHeader();
	const frame = encodeOpfsFrame(FRAME_TAG_FULL_SNAPSHOT, snapshot);
	const out = new Uint8Array(header.byteLength + frame.byteLength);
	out.set(header, 0);
	out.set(frame, header.byteLength);
	return out;
}

function isPatientRecordLike(val: unknown): val is SqliteIndexedPatientRecord {
	if (!isRecordObject(val)) return false;
	return typeof val.patientId === "string" && typeof val.fullName === "string";
}

function isServiceRecordLike(val: unknown): val is SqliteIndexedServiceRecord {
	if (!isRecordObject(val)) return false;
	return (
		typeof val.code804n === "string" &&
		typeof val.name === "string" &&
		typeof val.priceRub === "number" &&
		typeof val.priceKopecks === "number"
	);
}

function isTombstoneRecordLike(val: unknown): val is SqliteTombstoneInput {
	if (!isRecordObject(val)) return false;
	return typeof val.entityKind === "string" && typeof val.entityId === "string";
}

export function replayOpfsJournalBytes(
	core: SqliteFtsCore,
	bytes: Uint8Array,
): { readonly validBytesOffset: number } {
	if (bytes.byteLength < OPFS_MAGIC_BYTE_LEN) {
		return { validBytesOffset: 0 };
	}
	const magic = textDecoder.decode(bytes.subarray(0, OPFS_MAGIC_BYTE_LEN));
	if (magic !== OPFS_JOURNAL_MAGIC) {
		return { validBytesOffset: 0 };
	}

	const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	let offset = OPFS_MAGIC_BYTE_LEN;

	while (offset + FRAME_HEADER_BYTE_LEN <= bytes.byteLength) {
		const tag = bytes[offset];
		const payloadLen = view.getUint32(offset + 1, true);
		const frameEnd = offset + FRAME_HEADER_BYTE_LEN + payloadLen;
		if (frameEnd > bytes.byteLength) {
			break;
		}
		try {
			const jsonText = textDecoder.decode(
				bytes.subarray(offset + FRAME_HEADER_BYTE_LEN, frameEnd),
			);
			const parsed: unknown = JSON.parse(jsonText);
			if (tag === FRAME_TAG_UPSERT_PATIENTS && Array.isArray(parsed)) {
				core.upsertPatients(parsed.filter(isPatientRecordLike));
			} else if (tag === FRAME_TAG_UPSERT_SERVICES && Array.isArray(parsed)) {
				core.upsertServices(parsed.filter(isServiceRecordLike));
			} else if (tag === FRAME_TAG_DELETE_TOMBSTONES && Array.isArray(parsed)) {
				core.deleteTombstones(parsed.filter(isTombstoneRecordLike));
			} else if (tag === FRAME_TAG_FULL_SNAPSHOT && isRecordObject(parsed)) {
				core.clear();
				if (Array.isArray(parsed.patients)) {
					core.upsertPatients(parsed.patients.filter(isPatientRecordLike));
				}
				if (Array.isArray(parsed.services)) {
					core.upsertServices(parsed.services.filter(isServiceRecordLike));
				}
			}
			offset = frameEnd;
		} catch (frameErr: unknown) {
			logger.warn("[SqliteFtsCore] Stopping OPFS journal replay at corrupt frame:", frameErr);
			break;
		}
	}

	return { validBytesOffset: offset };
}
