/**
 * wave10IdbDraftOrgScope.test.ts — P1 multi-tenant isolation tests for ROT-IDB-DRAFT-KEY-SCOPE:
 * 1. Same visitId/patientId across org-a and org-b never collide or overwrite each other.
 * 2. listOfflineDrafts/loadVisitDraft/loadForm043Draft in org-b never see org-a or empty-org drafts.
 * 3. Legacy unscoped draft with matching organizationId === "org-a" remains readable in org-a,
 *    and unreadable in org-b or when organizationId is empty.
 * 4. Missing organizationId writes into unscoped_pending bucket, never bare global key.
 */

import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import {
	FORM_043_DRAFT_KEY_PREFIX,
	UNSCOPED_OFFLINE_ORG_SCOPE,
	VISIT_DRAFT_KEY_PREFIX,
} from "../storage/constants";
import { resetOfflineDbConnection } from "../storage/idbDatabase";
import {
	buildOrgScopedOfflineDraftKey,
	deleteForm043Draft,
	deleteVisitDraft,
	listOfflineDrafts,
	loadForm043Draft,
	loadVisitDraft,
	loadVisitDraftSync,
	saveForm043Draft,
	saveOfflineDraft,
	saveVisitDraft,
} from "../storage/idbDraftOps";
import { clearInMemoryOfflineStorage } from "../storage/idbMemory";
import { mapToSyncEntityKind } from "../sync/syncConflictResolver";
import { clearInMemoryStorageCache } from "../../../lib/safeLocalStorage";

function createStorageMock(): { storage: Storage; map: Map<string, string> } {
	const map = new Map<string, string>();
	const storage: Storage = {
		get length() {
			return map.size;
		},
		key: (i: number) => Array.from(map.keys())[i] ?? null,
		getItem: (k: string) => map.get(k) ?? null,
		setItem: (k: string, v: string) => {
			map.set(k, String(v));
		},
		removeItem: (k: string) => {
			map.delete(k);
		},
		clear: () => {
			map.clear();
		},
	};
	return { storage, map };
}

describe("Wave 10 — ROT-IDB-DRAFT-KEY-SCOPE multi-tenant draft isolation", () => {
	let origWin: PropertyDescriptor | undefined;
	let origLs: PropertyDescriptor | undefined;
	let ls: Storage;
	let lsMap: Map<string, string>;

	beforeEach(() => {
		resetOfflineDbConnection();
		clearInMemoryOfflineStorage();
		clearInMemoryStorageCache();
		origWin = Object.getOwnPropertyDescriptor(globalThis, "window");
		origLs = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
		const created = createStorageMock();
		ls = created.storage;
		lsMap = created.map;
		Object.defineProperty(globalThis, "localStorage", {
			value: ls,
			configurable: true,
			writable: true,
		});
		Object.defineProperty(globalThis, "window", {
			value: {
				indexedDB: undefined,
				localStorage: ls,
				addEventListener: () => {},
				removeEventListener: () => {},
			},
			configurable: true,
			writable: true,
		});
	});

	afterEach(() => {
		resetOfflineDbConnection();
		clearInMemoryOfflineStorage();
		clearInMemoryStorageCache();
		if (origWin) Object.defineProperty(globalThis, "window", origWin);
		else Reflect.deleteProperty(globalThis, "window");
		if (origLs) Object.defineProperty(globalThis, "localStorage", origLs);
		else Reflect.deleteProperty(globalThis, "localStorage");
	});

	it("1. Isolates same visitId and patientId across org-a and org-b without overwriting", async () => {
		const savedA = await saveVisitDraft("v-1", { complaint: "Боль клиники А" }, "org-a", { immediate: true });
		const savedB = await saveVisitDraft("v-1", { complaint: "Боль клиники Б" }, "org-b", { immediate: true });

		assert.equal(savedA.draftKey, buildOrgScopedOfflineDraftKey(VISIT_DRAFT_KEY_PREFIX, "v-1", "org-a"));
		assert.equal(savedB.draftKey, buildOrgScopedOfflineDraftKey(VISIT_DRAFT_KEY_PREFIX, "v-1", "org-b"));
		assert.notEqual(savedA.draftKey, savedB.draftKey);

		assert.deepEqual((await loadVisitDraft<{ complaint: string }>("v-1", "org-a"))?.data, {
			complaint: "Боль клиники А",
		});
		assert.deepEqual(loadVisitDraftSync<{ complaint: string }>("v-1", "org-a")?.data, {
			complaint: "Боль клиники А",
		});
		assert.deepEqual((await loadVisitDraft<{ complaint: string }>("v-1", "org-b"))?.data, {
			complaint: "Боль клиники Б",
		});

		await deleteVisitDraft("v-1", "org-a");
		assert.equal(await loadVisitDraft("v-1", "org-a"), null);
		assert.deepEqual((await loadVisitDraft<{ complaint: string }>("v-1", "org-b"))?.data, {
			complaint: "Боль клиники Б",
		});

		// Missing orgId writes to unscoped_pending bucket, never bare global key
		ls.removeItem("dente_organization_id");
		clearInMemoryStorageCache();
		const unscoped = await saveForm043Draft("p-1", { notes: "Черновик без орг" }, undefined, { immediate: true });
		assert.equal(unscoped.draftKey, `dente_form043_draft:${UNSCOPED_OFFLINE_ORG_SCOPE}:p-1`);
		assert.equal(lsMap.has(`dente_offline_draft_v1:${FORM_043_DRAFT_KEY_PREFIX}p-1`), false);
		assert.equal(await loadForm043Draft("p-1", "org-a"), null);
	});

	it("1b. Prevents prefix collision between org-1 and org-10 via ':' delimiter", async () => {
		const saved1 = await saveVisitDraft("v-same", { text: "Клиника 1" }, "org-1", { immediate: true });
		const saved10 = await saveVisitDraft("v-same", { text: "Клиника 10" }, "org-10", { immediate: true });

		assert.equal(saved1.draftKey, "dente_diary_draft:org-1:v-same");
		assert.equal(saved10.draftKey, "dente_diary_draft:org-10:v-same");
		assert.deepEqual((await loadVisitDraft<{ text: string }>("v-same", "org-1"))?.data, { text: "Клиника 1" });
		assert.deepEqual((await loadVisitDraft<{ text: string }>("v-same", "org-10"))?.data, { text: "Клиника 10" });

		const list1 = await listOfflineDrafts({ entityType: "DIARY_043_DRAFT", organizationId: "org-1" });
		assert.deepEqual(list1.map((d) => d.draftKey), ["dente_diary_draft:org-1:v-same"]);
		const list10 = await listOfflineDrafts({ entityType: "DIARY_043_DRAFT", organizationId: "org-10" });
		assert.deepEqual(list10.map((d) => d.draftKey), ["dente_diary_draft:org-10:v-same"]);

		await deleteVisitDraft("v-same", "org-1");
		assert.equal(await loadVisitDraft("v-same", "org-1"), null);
		assert.deepEqual((await loadVisitDraft<{ text: string }>("v-same", "org-10"))?.data, { text: "Клиника 10" });
		await deleteVisitDraft("v-same", "org-10");
	});

	it("2. Filters out foreign-org and empty-org drafts in listOfflineDrafts and preserves legacy same-org draft", async () => {
		await saveOfflineDraft("dente_diary_draft_legacy-a", "DIARY_043_DRAFT", "legacy-a", { text: "Старый А" }, "org-a");
		await saveOfflineDraft("dente_diary_draft_legacy-empty", "DIARY_043_DRAFT", "legacy-empty", { text: "Без орг" }, "");
		await saveVisitDraft("v-shared", { text: "Новый Б" }, "org-b", { immediate: true });

		// Legacy draft with matching organizationId === "org-a" stays readable in org-a
		assert.deepEqual((await loadVisitDraft<{ text: string }>("legacy-a", "org-a"))?.data, {
			text: "Старый А",
		});
		// Legacy draft with matching org-a is invisible in org-b
		assert.equal(await loadVisitDraft("legacy-a", "org-b"), null);
		// Legacy draft with empty organizationId is invisible everywhere under org filter
		assert.equal(await loadVisitDraft("legacy-empty", "org-a"), null);
		assert.equal(await loadVisitDraft("legacy-empty", "org-b"), null);

		const listA = await listOfflineDrafts({ entityType: "DIARY_043_DRAFT", organizationId: "org-a" });
		assert.deepEqual(listA.map((d) => d.draftKey), ["dente_diary_draft_legacy-a"]);

		const listB = await listOfflineDrafts({ entityType: "DIARY_043_DRAFT", organizationId: "org-b" });
		assert.deepEqual(listB.map((d) => d.draftKey), [
			buildOrgScopedOfflineDraftKey(VISIT_DRAFT_KEY_PREFIX, "v-shared", "org-b"),
		]);

		// Deleting legacy-a from org-b MUST NOT delete org-a's legacy draft
		await deleteVisitDraft("legacy-a", "org-b");
		assert.ok(await loadVisitDraft("legacy-a", "org-a"));
		await deleteVisitDraft("legacy-a", "org-a");
		assert.equal(await loadVisitDraft("legacy-a", "org-a"), null);
		await deleteVisitDraft("v-shared", "org-b");
	});

	it("3. Batch489: writes RECORD_DIARY_DRAFT canonically while reading legacy DIARY_043_DRAFT bidirectionally", async () => {
		assert.equal(mapToSyncEntityKind("RECORD_DIARY_DRAFT"), "visit_diary");
		assert.equal(mapToSyncEntityKind("DIARY_043_DRAFT"), "visit_diary");

		const newDraft = await saveVisitDraft("v-new", { text: "Новый канон" }, "org-compat", { immediate: true });
		assert.equal(newDraft.entityType, "RECORD_DIARY_DRAFT");
		await saveOfflineDraft("dente_diary_draft_old", "DIARY_043_DRAFT", "old", { text: "Старый архив" }, "org-compat");

		const byCanonical = await listOfflineDrafts({ entityType: "RECORD_DIARY_DRAFT", organizationId: "org-compat" });
		assert.deepEqual(byCanonical.map((d) => d.entityId).sort(), ["old", "v-new"]);

		const byLegacy = await listOfflineDrafts({ entityType: "DIARY_043_DRAFT", organizationId: "org-compat" });
		assert.deepEqual(byLegacy.map((d) => d.entityId).sort(), ["old", "v-new"]);

		await deleteVisitDraft("v-new", "org-compat");
		await deleteVisitDraft("old", "org-compat");
	});
});
