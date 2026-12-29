import assert from "node:assert/strict";
import http from "node:http";
import { afterEach, describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { rubToKopecks } from "@dental/shared";
import { triggerWorkstationSelfHeal } from "../../../../hooks/useHardwareSettings.js";
import { WorkstationPassportAndSelfHealCard } from "../WorkstationPassportAndSelfHealCard.js";
import {
	fetchDicomAeRoutes,
	fetchDicomServerStatus,
	importExternalCtSeries,
	saveDicomAeRoutes,
	scanExternalCtDirectory,
	scanHotFolderBridgeNow,
	startDicomServer,
	startHotFolderBridge,
	stopDicomServer,
	stopHotFolderBridge,
} from "../imaging/dicomAndCtApi.js";
import { DicomAeRoutesCard } from "../imaging/DicomAeRoutesCard.js";
import { ExternalCtMediaImportCard } from "../imaging/ExternalCtMediaImportCard.js";
import {
	diagnosePhotoBridgeTransport,
	parsePhotoBridgeSessionCreateResponse,
} from "../../../photography/mobileBridge/photoBridgeTransport.js";
import { ChairsidePhotoQrBridgeModal } from "../../../photography/ChairsidePhotoQrBridgeModal.js";
import { MobilePhotoUploadPage } from "../../../photography/mobileBridge/MobilePhotoUploadPage.js";
import { CashShiftClosingModal } from "../../../shift/CashShiftClosingModal.js";
import { PaymentSagaAndMarkingPanel } from "../../../shift/cashShiftClosing/PaymentSagaAndMarkingPanel.js";
import {
	confirmPaymentSagaTerminalRequest,
	initiatePaymentSagaRequest,
	reconcilePaymentSagaRequest,
	validateFiscalMarkingCodes,
} from "../../../shift/cashShiftClosing/shiftClosingApi.js";
import { AutoclaveLogImportCard } from "../../../sanpin/AutoclaveLogImportCard.js";
import { SanPinSterilizationJournal } from "../../../sanpin/SanPinSterilizationJournal.js";
import { SterilizationBatchCycleModal } from "../../../sanpin/SterilizationBatchCycleModal.js";

const BANNED_UI_DEV_JARGON = [
	"1 клик",
	"indexeddb",
	"54-ФЗ",
	"ФФД 1.2",
	"257/у",
	"043/у",
	"804н",
	"TS3S3510S",
];

function stripHtmlTags(html: string): string {
	return html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

function assertCleanClinicalText(html: string, label: string): void {
	const text = stripHtmlTags(html);
	for (const term of BANNED_UI_DEV_JARGON) {
		assert.equal(
			text.toLowerCase().includes(term.toLowerCase()),
			false,
			`${label}: forbidden UI jargon "${term}" found in visible text`,
		);
	}
}

async function withMockApiServer(
	handler: (
		req: http.IncomingMessage,
		bodyText: string,
		res: http.ServerResponse,
	) => void,
	run: (baseUrl: string, wrappedFetch: typeof fetch) => Promise<void>,
): Promise<void> {
	const server = http.createServer((req, res) => {
		const chunks: Buffer[] = [];
		req.on("data", (chunk: Buffer) => chunks.push(chunk));
		req.on("end", () => {
			const bodyText = Buffer.concat(chunks).toString("utf8");
			handler(req, bodyText, res);
		});
	});

	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", () => resolve());
	});

	const addr = server.address();
	if (!addr || typeof addr === "string") {
		server.close();
		throw new Error("Failed to bind ephemeral mock server");
	}
	const baseUrl = `http://127.0.0.1:${addr.port}`;
	const originalFetch = globalThis.fetch;

	const wrappedFetch: typeof fetch = (input, init) => {
		if (typeof input === "string" && input.startsWith("/")) {
			return originalFetch(`${baseUrl}${input}`, init);
		}
		return originalFetch(input, init);
	};

	globalThis.fetch = wrappedFetch;
	try {
		await run(baseUrl, wrappedFetch);
	} finally {
		globalThis.fetch = originalFetch;
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
}

afterEach(() => {
	// Ensure no leaked globals remain between tests
});

describe("Wave H2-Delta -> H6 Hardware, Photo QR, Payment Saga & Autoclave UI (6G)", () => {
	it("1. Hardware Self-Heal, DICOM AE Routes CRUD & Safe CT Media Import (with 409 mismatch)", async () => {
		const seenHeaders: Array<{ url: string; idempotencyKey: string | undefined }> = [];
		let savedRoutesCount = 0;

		await withMockApiServer(
			(req, bodyText, res) => {
				const url = req.url || "";
				seenHeaders.push({
					url,
					idempotencyKey:
						typeof req.headers["idempotency-key"] === "string"
							? req.headers["idempotency-key"]
							: undefined,
				});
				res.setHeader("Content-Type", "application/json");

				if (req.method === "POST" && url === "/api/hardware/self-heal") {
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							workstationId: "11111111-1111-4111-8111-111111111111",
							executedAt: "2026-12-07T12:00:00.000Z",
							outcomes: [
								{
									action: "rebind_usb_com",
									status: "repaired",
									message: "COM-порт переподключён",
								},
								{
									action: "repair_lan_firewall",
									status: "healthy",
									message: "Локальный экран открыт для порта 8443",
								},
							],
						}),
					);
					return;
				}

				if (req.method === "GET" && url === "/api/radiology/dicom/ae-routes") {
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							routes: [
								{
									id: "22222222-2222-4222-8222-222222222222",
									organizationId: "77777777-7777-4777-8777-777777777777",
									clinicId: null,
									calledAeTitle: "DENTE_CAB1",
									callingAeTitle: "PLANMECA_CBCT",
									displayLabel: "Кабинет 1 (КТ)",
									defaultWorkstationId: null,
									charsetProfile: "utf8",
									modalityOverride: null,
									autoBindPolicy: "patient_id_then_name_dob",
									isActive: true,
									createdAt: "2026-12-07T10:00:00.000Z",
									updatedAt: "2026-12-07T10:00:00.000Z",
								},
							],
						}),
					);
					return;
				}

				if (req.method === "PUT" && url === "/api/radiology/dicom/ae-routes") {
					const parsed = JSON.parse(bodyText) as {
						routes: Array<{ calledAeTitle: string; displayLabel: string }>;
					};
					savedRoutesCount = parsed.routes.length;
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							routes: parsed.routes.map((r, idx) => ({
								id: `22222222-2222-4222-8222-22222222222${idx}`,
								organizationId: "77777777-7777-4777-8777-777777777777",
								clinicId: null,
								defaultWorkstationId: null,
								callingAeTitle: null,
								modalityOverride: null,
								charsetProfile: "utf8",
								autoBindPolicy: "patient_id_then_name_dob",
								isActive: true,
								createdAt: "2026-12-07T10:00:00.000Z",
								updatedAt: "2026-12-07T10:00:00.000Z",
								...r,
							})),
						}),
					);
					return;
				}

				if (req.method === "POST" && url === "/api/radiology/external-media/scan") {
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							rootPath: "E:\\",
							hasDicomDir: true,
							skippedExecutableFilesCount: 2,
							skippedSymlinkCount: 0,
							skippedArchiveEntriesCount: 0,
							patientMismatchWarning: null,
							candidatePatients: [],
							detectedSeries: [
								{
									studyInstanceUid: "1.2.3.4",
									seriesInstanceUid: "1.2.3.4.5",
									dicomPatientName: "Иванов И.И.",
									dicomPatientId: null,
									dicomBirthDate: "1985-05-12",
									modality: "CT",
									studyDate: "20261201",
									seriesDescription: "Верхняя и нижняя челюсть",
									voxelSpacing: "0.2x0.2x0.2",
									fileCount: 140,
									totalBytes: 42000000,
									sampleFilePath: "E:\\DICOM\\0001.dcm",
									filePaths: ["E:\\DICOM\\0001.dcm"],
								},
							],
						}),
					);
					return;
				}

				if (req.method === "POST" && url === "/api/radiology/external-media/import") {
					const parsed = JSON.parse(bodyText) as { confirmMismatch?: boolean };
					if (!parsed.confirmMismatch) {
						res.statusCode = 409;
						res.end(
							JSON.stringify({
								error: "PatientMismatchWarning",
								message: "ФИО на диске отличается от выбранного пациента",
								candidates: [
									{
										patientId: "33333333-3333-4333-8333-333333333333",
										fullName: "Иванов Иван Иванович",
										birthDate: "1985-05-12",
										confidence: 0.94,
										matchReason: "Совпадение по ФИО и дате рождения",
									},
								],
							}),
						);
						return;
					}
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							studyId: "44444444-4444-4444-8444-444444444444",
							studyInstanceUid: "1.2.3.4",
							seriesInstanceUid: "1.2.3.4.5",
							importedInstancesCount: 140,
							skippedExecutableFilesCount: 2,
							patientId: "33333333-3333-4333-8333-333333333333",
							bindingStatus: "auto_bound",
							previewThumbPath: null,
							previewViewPath: null,
						}),
					);
					return;
				}

				res.statusCode = 404;
				res.end(JSON.stringify({ error: "NotFound" }));
			},
			async () => {
				const healResp = await triggerWorkstationSelfHeal([
					"rebind_usb_com",
					"repair_lan_firewall",
				]);
				assert.equal(healResp.outcomes.length, 2);
				assert.equal(healResp.outcomes[0]?.status, "repaired");

				const routes = await fetchDicomAeRoutes();
				assert.equal(routes.length, 1);
				assert.equal(routes[0]?.calledAeTitle, "DENTE_CAB1");

				const saved = await saveDicomAeRoutes([
					{
						calledAeTitle: "DENTE_CAB2",
						displayLabel: "Кабинет 2",
						charsetProfile: "utf8",
						autoBindPolicy: "patient_id_then_name_dob",
						isActive: true,
					},
				]);
				assert.equal(savedRoutesCount, 1);
				assert.equal(saved[0]?.calledAeTitle, "DENTE_CAB2");

				const scanResult = await scanExternalCtDirectory({ rootPath: "E:\\" });
				assert.equal(scanResult.hasDicomDir, true);
				assert.equal(scanResult.skippedExecutableFilesCount, 2);
				assert.equal(scanResult.detectedSeries.length, 1);

				let mismatchStatusCode: number | undefined;
				let mismatchCandidatesCount = 0;
				try {
					await importExternalCtSeries({
						rootPath: "E:\\",
						patientId: "33333333-3333-4333-8333-333333333333",
						confirmMismatch: false,
					});
				} catch (err: unknown) {
					if (err instanceof Error && "statusCode" in err) {
						mismatchStatusCode = typeof err.statusCode === "number" ? err.statusCode : undefined;
					}
					if (err instanceof Error && "candidates" in err && Array.isArray(err.candidates)) {
						mismatchCandidatesCount = err.candidates.length;
					}
				}
				assert.equal(mismatchStatusCode, 409);
				assert.equal(mismatchCandidatesCount, 1);

				const confirmedResult = await importExternalCtSeries({
					rootPath: "E:\\",
					patientId: "33333333-3333-4333-8333-333333333333",
					confirmMismatch: true,
				});
				assert.equal(confirmedResult.importedInstancesCount, 140);
				assert.equal(confirmedResult.bindingStatus, "auto_bound");

				const healHdr = seenHeaders.find((h) => h.url === "/api/hardware/self-heal");
				assert.ok(healHdr?.idempotencyKey, "Self-heal request must send Idempotency-Key");
			},
		);

		// Verify DICOM receiver & hot-folder bridge API controls (status + start/stop/scan-now + Idempotency-Key + 409/403 error propagation)
		const controlHeaders: Array<{ method: string | undefined; url: string; idempotencyKey: string | undefined }> = [];
		let serverRunning = false;
		let bridgeWatching = false;
		await withMockApiServer(
			(req, _bodyText, res) => {
				const url = req.url || "";
				controlHeaders.push({
					method: req.method,
					url,
					idempotencyKey:
						typeof req.headers["idempotency-key"] === "string"
							? req.headers["idempotency-key"]
							: undefined,
				});
				res.setHeader("Content-Type", "application/json");
				if (req.method === "GET" && url === "/api/radiology/dicom/server/status") {
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							success: true,
							scpServer: { isRunning: serverRunning, port: 11112, calledAeTitle: "DENTE_PACS", receivedStudiesCount: 4 },
							vatechBridge: { isWatching: bridgeWatching, watchedDirectory: "incoming", totalFilesDetected: 2, totalFilesIngested: 1 },
						}),
					);
					return;
				}
				if (req.method === "POST" && url === "/api/radiology/dicom/server/start") {
					serverRunning = true;
					res.statusCode = 200;
					res.end(JSON.stringify({ success: true, status: { isRunning: true, port: 11112, calledAeTitle: "DENTE_PACS", receivedStudiesCount: 4 } }));
					return;
				}
				if (req.method === "POST" && url === "/api/radiology/dicom/server/stop") {
					serverRunning = false;
					res.statusCode = 200;
					res.end(JSON.stringify({ success: true, status: { isRunning: false, port: 11112, calledAeTitle: "DENTE_PACS", receivedStudiesCount: 4 } }));
					return;
				}
				if (req.method === "POST" && url === "/api/radiology/dicom/bridge/start") {
					bridgeWatching = true;
					res.statusCode = 200;
					res.end(JSON.stringify({ success: true, status: { isWatching: true, watchedDirectory: "incoming", totalFilesDetected: 2, totalFilesIngested: 1 } }));
					return;
				}
				if (req.method === "POST" && url === "/api/radiology/dicom/bridge/stop") {
					bridgeWatching = false;
					res.statusCode = 200;
					res.end(JSON.stringify({ success: true, status: { isWatching: false, watchedDirectory: "incoming", totalFilesDetected: 2, totalFilesIngested: 1 } }));
					return;
				}
				if (req.method === "POST" && url === "/api/radiology/dicom/bridge/scan-now") {
					res.statusCode = 200;
					res.end(JSON.stringify({ success: true, scannedCount: 3, message: "Найдено 3 файла", status: { isWatching: bridgeWatching, watchedDirectory: "incoming", totalFilesDetected: 5, totalFilesIngested: 4 } }));
					return;
				}
				res.statusCode = 404;
				res.end(JSON.stringify({ error: "NotFound" }));
			},
			async () => {
				const initial = await fetchDicomServerStatus();
				assert.equal(initial?.isRunning, false);
				assert.equal(initial?.calledAeTitle, "DENTE_PACS");
				assert.equal(initial?.bridge?.isWatching, false);

				const started = await startDicomServer();
				assert.equal(started.isRunning, true);
				const stopped = await stopDicomServer();
				assert.equal(stopped.isRunning, false);

				const bStarted = await startHotFolderBridge({ watchDirectory: "incoming" });
				assert.equal(bStarted.isWatching, true);
				const bScan = await scanHotFolderBridgeNow();
				assert.equal(bScan.scannedCount, 3);
				assert.equal(bScan.status?.totalFilesIngested, 4);
				const bStopped = await stopHotFolderBridge();
				assert.equal(bStopped.isWatching, false);

				for (const entry of controlHeaders.filter((h) => h.method === "POST")) {
					assert.ok(entry.idempotencyKey, `POST ${entry.url} must send Idempotency-Key`);
				}
			},
		);

		// Verify omitted calledAeTitle stays "" (never invents DENTE_PACS)
		await withMockApiServer(
			(_req, _bodyText, res) => {
				res.setHeader("Content-Type", "application/json");
				res.statusCode = 200;
				res.end(
					JSON.stringify({
						success: true,
						scpServer: { isRunning: false, port: 11112, receivedStudiesCount: 0 },
					}),
				);
			},
			async () => {
				const omittedAe = await fetchDicomServerStatus();
				assert.equal(omittedAe?.calledAeTitle, "");
			},
		);

		// Verify 403/409 error propagation (never swallow errors)
		await withMockApiServer(
			(_req, _body, res) => {
				res.setHeader("Content-Type", "application/json");
				res.statusCode = 409;
				res.end(JSON.stringify({ error: "TenantSingletonConflict", message: "Служба уже запущена для другой организации." }));
			},
			async () => {
				await assert.rejects(() => startDicomServer(), /другой организации/);
				await assert.rejects(() => startHotFolderBridge(), /другой организации/);
			},
		);

		const passportHtml = renderToStaticMarkup(
			React.createElement(WorkstationPassportAndSelfHealCard, {
				workstation: {
					workstationId: "11111111-1111-4111-8111-111111111111",
					deviceFingerprint: "fp-cab-1",
					displayName: "Рентген-кабинет 1",
					platform: "electron_win",
					nodeRole: "client_workstation",
					lowSpecOverride: "auto",
					lanIp: "192.168.1.25",
					lanHttpsPort: 8443,
					localAgentPort: 4412,
					secondMonitorDisplayId: "disp-2",
					firewallStatus: { isOpen: true },
					lastSelfHealAt: "2026-12-07T11:50:00.000Z",
				},
				onChangeNodeRole: () => {},
				onChangeLowSpecMode: () => {},
				onRunSelfHeal: () => {},
				isSelfHealing: false,
				selfHealResult: null,
				selfHealError: null,
			}),
		);
		assert.ok(passportHtml.includes("Защищённая сеть клиники"));
		assert.ok(passportHtml.includes("8443"));
		assert.ok(passportHtml.includes("Открыт для сети клиники"));
		assert.ok(passportHtml.includes("Подключён"));
		assertCleanClinicalText(passportHtml, "WorkstationPassportAndSelfHealCard");

		const aeHtml = renderToStaticMarkup(React.createElement(DicomAeRoutesCard));
		assert.ok(aeHtml.includes("Маршруты приёма снимков"));
		assertCleanClinicalText(aeHtml, "DicomAeRoutesCard");

		const ctHtml = renderToStaticMarkup(React.createElement(ExternalCtMediaImportCard));
		assert.ok(ctHtml.includes("Без запуска внешних программ с носителя"));
		assertCleanClinicalText(ctHtml, "ExternalCtMediaImportCard");
	});

	it("2. Dual-Mode Photo Bridge: LAN vs Cloud Relay diagnostics, 127.0.0.1 QR fix & HIG UI", async () => {
		const parsedSession = parsePhotoBridgeSessionCreateResponse({
			success: true,
			token: "tok_real_abc",
			expiresAt: Date.now() + 600_000,
			lanProbeOrigin: "https://192.168.1.40:8443",
			cloudRelayOrigin: "https://relay.dente.clinic",
			qrPayloadUrl: "https://192.168.1.40:8443/#photo-bridge?token=tok_real_abc&lan=https%3A%2F%2F192.168.1.40%3A8443&sig=abc",
		});
		assert.ok(parsedSession);
		assert.equal(parsedSession?.qrPayloadUrl?.includes("127.0.0.1"), false);

		await withMockApiServer(
			(req, _body, res) => {
				res.setHeader("Content-Type", "application/json");
				const url = req.url || "";
				if (url.startsWith("/api/photo-bridge/transport-info")) {
					const hostAddr = req.socket.localPort;
					const isFallback = url.includes("fallback");
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							lanHttpsAvailable: true,
							lanProbeOrigin: isFallback
								? "http://127.0.0.1:1"
								: `http://127.0.0.1:${hostAddr}`,
							cloudRelayOrigin: "https://relay.dente.clinic",
							s3PresignSupported: true,
							raceCheckTimeoutMs: 400,
							caFingerprintSha256: null,
						}),
					);
					return;
				}
				res.statusCode = 404;
				res.end(JSON.stringify({ error: "NotFound" }));
			},
			async (_baseUrl, wrappedFetch) => {
				const lanDiag = await diagnosePhotoBridgeTransport({ token: "t1" }, wrappedFetch);
				assert.equal(lanDiag.channel, "lan");
				assert.equal(lanDiag.labelRu, "Локальная Wi-Fi сеть клиники");

				const cloudDiag = await diagnosePhotoBridgeTransport(
					{ token: "fallback" },
					wrappedFetch,
				);
				assert.equal(cloudDiag.channel, "cloud_relay");
				assert.equal(cloudDiag.labelRu, "Защищённый облачный канал");
				assert.equal(cloudDiag.activeOrigin, "https://relay.dente.clinic");
			},
		);

		const qrHtml = renderToStaticMarkup(
			React.createElement(ChairsidePhotoQrBridgeModal, {
				isOpen: true,
				onClose: () => {},
				patientId: "11111111-1111-4111-8111-111111111111",
				patientName: "Сидорова А.В.",
			}),
		);
		assert.ok(qrHtml.includes("Фото-мост со смартфона"));
		assertCleanClinicalText(qrHtml, "ChairsidePhotoQrBridgeModal");

		const mobileHtml = renderToStaticMarkup(
			React.createElement(MobilePhotoUploadPage, {
				tokenFromUrl: "tok_test_mobile",
			}),
		);
		assert.ok(mobileHtml.includes("mobile-photo-upload-page") || mobileHtml.includes("Подключение к креслу врача"));
		assertCleanClinicalText(mobileHtml, "MobilePhotoUploadPage");
	});

	it("3. Crash-Safe Payment Sagas (initiate/reconcile/confirm), Silent Marking Check & Primary CTA Always Enabled", async () => {
		const patientId = "55555555-5555-4555-8555-555555555555";
		const sagaId = "66666666-6666-4666-8666-666666666666";
		let markingCalled = false;

		await withMockApiServer(
			(req, bodyText, res) => {
				res.setHeader("Content-Type", "application/json");
				const url = req.url || "";
				const nowIso = "2026-12-07T12:15:00.000Z";
				const makeSaga = (state: string, lastError: string | null) => ({
					id: sagaId,
					organizationId: "77777777-7777-4777-8777-777777777777",
					workstationId: null,
					patientId,
					invoiceId: null,
					visitId: null,
					clientMutationId: "88888888-8888-4888-8888-888888888888",
					operationKind: "sale",
					paymentChannel: "pos_sb_pilot",
					amountKopecks: rubToKopecks(2450),
					state,
					providerOrderId: null,
					qrcId: null,
					providerTrxId: null,
					rrn: state === "COMPLETED" ? "123456789012" : null,
					authCode: state === "COMPLETED" ? "654321" : null,
					cardMask: null,
					slipText: null,
					paymentId: state === "COMPLETED" ? "99999999-9999-4999-8999-999999999999" : null,
					fiscalQueueId: null,
					lastError,
					expiresAt: null,
					createdAt: nowIso,
					updatedAt: nowIso,
				});

				if (req.method === "POST" && url === "/api/payments/sagas/initiate") {
					const body = JSON.parse(bodyText) as { amountKopecks: number };
					assert.equal(body.amountKopecks, 245000);
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							saga: makeSaga("TERMINAL_PENDING", null),
							deduplicated: false,
						}),
					);
					return;
				}

				if (req.method === "POST" && url === `/api/payments/sagas/${sagaId}/reconcile`) {
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							saga: makeSaga(
								"NEEDS_MANUAL_RECONCILIATION",
								"Статус терминала после сбоя не подтверждён — проверьте слип на терминале.",
							),
						}),
					);
					return;
				}

				if (req.method === "POST" && url === `/api/payments/sagas/${sagaId}/confirm-terminal`) {
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							saga: makeSaga("COMPLETED", null),
						}),
					);
					return;
				}

				if (req.method === "POST" && url === "/api/fiscal/marking/validate") {
					markingCalled = true;
					res.statusCode = 200;
					res.end(
						JSON.stringify({
							allAllowed: true,
							results: [
								{
									code: "010460000000000121ABCDE",
									kizSha256: "a".repeat(64),
									reqId: "req-1",
									reqTimestamp: 1733570000,
									checkMode: "local_module",
									isAllowed: true,
									blockReason: null,
									tag1260: {
										fois: "030",
										date: "2023.11.21",
										number: "1944",
										industryAttribute: "UUID=req-1&Time=1733570000",
									},
								},
							],
						}),
					);
					return;
				}

				res.statusCode = 404;
				res.end(JSON.stringify({ error: "NotFound" }));
			},
			async () => {
				const initRes = await initiatePaymentSagaRequest({
					patientId,
					clientMutationId: "88888888-8888-4888-8888-888888888888",
					operationKind: "sale",
					paymentChannel: "pos_sb_pilot",
					amountKopecks: rubToKopecks(2450),
					purpose: "Тест саги",
				});
				assert.equal(initRes.saga.state, "TERMINAL_PENDING");
				assert.equal(initRes.saga.amountKopecks, 245000);

				const reconRes = await reconcilePaymentSagaRequest(sagaId);
				assert.equal(reconRes.state, "NEEDS_MANUAL_RECONCILIATION");

				const confirmRes = await confirmPaymentSagaTerminalRequest(sagaId, {
					approved: true,
					rrn: "123456789012",
					authCode: "654321",
				});
				assert.equal(confirmRes.state, "COMPLETED");

				const markingRes = await validateFiscalMarkingCodes(["010460000000000121ABCDE"]);
				assert.equal(markingCalled, true);
				assert.equal(markingRes.allAllowed, true);
			},
		);

		const shiftHtml = renderToStaticMarkup(
			React.createElement(CashShiftClosingModal, {
				isOpen: true,
				onClose: () => {},
				incomeCashRub: 12000,
				incomeElectronicRub: 34000,
				incomeSbpRub: 5000,
				advanceOffsetRub: 0,
			}),
		);
		assert.ok(shiftHtml.includes("Закрытие смены и Z-отчёт"));
		assert.ok(shiftHtml.includes("Терминал и маркировка"));
		const sagaPanelHtml = renderToStaticMarkup(
			React.createElement(PaymentSagaAndMarkingPanel, {
				isOpen: true,
				defaultExpanded: true,
				hideCollapseToggle: true,
			}),
		);
		assert.ok(sagaPanelHtml.includes("Провести через терминал"));
		assert.ok(sagaPanelHtml.includes("Проверить коды"));
		assertCleanClinicalText(sagaPanelHtml, "PaymentSagaAndMarkingPanel");
		// Primary CTA must NEVER have disabled attribute (Mandate 8e)
		const primaryBtnMatch = shiftHtml.match(/<button[^>]*data-testid="btn-confirm-close-shift-z-report"[^>]*>/);
		assert.ok(primaryBtnMatch, "Primary CTA button must be rendered");
		assert.equal(
			/\sdisabled(?:=|>|\s)/.test(primaryBtnMatch?.[0] ?? ""),
			false,
			"Primary CTA must never have disabled HTML attribute",
		);
		assertCleanClinicalText(shiftHtml, "CashShiftClosingModal");
	});

	it("4. Autoclave Batch Log Import UI without 257/у, ПСО, vendor brands or per-pouch friction", () => {
		const cardHtml = renderToStaticMarkup(
			React.createElement(AutoclaveLogImportCard, {
				operatorName: "Петрова Е.В.",
			}),
		);
		const cardText = stripHtmlTags(cardHtml);
		assert.ok(cardHtml.includes("Импорт журнала с флешки автоклава"));
		assert.ok(cardText.includes("Пакетная загрузка циклов за смену из файла автоклава"));
		assert.ok(cardText.includes("Модель автоклава"));
		assert.ok(cardText.includes("Автовыбор формата"));
		assert.ok(cardText.includes("Выбрать файл с флешки"));
		assert.equal(/Melag|W&H|Lisa|Euronda/i.test(cardText), false, "Must not render autoclave vendor brands in visible UI");
		assertCleanClinicalText(cardHtml, "AutoclaveLogImportCard");
		assert.equal(cardText.includes("ПСО"), false, "Must not render ПСО in UI");

		const journalHtml = renderToStaticMarkup(React.createElement(SanPinSterilizationJournal));
		assert.ok(journalHtml.includes('data-testid="btn-toggle-autoclave-import"'));
		assertCleanClinicalText(journalHtml, "SanPinSterilizationJournal");

		const modalDefaultHtml = renderToStaticMarkup(
			React.createElement(SterilizationBatchCycleModal, {
				isOpen: true,
				onClose: () => {},
			}),
		);
		assert.ok(modalDefaultHtml.includes("Импорт логов автоклава"));
		assertCleanClinicalText(modalDefaultHtml, "SterilizationBatchCycleModal");

		const modalImportHtml = renderToStaticMarkup(
			React.createElement(SterilizationBatchCycleModal, {
				isOpen: true,
				onClose: () => {},
				initialTab: "import",
			}),
		);
		assert.ok(modalImportHtml.includes("autoclave-log-import-card"));
		assertCleanClinicalText(modalImportHtml, "SterilizationBatchCycleModal[import]");
	});
});
