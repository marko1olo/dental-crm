import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { DentalLabStudioPrintTab } from "../printBlankModules/DentalLabStudioPrintTab";
import { SEED_LAB_ORDERS, getMaterialMeta } from "../dentalLabCatalogData";
import { generateBarcodeSvg, generateQrCodeSvg } from "../labMath";

describe("Dental Lab 3D Shade — Print Blank Form ZTL-1", () => {
	it("9. DentalLabStudioPrintTab renders clinical print blank, metadata, vector barcodes, and escapes unsafe input", () => {
		const order = SEED_LAB_ORDERS[0];
		assert.ok(order, "Expected at least one seed lab order");
		const mat = getMaterialMeta(order.materialId);

		const html = renderToStaticMarkup(
			<DentalLabStudioPrintTab
				currentPrintOrder={order}
				printMaterial={mat}
				onBackToRegistry={() => {}}
			/>,
		);

		assert.ok(html.includes('data-testid="lab-order-printable-blank"'), "Бланк заказа-наряда должен присутствовать");
		assert.ok(html.includes('data-testid="print-blank-submit-btn"'), "Кнопка печати бланка должна присутствовать");
		assert.ok(html.includes(order.orderNumber), "Номер заказ-наряда должен отображаться на бланке");
		assert.ok(html.includes(mat.titleRu), "Название конструкции должно отображаться на бланке");
		assert.ok(html.includes(order.shadeCode), "Цвет VITA должен отображаться на бланке");
		assert.ok(html.includes(order.dueDate.split("T")[0] ?? ""), "Срок сдачи должен отображаться на бланке");

		const barcodeSvg = generateBarcodeSvg("ЗТЛ-2609-TEST01");
		assert.ok(barcodeSvg.includes("<svg"), "Штрихкод обязан быть векторным SVG");
		assert.ok(barcodeSvg.includes("<rect"), "Штрихкод обязан содержать штрихи rect");

		const safeBarcodeSvg = generateBarcodeSvg('ЗТЛ-<script>"bad"</script>');
		assert.equal(safeBarcodeSvg.includes("<script>"), false, "Barcode SVG must escape unsafe characters");

		const qrSvg = generateQrCodeSvg("http://localhost:5173/#/portal");
		assert.ok(qrSvg.includes("<svg"), "QR-код обязан быть векторным SVG");
		assert.ok(qrSvg.includes("<rect"), "QR-код обязан содержать модули rect");
	});
});
