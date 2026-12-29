import "../../../../testCssStub.mjs";
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { OrthopedicPassportSpecsTable } from "../passport/OrthopedicPassportSpecsTable.js";

describe("OrthopedicPassportSpecsTable", () => {
	it("не выдумывает уступ, тип фиксации и 100% биосовместимость при пустых полях", () => {
		const html = renderToStaticMarkup(
			<OrthopedicPassportSpecsTable
				passport={{
					toothFdi: "26",
					constructionName: "Коронка на имплантате",
					material: "Диоксид циркония",
					colorVita: "A2",
					preparationMarginLabel: "   ",
					fixationTypeLabel: "",
				}}
				batchLot="Не указан"
				standards="ГОСТ ISO 6872:2015"
			/>,
		);

		assert.equal(html.includes("100% биосовместимо"), false);
		assert.equal(html.includes("Chamfer"), false);
		assert.equal(html.includes("Постоянная цементная фиксация"), false);
		assert.ok(html.includes("Не указана"));
		assert.ok(html.includes("Не указан"));
		assert.ok(html.includes("ГОСТ ISO 6872:2015"));
	});

	it("показывает переданные врачом границу препарирования и вид фиксации без подмены", () => {
		const html = renderToStaticMarkup(
			<OrthopedicPassportSpecsTable
				passport={{
					toothFdi: "11",
					constructionName: "Винир",
					material: "Керамика",
					colorVita: "BL2",
					preparationMarginLabel: "Плечевой уступ 0.5 мм",
					fixationTypeLabel: "Адгезивная фиксация",
				}}
				batchLot="LOT-42"
				standards="ГОСТ 31572"
			/>,
		);

		assert.ok(html.includes("Плечевой уступ 0.5 мм"));
		assert.ok(html.includes("Адгезивная фиксация"));
		assert.ok(html.includes("LOT-42"));
		assert.equal(html.includes("100% биосовместимо"), false);
	});
});
