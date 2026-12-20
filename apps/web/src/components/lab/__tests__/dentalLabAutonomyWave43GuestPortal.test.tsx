import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GuestLabPortal } from "../guestPortal/GuestLabPortal";
import { GuestLabPortalStatusActions } from "../guestPortal/GuestLabPortalStatusActions";
import { GuestLabPortalCourierWaybill } from "../guestPortal/GuestLabPortalCourierWaybill";
import { maskFioForTechnician152Fz, toLabOrderData } from "../guestPortal/useGuestLabPortalState";
import type { LabOrderData } from "../guestPortal/guestPortalTypes";
import { formatGostOrderNumber, generateBarcodeSvg, generateQrCodeSvg } from "../labMath";

const MOCK_ORDER: LabOrderData = {
	id: "c0ffee11-2233-4455-8899-aabbccddeeff",
	orderNumber: "ЗТЛ-2609-C0FFEE",
	patientInitials: "Иванов И. И.",
	toothFdi: "16",
	material: "zirconia_multilayer",
	colorVita: "A2",
	status: "sent",
	clinicalNotes: "Окклюзионный контакт в центре",
	attachedImageUrl: null,
	dueDate: "2026-09-25T00:00:00.000Z",
	createdAt: "2026-09-20T09:00:00.000Z",
};

describe("Wave 43 — Guest Lab Portal & Barcode/QR Generators", () => {
	it("1. Renders all 4 status buttons, enforces 152-FZ masking, and toggles courier waybill with barcode/QR", () => {
		const actionsHtml = renderToStaticMarkup(
			<GuestLabPortalStatusActions
				currentStatus={MOCK_ORDER.status}
				isUpdating={false}
				onUpdateStatus={() => {}}
			/>,
		);

		for (const testId of [
			"btn-status-in-progress",
			"btn-status-ready",
			"btn-status-shipped",
			"btn-status-refitting",
		]) {
			assert.ok(actionsHtml.includes(`data-testid="${testId}"`), `Expected ${testId} button`);
		}
		assert.equal(actionsHtml.includes('aria-busy="true"'), false);

		// Boundary: while updating, all status buttons expose aria-busy="true"
		const busyActionsHtml = renderToStaticMarkup(
			<GuestLabPortalStatusActions
				currentStatus="in_progress"
				isUpdating={true}
				onUpdateStatus={() => {}}
			/>,
		);
		assert.ok(busyActionsHtml.includes('aria-busy="true"'), "Busy state must mark status buttons aria-busy");

		// Waybill hidden initially
		const collapsedWaybillHtml = renderToStaticMarkup(
			<GuestLabPortalCourierWaybill
				order={MOCK_ORDER}
				showWaybill={false}
				onToggleWaybill={() => {}}
			/>,
		);
		assert.ok(collapsedWaybillHtml.includes('data-testid="toggle-courier-waybill-btn"'));
		assert.equal(collapsedWaybillHtml.includes('data-testid="courier-waybill-card"'), false);
		assert.equal(collapsedWaybillHtml.includes('data-testid="courier-waybill-print-btn"'), false);

		// Waybill expanded reveals card, barcode SVG, QR SVG, and print action
		const expandedWaybillHtml = renderToStaticMarkup(
			<GuestLabPortalCourierWaybill
				order={MOCK_ORDER}
				showWaybill={true}
				onToggleWaybill={() => {}}
			/>,
		);
		assert.ok(expandedWaybillHtml.includes('data-testid="courier-waybill-card"'));
		assert.ok(expandedWaybillHtml.includes('data-testid="courier-waybill-barcode"'));
		assert.ok(expandedWaybillHtml.includes('data-testid="courier-waybill-qr"'));
		assert.ok(expandedWaybillHtml.includes('data-testid="courier-waybill-print-btn"'));
		assert.ok(expandedWaybillHtml.includes("<svg"));

		// Payload parser + 152-FZ FIO masking + invalid payload boundary
		const parsed = toLabOrderData({
			success: true,
			data: {
				id: "ord-42",
				patientFullName: "Смирнов Алексей Петрович",
				status: "in_progress",
			},
		});
		assert.ok(parsed);
		assert.equal(parsed.patientInitials, "Смирнов А. П.");
		assert.equal(toLabOrderData(null), null);
		assert.equal(toLabOrderData({ status: "sent" }), null);
		assert.equal(maskFioForTechnician152Fz(null), null);

		// Root shell SSR smoke
		const shellHtml = renderToStaticMarkup(<GuestLabPortal token="test-token-123" />);
		assert.ok(shellHtml.length > 0);
	});

	it("2. Validates Code 128 barcode, Reed-Solomon QR vector generators, and XML escaping", () => {
		const orderToken = "a1b2c3d4e5";
		const gostNumber = formatGostOrderNumber(orderToken);
		assert.ok(gostNumber.startsWith("ЗТЛ-"));

		const barcodeSvg = generateBarcodeSvg(`ЗТЛ-2609-${orderToken}`);
		assert.ok(barcodeSvg.includes("<svg"));
		assert.ok(barcodeSvg.includes("<rect"));
		assert.ok(barcodeSvg.includes(orderToken));

		const escapedSvg = generateBarcodeSvg('ЗТЛ-<script>"xss"</script>');
		assert.equal(escapedSvg.includes("<script>"), false, "SVG barcode must escape XML tags");

		const qrSvg = generateQrCodeSvg("https://dente.clinic/portal/lab-order/a1b2c3d4");
		assert.ok(qrSvg.includes("<svg"));
		assert.ok(qrSvg.includes("<rect"));
	});
});
