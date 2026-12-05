import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import * as THREE from "three";
import type { Dashboard, GeneratedDocument, Patient } from "@dental/shared";
import { PatientsMasterList } from "../components/patients/PatientsMasterList.js";
import { InvoicesList } from "../components/billing/invoices/InvoicesList.js";
import type { BillingInvoice } from "../components/billing/invoiceTypes.js";
import { FinanceLedger } from "../FinanceLedger.js";
import { DocumentRegistryTab } from "../components/documents/tabs/DocumentRegistryTab.js";
import { WarehouseStockTable, type WarehouseStockItem } from "../components/inventory/WarehouseStockTable.js";
import { WebGlContextLeaseManager } from "../components/imaging/webgl/WebGlContextLeaseManager.js";
import { disposeThreeMesh } from "../components/imaging/dental3d/dental3dDisposal.js";
import {
	evaluateHardwareProfile,
	_resetEvaluatorStateForTests,
} from "../lib/hardwareCapabilities/profileEvaluator.js";
import { lanHeartbeatManager } from "../services/lanDiscovery/lanHeartbeatEngine.js";
import { downloadFnsTaxXmlFile } from "../components/documents/taxCertificateEngine.js";
import { exportWaybillCsv } from "../components/inventory/waybillsTab/useWarehouseWaybillsPrintExport.js";

function makePatients(count: number): Patient[] {
	return Array.from({ length: count }, (_, idx) => ({
		id: `patient-${idx + 1}`,
		organizationId: "org-1",
		fullName: `Пациент Тестовый ${idx + 1}`,
		phone: `+7900${String(idx).padStart(7, "0")}`,
		birthDate: "1990-01-01",
		gender: "female" as const,
		administrativeProfile: null,
		email: null,
		notes: null,
		balanceRub: 0,
		balanceKopecks: 0,
		createdAt: "2026-01-01T00:00:00.000Z",
		updatedAt: "2026-01-01T00:00:00.000Z",
	}));
}

function makeInvoices(count: number): BillingInvoice[] {
	return Array.from({ length: count }, (_, idx) => ({
		id: `inv-${idx + 1}`,
		number: `INV-${idx + 1}`,
		patientId: `patient-${idx + 1}`,
		patientName: `Пациент ${idx + 1}`,
		doctorName: "Врач Тестов",
		date: "2026-04-01",
		totalAmountRub: 5000,
		totalAmountKopecks: 500_000,
		paidAmountRub: 0,
		paidAmountKopecks: 0,
		status: "issued",
		items: [],
		createdAt: "2026-04-01T10:00:00.000Z",
	}));
}

describe("Wave F3 — Bundle Virtualization (<= 35 DOM rows at 10k) & Memory/GPU Leak Guards", () => {
	it("1. renders <= 35 DOM rows for 10,000 patients in PatientsMasterList with zero 'Все' button", () => {
		const patients = makePatients(10_000);
		const html = renderToStaticMarkup(
			<PatientsMasterList
				patients={patients}
				selectedPatientId="patient-1"
				onSelectPatient={() => {}}
				featureSalience={{
					notices: [],
					prevailingNextAction: null,
					prevailingRiskLevel: null,
				}}
				money={(n) => `${n} ₽`}
				pagination={{
					visibleItems: patients.slice(0, 50),
					displayedCount: 50,
					totalCount: patients.length,
					hasMore: true,
					loadMore: () => {},
					loadAll: () => {},
				}}
				onOpenVisit={() => {}}
				onBookAppointment={() => {}}
				onOpenPatientCard={() => {}}
				onOpenCreatePatient={() => {}}
				onClearSearch={() => {}}
				query=""
			/>,
		);
		const rowCount = (html.match(/data-patient-id="/g) ?? []).length;
		assert.ok(rowCount > 0 && rowCount <= 35, `Expected <= 35 patient rows, got ${rowCount}`);
		assert.ok(!html.includes("Загрузить ещё 50"), "Must not render manual pagination button");
		assert.ok(!html.includes(`Все (${patients.length})`), "Must not render 'Все (10000)' button");
	});

	it("2. renders <= 35 DOM rows for 10,000 invoices in InvoicesList without 'Показать все'", () => {
		const invoices = makeInvoices(10_000);
		const html = renderToStaticMarkup(
			<InvoicesList
				invoices={invoices}
				activeMenuInvoiceId={null}
				setActiveMenuInvoiceId={() => {}}
				onPayInvoice={() => {}}
				onPrintInvoice={() => {}}
				onPrintAct={() => {}}
				onOpenSplit={() => {}}
				onOpenReceipt={() => {}}
				onApplyWarranty100={() => {}}
				onOpenRefund={() => {}}
				onOpenBankInstallment={() => {}}
			/>,
		);
		const cardCount = (html.match(/data-testid="invoice-card-/g) ?? []).length;
		assert.ok(cardCount > 0 && cardCount <= 35, `Expected <= 35 invoice cards, got ${cardCount}`);
		assert.ok(!html.includes("Показать все"), "Must not render 'Показать все' button");
	});

	it("3. FinanceLedger resolves 10,000 items via O(1) Maps and renders <= 35 DOM rows per list", () => {
		const catalog: Dashboard["serviceCatalog"] = Array.from({ length: 5_000 }, (_, i) => ({
			id: `svc-${i + 1}`,
			code: `A16.07.${i + 1}`,
			title: `Услуга каталога #${i + 1}`,
			category: "therapy",
			priceRub: 1500,
			priceKopecks: 150_000,
			durationMin: 30,
			isActive: true,
		}));
		const documents: Dashboard["documents"] = Array.from({ length: 5_000 }, (_, i) => ({
			id: `doc-${i + 1}`,
			organizationId: "org-1",
			patientId: "p-1",
			visitId: null,
			kind: "payment_receipt",
			title: `Квитанция #${i + 1}`,
			status: "issued",
			createdAt: "2026-04-01T10:00:00.000Z",
			updatedAt: "2026-04-01T10:00:00.000Z",
			issuedAt: "2026-04-01T10:00:00.000Z",
			voidedAt: null,
			signedByStaffName: null,
			taxYear: null,
			documentNumber: `DOC-${i + 1}`,
		}));
		const treatmentItems: Dashboard["treatmentPlanItems"] = Array.from(
			{ length: 10_000 },
			(_, i) => ({
				id: `tp-${i + 1}`,
				organizationId: "org-1",
				patientId: "p-1",
				serviceId: `svc-${(i % 5_000) + 1}`,
				toothCode: "16",
				quantity: 1,
				unitPriceRub: 1500,
				unitPriceKopecks: 150_000,
				discountRub: 0,
				discountKopecks: 0,
				status: "planned",
				notes: null,
				createdAt: "2026-04-01T10:00:00.000Z",
				updatedAt: "2026-04-01T10:00:00.000Z",
			}),
		);
		const payments: Dashboard["payments"] = Array.from({ length: 10_000 }, (_, i) => ({
			id: `pay-${i + 1}`,
			organizationId: "org-1",
			patientId: "p-1",
			visitId: null,
			documentId: `doc-${(i % 5_000) + 1}`,
			method: "card",
			amountRub: 1500,
			amountKopecks: 150_000,
			paidAt: "2026-04-01T10:05:00.000Z",
			taxDeductionCode: null,
			note: null,
			fiscalReceiptNumber: `FR-${i + 1}`,
			fiscalReceipt: null,
			createdAt: "2026-04-01T10:05:00.000Z",
		}));

		const startMs = performance.now();
		const html = renderToStaticMarkup(
			<FinanceLedger
				categoryLabels={{
					consultation: "Консультация",
					diagnostics: "Диагностика",
					therapy: "Терапия",
					endodontics: "Эндодонтия",
					surgery: "Хирургия",
					implantology: "Имплантация",
					prosthodontics: "Ортопедия",
					orthodontics: "Ортодонтика",
					periodontology: "Пародонтология",
					hygiene: "Гигиена",
					pediatric: "Детская",
					other: "Прочее",
				}}
				documents={documents}
				formatDateTime={(v) => v}
				money={(v) => `${v ?? 0} ₽`}
				onFocusPaymentCapture={() => {}}
				onGoToVisit={() => {}}
				paymentFiscalReceiptLabel={(p) => p.fiscalReceiptNumber ?? ""}
				paymentMethodLabels={{
					cash: "Наличные",
					card: "Карта",
					sbp: "СБП",
					bank_transfer: "Безнал",
					dms: "ДМС",
					deposit: "Депозит",
					certificate: "Сертификат",
					installment: "Рассрочка",
				}}
				payments={payments}
				serviceCatalog={catalog}
				treatmentItems={treatmentItems}
				treatmentStatusLabels={{
					planned: "Запланировано",
					in_progress: "В работе",
					completed: "Выполнено",
					cancelled: "Отменено",
				}}
			/>,
		);
		const elapsedMs = performance.now() - startMs;

		const totalRows = (html.match(/class="finance-row/g) ?? []).length;
		assert.ok(totalRows > 0 && totalRows <= 70, `Expected <= 35 rows per ledger list (<= 70 total), got ${totalRows}`);
		assert.ok(html.includes("Услуга каталога #1"), "O(1) service lookup must render title");
		assert.ok(html.includes("Квитанция #1"), "O(1) document lookup must render title");
		assert.ok(!html.includes("Показать ещё"), "Must not render manual show-more buttons");
		assert.ok(elapsedMs < 2000, `Expected fast O(1) render for 10k records, took ${elapsedMs.toFixed(1)}ms`);
	});

	it("4. DocumentRegistryTab and WarehouseStockTable cap 10,000 rows to <= 35 DOM items", () => {
		const docs: GeneratedDocument[] = Array.from({ length: 10_000 }, (_, i) => ({
			id: `doc-${i + 1}`,
			organizationId: "org-1",
			patientId: "p-1",
			visitId: null,
			kind: "informed_consent",
			title: `ИДС №${i + 1}`,
			status: "issued",
			createdAt: "2026-04-01T10:00:00.000Z",
			updatedAt: "2026-04-01T10:00:00.000Z",
			issuedAt: "2026-04-01T10:00:00.000Z",
			voidedAt: null,
			signedByStaffName: null,
			taxYear: null,
			documentNumber: `D-${i + 1}`,
		}));
		const docsHtml = renderToStaticMarkup(
			<DocumentRegistryTab
				activeCategoryTab="all"
				registrySearchQuery=""
				setRegistrySearchQuery={() => {}}
				registryStatusFilter="all"
				setRegistryStatusFilter={() => {}}
				registryEdsFilter="all"
				setRegistryEdsFilter={() => {}}
				registryKindFilter="all"
				setRegistryKindFilter={() => {}}
				typedActiveDocuments={docs}
				filteredActiveDocuments={docs}
				availableRegistryKinds={[{ key: "informed_consent", label: "ИДС", count: docs.length }]}
				setActiveCategoryTab={() => {}}
				documentsSlice={{ visibleItems: docs, hasMore: false, remainingCount: 0 }}
				setDisplayLimit={() => {}}
				requestDocumentIssue={() => {}}
				downloadIssuedDocumentPdf={() => {}}
				openIssuedDocumentHtml={() => {}}
				openDocActionMenuId={null}
				setOpenDocActionMenuId={() => {}}
				loadDocumentAuditFacts={() => {}}
				requestDocumentVoid={() => {}}
			/>,
		);
		const docRows = (docsHtml.match(/class="document-row"/g) ?? []).length;
		assert.ok(docRows > 0 && docRows <= 35, `Expected <= 35 DocumentRegistryRow nodes, got ${docRows}`);
		assert.ok(!docsHtml.includes("Показать ещё 40 документов"), "Must remove show-more docs button");

		const stockItems: WarehouseStockItem[] = Array.from({ length: 10_000 }, (_, i) => ({
			id: `mat-${i + 1}`,
			name: `Материал #${i + 1}`,
			sku: `SKU-${i + 1}`,
			category: "Композиты",
			stockQuantity: 10,
			unit: "шт.",
			unitCostRub: 250,
		}));
		const stockHtml = renderToStaticMarkup(
			<WarehouseStockTable items={stockItems} hideInternalToolbar={true} />,
		);
		const tableRows = (stockHtml.match(/<tr\b/g) ?? []).length;
		assert.ok(tableRows > 1 && tableRows <= 35, `Expected <= 35 table rows in WarehouseStockTable, got ${tableRows}`);
		assert.ok(!stockHtml.includes("Показать ещё 40 материалов"), "Must remove show-more materials button");
	});

	it("5. WebGlContextLeaseManager enforces max=1 active context and disposes Three.js textures", () => {
		const leaseMgr = new WebGlContextLeaseManager(1);
		let evictedFirst = 0;
		let purgedHooks = 0;
		leaseMgr.registerPurgeHook(() => {
			purgedHooks += 1;
		});

		const releaseFirst = leaseMgr.acquireLease(
			"dental3d-main",
			() => {
				evictedFirst += 1;
			},
			"dental3d",
		);
		assert.equal(leaseMgr.getActiveCount(), 1);
		assert.deepEqual(leaseMgr.getActiveLeaseIds(), ["dental3d-main"]);

		const releaseSecond = leaseMgr.acquireLease(
			"cbct-volume-3d",
			() => {},
			"cbct-volume",
		);
		assert.equal(evictedFirst, 1, "Second WebGL lease must evict first context");
		assert.equal(purgedHooks, 1, "Eviction must run DICOM/VRAM purge hook");
		assert.equal(leaseMgr.getActiveCount(), 1, "Must keep strictly max=1 active WebGL context");
		assert.deepEqual(leaseMgr.getActiveLeaseIds(), ["cbct-volume-3d"]);

		releaseFirst();
		assert.equal(leaseMgr.getActiveCount(), 1, "Releasing evicted lease must be idempotent");
		releaseSecond();
		assert.equal(leaseMgr.getActiveCount(), 0);

		let disposedGeo = 0;
		let disposedMat = 0;
		let disposedTex = 0;
		const geo = new THREE.BufferGeometry();
		geo.dispose = () => {
			disposedGeo += 1;
		};
		const mat = new THREE.MeshStandardMaterial();
		const mapTex = new THREE.Texture();
		const normalTex = new THREE.Texture();
		const roughTex = new THREE.Texture();
		mapTex.dispose = () => {
			disposedTex += 1;
		};
		normalTex.dispose = () => {
			disposedTex += 1;
		};
		roughTex.dispose = () => {
			disposedTex += 1;
		};
		mat.map = mapTex;
		mat.normalMap = normalTex;
		mat.roughnessMap = roughTex;
		mat.dispose = () => {
			disposedMat += 1;
		};
		const mesh = new THREE.Mesh(geo, mat);
		disposeThreeMesh(mesh);

		assert.equal(disposedGeo, 1, "Geometry must be disposed");
		assert.equal(disposedMat, 1, "Material must be disposed");
		assert.equal(disposedTex, 3, "All attached GPU textures (map/normal/roughness) must be disposed");
	});

	it("6. readNavigatorConnection evaluates Save-Data, lanHeartbeatManager cleans timers, BlobURL revokes on throw", () => {
		const originalNavDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator");
		try {
			Object.defineProperty(globalThis, "navigator", {
				configurable: true,
				value: {
					deviceMemory: 4,
					hardwareConcurrency: 2,
					connection: {
						saveData: true,
						effectiveType: "2g",
					},
				},
			});
			_resetEvaluatorStateForTests();
			const profile = evaluateHardwareProfile({ forceFresh: true });
			assert.equal(profile.isSaveDataActive, true, "Must read navigator.connection.saveData");
			assert.ok(
				profile.tier === "low" || profile.tier === "potato",
				`Expected low-spec tier for 4GB/2-core/saveData, got ${profile.tier}`,
			);
		} finally {
			_resetEvaluatorStateForTests();
			if (originalNavDescriptor) {
				Object.defineProperty(globalThis, "navigator", originalNavDescriptor);
			}
		}

		lanHeartbeatManager.stop();
		lanHeartbeatManager.setDocumentHidden(true);
		assert.equal(lanHeartbeatManager.getState().isRunning, false);
		assert.equal(lanHeartbeatManager.getState().isDocumentHidden, true);
		lanHeartbeatManager.setDocumentHidden(false);

		const originalDoc = globalThis.document;
		const originalCreate = URL.createObjectURL;
		const originalRevoke = URL.revokeObjectURL;
		const revokedUrls: string[] = [];
		try {
			URL.createObjectURL = () => "blob:test/throw-proof";
			URL.revokeObjectURL = (url: string) => {
				revokedUrls.push(url);
			};
			const fakeBody = {
				appendChild: () => {},
				removeChild: () => {},
			};
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				value: {
					body: fakeBody,
					createElement: () => ({
						href: "",
						download: "",
						setAttribute: () => {},
						click: () => {
							throw new Error("Simulated click blocked");
						},
						remove: () => {},
					}),
				},
			});

			assert.throws(
				() =>
					exportWaybillCsv({
						id: "wb-1",
						waybillNumber: "WB-1",
						supplierName: "Поставщик",
						receivedAt: "2026-04-01",
						items: [],
						totalAmountKopecks: 0,
						notes: "",
						status: "draft",
					}),
				/Simulated click blocked/,
			);
			assert.deepEqual(
				revokedUrls,
				["blob:test/throw-proof"],
				"Blob URL must still be revoked in finally block even if click() throws",
			);

			assert.throws(
				() =>
					downloadFnsTaxXmlFile({
						certificateNumber: "1",
						issueDateIso: "2026-04-01",
						taxYear: 2025,
						clinic: {
							legalName: "DENTE",
							inn: "7700000000",
							kpp: "770001001",
							ogrn: "1027700000000",
							licenseNumber: "ЛО-77-01",
							address: "г. Москва, ул. Тестовая, 1",
						},
						payer: {
							fullName: "Иванов Иван Иванович",
							birthDate: "1990-01-01",
							relationship: "patient",
						},
						patient: {
							fullName: "Иванов Иван Иванович",
							birthDate: "1990-01-01",
						},
						payments: [
							{
								id: "pay-1",
								dateIso: "2025-05-01",
								receiptNumber: "1",
								fiscalDocumentNumber: "1",
								fiscalSign: "123456",
								serviceName: "Консультация",
								amountRub: 1000,
								amountKopecks: 100_000,
							},
						],
					}),
				/Simulated click blocked/,
			);
			assert.equal(revokedUrls.length, 2, "Tax XML export must also revoke Blob URL in finally");
		} finally {
			URL.createObjectURL = originalCreate;
			URL.revokeObjectURL = originalRevoke;
			Object.defineProperty(globalThis, "document", {
				configurable: true,
				value: originalDoc,
			});
		}
	});
});
