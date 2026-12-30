/**
 * batch168Attachments403AndCabinets6G.test.tsx
 *
 * 6G regression & mutation-killing suite for Batch168 (B, C):
 * - PatientAttachmentsPanel & attachmentErrorState handle HTTP 403 honestly without
 *   retry-storms, legal code leaks (152-ФЗ / 323-ФЗ / 403), false empty states, or active upload/scan CTAs.
 * - Non-403 failures hide the false empty state and show Retry only when retrying can succeed.
 * - CLINIC_CABINETS_CATALOG removes all 8 equipment brand names while preserving structure/IDs.
 */

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
	isArchivedAttachmentPermission,
	resolveAttachmentDownloadFailure,
	resolveAttachmentListFailure,
	resolveAttachmentUploadFailure,
	shouldSkipAttachmentLoadOnAccessDenied,
} from "../components/patients/attachments/attachmentErrorState";
import { PatientAttachmentsPanelContent } from "../components/patients/PatientAttachmentsPanel";
import { CLINIC_CABINETS_CATALOG } from "../components/schedule/roster/rosterPresets/cabinetsCatalog";

const noop = () => {};

const BANNED_SERVER_JARGON = /152-ФЗ|323-ФЗ|ст\.\s*13|PermissionDenied|списанного в архив|неклиническим персоналом|\b403\b/i;
const BANNED_CABINET_BRANDS = /A-dec|Leica|Stern Weber|KaVo|NSK|Planmeca|3Shape|Dentsply|Sirona|TRIOS|ESTETICA|Intego|M320/i;

describe("Batch168 — PatientAttachments 403 UX & Brand-Neutral Cabinets Catalog (6G)", () => {
	it("1. maps active & archived 403 responses to calm Russian messages without legal codes or HTTP numbers", () => {
		const active403 = resolveAttachmentListFailure(
			403,
			JSON.stringify({
				error: "PermissionDenied",
				permission: "patients.attachments.read",
				role: "marketer",
				message:
					"Отказ в доступе к вложениям пациента (152-ФЗ / 323-ФЗ ст. 13): просмотр документов карты недоступен для вашей роли.",
			}),
		);
		assert.equal(active403.accessDenied, true);
		assert.equal(active403.accessDeniedReason, "role");
		assert.equal(active403.status, 403);
		assert.equal(BANNED_SERVER_JARGON.test(active403.message), false, active403.message);
		assert.ok(active403.message.includes("закрыты для вашей роли"));

		const archived403 = resolveAttachmentListFailure(
			403,
			JSON.stringify({
				error: "PermissionDenied",
				permission: "patients.archived.attachments",
				role: "owner",
				message:
					"Отказ в доступе к вложениям архивированного пациента (152-ФЗ / 323-ФЗ ст. 13): извлечение файлов списанного в архив пациента неклиническим персоналом запрещено.",
			}),
		);
		assert.equal(archived403.accessDenied, true);
		assert.equal(archived403.accessDeniedReason, "archived");
		assert.equal(BANNED_SERVER_JARGON.test(archived403.message), false, archived403.message);
		assert.ok(archived403.message.includes("архивной карты"));

		const upload403 = resolveAttachmentUploadFailure(
			403,
			JSON.stringify({
				error: "PermissionDenied",
				permission: "patients.attachments.write",
				message: "Отказ в загрузке (152-ФЗ / 323-ФЗ ст. 13)",
			}),
		);
		assert.equal(upload403.accessDenied, true);
		assert.equal(BANNED_SERVER_JARGON.test(upload403.message), false, upload403.message);
		assert.ok(upload403.message.includes("Добавлять файлы"));

		const dl403 = resolveAttachmentDownloadFailure(
			403,
			"Отказ в доступе к вложению архивированного пациента (152-ФЗ / 323-ФЗ ст. 13)",
		);
		assert.equal(BANNED_SERVER_JARGON.test(dl403), false, dl403);
		assert.ok(dl403.includes("архивной карты"));

		assert.equal(isArchivedAttachmentPermission("patients.archived.attachments"), true);
		assert.equal(isArchivedAttachmentPermission("patients.archived.attachment.download"), true);
		assert.equal(isArchivedAttachmentPermission("patients.attachments.read"), false);
	});

	it("2. guards repeated reloads after 403 for the same patient while allowing switch or forced reload", () => {
		assert.equal(
			shouldSkipAttachmentLoadOnAccessDenied({
				deniedForPatientId: "pat-1",
				patientId: "pat-1",
			}),
			true,
		);
		assert.equal(
			shouldSkipAttachmentLoadOnAccessDenied({
				deniedForPatientId: "pat-1",
				patientId: "  pat-1  ",
			}),
			true,
		);
		assert.equal(
			shouldSkipAttachmentLoadOnAccessDenied({
				deniedForPatientId: "pat-1",
				patientId: "pat-2",
			}),
			false,
		);
		assert.equal(
			shouldSkipAttachmentLoadOnAccessDenied({
				deniedForPatientId: "pat-1",
				patientId: "pat-1",
				force: true,
			}),
			false,
		);
		assert.equal(
			shouldSkipAttachmentLoadOnAccessDenied({
				deniedForPatientId: null,
				patientId: "pat-1",
			}),
			false,
		);
		assert.equal(
			shouldSkipAttachmentLoadOnAccessDenied({
				deniedForPatientId: "",
				patientId: "",
			}),
			false,
		);
	});

	it("3. renders restricted state on 403 with zero empty-state lie, zero upload/scan CTA, and zero retry button", () => {
		const msg =
			"Файлы этой карты закрыты для вашей роли. Чтобы получить нужный документ, обратитесь к врачу, администратору или координатору.";
		const html = renderToStaticMarkup(
			<PatientAttachmentsPanelContent
				patientName="Тестовый Пациент"
				files={[]}
				loading={false}
				uploading={false}
				error={null}
				errorStatus={403}
				accessDenied={true}
				accessDeniedMessage={msg}
				downloadingId={null}
				onOpenScanner={noop}
				onUploadFile={noop}
				onDownload={noop}
				onRetry={noop}
			/>,
		);

		assert.ok(html.includes('data-testid="patient-attachments-restricted"'));
		assert.ok(html.includes(msg));
		assert.equal(html.includes('data-testid="patient-attachments-empty"'), false);
		assert.equal(html.includes("Вложений пока нет"), false);
		assert.equal(html.includes('data-testid="patient-attachments-input"'), false);
		assert.equal(html.includes('data-testid="patient-camera-scan-button"'), false);
		assert.equal(html.includes('data-testid="patient-attachments-retry-button"'), false);
		assert.equal(html.includes('data-testid="patient-attachments-error"'), false);
		assert.equal(BANNED_SERVER_JARGON.test(html), false);
	});

	it("4. hides false empty state on non-403 failures and shows retry button only for retryable statuses", () => {
		const serverFailHtml = renderToStaticMarkup(
			<PatientAttachmentsPanelContent
				files={[]}
				loading={false}
				uploading={false}
				error="Список вложений не загружен: сервер не смог выполнить запрос — повторите через минуту, а если повторится, сообщите администратору."
				errorStatus={500}
				accessDenied={false}
				accessDeniedMessage={null}
				downloadingId={null}
				onOpenScanner={noop}
				onUploadFile={noop}
				onDownload={noop}
				onRetry={noop}
			/>,
		);
		assert.ok(serverFailHtml.includes('data-testid="patient-attachments-error"'));
		assert.ok(serverFailHtml.includes('data-testid="patient-attachments-retry-button"'));
		assert.ok(serverFailHtml.includes("Повторить"));
		assert.equal(serverFailHtml.includes("Вложений пока нет"), false);

		const notFoundHtml = renderToStaticMarkup(
			<PatientAttachmentsPanelContent
				files={[]}
				loading={false}
				uploading={false}
				error="Пациент не найден в этой клинике."
				errorStatus={404}
				accessDenied={false}
				accessDeniedMessage={null}
				downloadingId={null}
				onOpenScanner={noop}
				onUploadFile={noop}
				onDownload={noop}
				onRetry={noop}
			/>,
		);
		assert.ok(notFoundHtml.includes('data-testid="patient-attachments-error"'));
		assert.equal(notFoundHtml.includes('data-testid="patient-attachments-retry-button"'), false);
		assert.equal(notFoundHtml.includes("Вложений пока нет"), false);

		const emptyOkHtml = renderToStaticMarkup(
			<PatientAttachmentsPanelContent
				files={[]}
				loading={false}
				uploading={false}
				error={null}
				errorStatus={null}
				accessDenied={false}
				accessDeniedMessage={null}
				downloadingId={null}
				onOpenScanner={noop}
				onUploadFile={noop}
				onDownload={noop}
				onRetry={noop}
			/>,
		);
		assert.ok(emptyOkHtml.includes('data-testid="patient-attachments-empty"'));
		assert.ok(emptyOkHtml.includes('data-testid="patient-attachments-input"'));
		assert.ok(emptyOkHtml.includes('data-testid="patient-camera-scan-button"'));
	});

	it("5. CLINIC_CABINETS_CATALOG removes all 8 equipment brand names while keeping IDs and layout intact", () => {
		assert.equal(CLINIC_CABINETS_CATALOG.length, 4);
		assert.deepEqual(
			CLINIC_CABINETS_CATALOG.map((c) => c.id),
			["cab-1", "cab-2", "cab-3", "cab-4"],
		);
		const allChairs = CLINIC_CABINETS_CATALOG.flatMap((c) => c.chairs);
		assert.equal(allChairs.length, 5);
		assert.deepEqual(
			allChairs.map((ch) => ch.id),
			["chair-1a", "chair-1b", "chair-2", "chair-3", "chair-4"],
		);

		for (const cab of CLINIC_CABINETS_CATALOG) {
			assert.equal(BANNED_CABINET_BRANDS.test(cab.name), false, cab.name);
			for (const chair of cab.chairs) {
				assert.equal(BANNED_CABINET_BRANDS.test(chair.name), false, chair.name);
				assert.equal(BANNED_CABINET_BRANDS.test(chair.equipment), false, chair.equipment);
				assert.ok(chair.name.trim().length > 0);
				assert.ok(chair.equipment.trim().length > 0);
			}
		}
	});
});
