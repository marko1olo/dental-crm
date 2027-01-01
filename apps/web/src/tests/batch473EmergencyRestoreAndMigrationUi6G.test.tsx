/**
 * Batch473 — Audit28-RO Backup Vault & Migration Wizard UI (6G Live SUT).
 *
 * Covers:
 * 1. EmergencyRestoreWizard loads real snapshot content via async loader (never fabricates payload: {})
 *    and refuses to execute restore on empty / "{}" payload.
 * 2. Unified .dentalbackup extension across Export / Restore / Wizard + backward compatibility for .dente.
 * 3. OfflineBackupExportSection mobile eye toggle has max-md:min-h-[44px] max-md:min-w-[44px].
 * 4. useMigrationHistoryState scopes sessionStorage bundle id strictly by organizationId.
 * 5. Clean Russian clinical copy (no "аварийная накатка", no "dryRun", no "...").
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DropzoneRestoreArea } from "../components/settings/backup/DropzoneRestoreArea";
import { OfflineBackupExportSection } from "../components/settings/backup/OfflineBackupExportSection";
import { OfflineBackupRestoreSection } from "../components/settings/backup/OfflineBackupRestoreSection";
import {
	EmergencyRestoreWizard,
	isUsableBackupPayload,
	loadEmergencyRestoreSourcePayload,
	resolveExecutableRestorePayload,
} from "../components/settings/backupVaultModules/EmergencyRestoreWizard";
import { WizardSourceSelector } from "../components/settings/backupVaultModules/WizardSourceSelector";
import { MigrationWizard } from "../components/settings/MigrationWizard";
import {
	ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY,
	clearStoredActiveMigrationBundleId,
	getActiveMigrationBundleStorageKey,
	persistActiveMigrationBundleId,
	readStoredActiveMigrationBundleId,
} from "../components/settings/migrationModules/useMigrationHistoryState";
import { hasDisabledButtonAttr } from "./helpers/htmlButtonAssertions";

const BUNDLE_A = "0195a000-0000-7000-8000-000000000473";
const BUNDLE_B = "0195a000-0000-7000-8000-000000000474";

describe("Batch473 — EmergencyRestoreWizard, .dentalbackup unification & orgId storage scope", () => {
	it("1. loadEmergencyRestoreSourcePayload loads real snapshot content and rejects missing or '{}' payloads", async () => {
		const loaded = await loadEmergencyRestoreSourcePayload({
			uploadedRawText: null,
			selectedSnapshotId: "snap-473",
			loadSnapshotContent: async (id) =>
				id === "snap-473" ? '{"containerSignature":"sig","payload":"enc"}' : null,
		});
		assert.equal(loaded.fromSnapshotId, "snap-473");
		assert.equal(loaded.payloadText, '{"containerSignature":"sig","payload":"enc"}');

		await assert.rejects(
			() =>
				loadEmergencyRestoreSourcePayload({
					uploadedRawText: null,
					selectedSnapshotId: "snap-missing",
					loadSnapshotContent: async () => null,
				}),
			/Не удалось загрузить содержимое/,
		);

		await assert.rejects(
			() =>
				loadEmergencyRestoreSourcePayload({
					uploadedRawText: null,
					selectedSnapshotId: "snap-empty",
					loadSnapshotContent: async () => "{}",
				}),
			/Не удалось загрузить содержимое/,
		);

		await assert.rejects(
			() =>
				loadEmergencyRestoreSourcePayload({
					uploadedRawText: "   ",
					selectedSnapshotId: null,
				}),
			/Выберите копию из хранилища/,
		);

		assert.equal(isUsableBackupPayload("{}"), false);
		assert.equal(isUsableBackupPayload("  {}  "), false);
		assert.equal(isUsableBackupPayload(""), false);
		assert.equal(isUsableBackupPayload('{"v":2}'), true);

		assert.equal(
			resolveExecutableRestorePayload({
				uploadedRawText: null,
				selectedSnapshotId: "snap-473",
				loadedSnapshotId: null,
				loadedSnapshotContent: null,
				verifiedPayloadText: null,
			}),
			null,
		);
		assert.equal(
			resolveExecutableRestorePayload({
				uploadedRawText: "{}",
				selectedSnapshotId: null,
				loadedSnapshotId: null,
				loadedSnapshotContent: null,
				verifiedPayloadText: "{}",
			}),
			null,
		);
		assert.equal(
			resolveExecutableRestorePayload({
				uploadedRawText: null,
				selectedSnapshotId: "snap-473",
				loadedSnapshotId: "snap-473",
				loadedSnapshotContent: '{"real":"snapshot"}',
				verifiedPayloadText: null,
			}),
			'{"real":"snapshot"}',
		);
		assert.equal(
			resolveExecutableRestorePayload({
				uploadedRawText: null,
				selectedSnapshotId: "snap-other",
				loadedSnapshotId: "snap-473",
				loadedSnapshotContent: '{"real":"snapshot"}',
				verifiedPayloadText: null,
			}),
			null,
		);
	});

	it("2. Backup UI uses unified .dentalbackup with .dente read compatibility, >=44px mobile eye button, and clean RU copy", () => {
		const wizardHtml = renderToStaticMarkup(
			React.createElement(EmergencyRestoreWizard, {
				vaultSnapshots: [],
				onExecuteRestore: async () => ({
					success: true,
					header: {} as never,
					restoredCount: {
						mutations: 0,
						drafts: 0,
						clinicalCache: 0,
						schedules: 0,
						patients: 0,
						odontograms: 0,
						pricelists: 0,
						icd10: 0,
					},
					errors: [],
				}),
				onDryRunVerify: () => {
					throw new Error("should not be called on SSR");
				},
				pendingMutationsCount: 2,
				onComplete: () => {},
			}),
		);
		assert.equal(wizardHtml.includes("Аварийная накатка"), false);
		assert.equal(wizardHtml.includes("dryRun"), false);
		assert.ok(wizardHtml.includes("Восстановление из архива"));
		assert.ok(wizardHtml.includes(".dentalbackup"));
		assert.ok(wizardHtml.includes(".dente"));
		assert.equal(hasDisabledButtonAttr(wizardHtml), false);

		const exportHtml = renderToStaticMarkup(
			React.createElement(OfflineBackupExportSection, {
				exportPassphrase: "",
				setExportPassphrase: () => {},
				showExportPassphrase: false,
				setShowExportPassphrase: () => {},
				exportNotes: "",
				setExportNotes: () => {},
				isExporting: false,
				handleExport: () => {},
				exportError: null,
				lastExportResult: null,
			}),
		);
		assert.ok(exportHtml.includes("(.dentalbackup)"));
		assert.equal(exportHtml.includes("(.dente)"), false);
		assert.ok(exportHtml.includes("max-md:min-h-[44px]"));
		assert.ok(exportHtml.includes("max-md:min-w-[44px]"));
		assert.equal(hasDisabledButtonAttr(exportHtml), false);

		const restoreHtml = renderToStaticMarkup(
			React.createElement(OfflineBackupRestoreSection, {
				fileInputRef: { current: null },
				handleFileSelect: () => {},
				importFileName: null,
				inspectError: null,
				dryRunResult: null,
				importRawText: null,
				importPassphrase: "",
				showImportPassphrase: false,
				setShowImportPassphrase: () => {},
				handlePassphraseChangeForDryRun: () => {},
				executeDryRun: () => {},
				isExecutingDryRun: false,
				handleRestore: () => {},
				isImporting: false,
				restoreError: null,
				lastRestoreResult: null,
			}),
		);
		assert.ok(restoreHtml.includes("Восстановление и предварительная проверка архива (.dentalbackup)"));
		assert.equal(restoreHtml.includes("архива (.dente)"), false);
		assert.ok(restoreHtml.includes("(.dentalbackup / .dente)"));

		const dropzoneHtml = renderToStaticMarkup(
			React.createElement(DropzoneRestoreArea, {
				importFileName: null,
			}),
		);
		assert.ok(dropzoneHtml.includes('accept=".dentalbackup,.dente,application/json"'));

		const selectorHtml = renderToStaticMarkup(
			React.createElement(WizardSourceSelector, {
				vaultSnapshots: [],
				selectedSnapshotId: null,
				setSelectedSnapshotId: () => {},
				uploadedFileName: null,
				passphrase: "",
				setPassphrase: () => {},
				onProceed: () => {},
			}),
		);
		assert.ok(selectorHtml.includes('accept=".dentalbackup,.dente,application/json"'));
	});

	it("3. Migration bundle sessionStorage key is strictly scoped by organizationId", () => {
		const storageMap = new Map<string, string>();
		const fakeStorage = {
			getItem: (k: string) => storageMap.get(k) ?? null,
			setItem: (k: string, v: string) => {
				storageMap.set(k, v);
			},
			removeItem: (k: string) => {
				storageMap.delete(k);
			},
		};
		const prevWindow = globalThis.window;
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: {
				location: { search: "" },
				sessionStorage: fakeStorage,
			},
		});
		try {
			assert.equal(
				getActiveMigrationBundleStorageKey("org-a"),
				`${ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY}:org-a`,
			);
			assert.equal(
				getActiveMigrationBundleStorageKey("org-b"),
				`${ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY}:org-b`,
			);
			assert.equal(
				getActiveMigrationBundleStorageKey(undefined),
				ACTIVE_MIGRATION_BUNDLE_STORAGE_KEY,
			);

			persistActiveMigrationBundleId(BUNDLE_A, "org-a");
			persistActiveMigrationBundleId(BUNDLE_B, "org-b");
			assert.equal(readStoredActiveMigrationBundleId("org-a"), BUNDLE_A);
			assert.equal(readStoredActiveMigrationBundleId("org-b"), BUNDLE_B);
			assert.equal(readStoredActiveMigrationBundleId("org-c"), null);

			clearStoredActiveMigrationBundleId("org-a");
			assert.equal(readStoredActiveMigrationBundleId("org-a"), null);
			assert.equal(readStoredActiveMigrationBundleId("org-b"), BUNDLE_B);
		} finally {
			Object.defineProperty(globalThis, "window", {
				configurable: true,
				value: prevWindow,
			});
		}

		const wizardHtml = renderToStaticMarkup(
			React.createElement(MigrationWizard, {
				clinicTimezone: "Europe/Moscow",
				organizationId: "org-a",
			}),
		);
		assert.ok(wizardHtml.includes("Перенос базы клиники"));
		assert.equal(wizardHtml.includes("..."), false);
	});
});
