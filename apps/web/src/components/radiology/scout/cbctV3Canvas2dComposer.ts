/**
 * cbctV3Canvas2dComposer.ts — Browser OffscreenCanvas / HTMLCanvasElement sheet composer
 * with JPEG budget encoding (`q=0.90..0.55`) and optional PNG mode. Zero Node imports.
 */

import {
	estimateBase64Bytes,
	type ComposeSheetInput,
	type ComposedSheetImage,
} from "./cbctV3PackTypes";

type BrowserCanvasHandle =
	| { readonly kind: "offscreen"; readonly canvas: OffscreenCanvas }
	| { readonly kind: "html"; readonly canvas: HTMLCanvasElement };

type Canvas2dContext = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

async function blobToBase64(blob: Blob): Promise<string> {
	const buf = new Uint8Array(await blob.arrayBuffer());
	let binary = "";
	const chunk = 0x8000;
	for (let i = 0; i < buf.length; i += chunk) {
		binary += String.fromCharCode(...buf.subarray(i, Math.min(buf.length, i + chunk)));
	}
	return btoa(binary);
}

function getCanvas2dContext(handle: BrowserCanvasHandle): Canvas2dContext | null {
	return handle.kind === "offscreen"
		? handle.canvas.getContext("2d")
		: handle.canvas.getContext("2d");
}

function createBrowserCanvas(width: number, height: number): BrowserCanvasHandle | null {
	if (typeof OffscreenCanvas !== "undefined") {
		return { kind: "offscreen", canvas: new OffscreenCanvas(width, height) };
	}
	if (typeof document !== "undefined" && typeof document.createElement === "function") {
		const canvas = document.createElement("canvas");
		canvas.width = width;
		canvas.height = height;
		return { kind: "html", canvas };
	}
	return null;
}

function cellHFooterCenter(cellHeightPx: number, footerH: number): number {
	return cellHeightPx - Math.floor(footerH / 2);
}

async function encodeCanvasWithBudget(
	handle: BrowserCanvasHandle,
	jpegQuality: number,
	maxBytesPerSheet: number,
	preferPng: boolean,
): Promise<{ base64: string; mimeType: "image/jpeg" | "image/png"; approxBytes: number }> {
	if (preferPng && handle.kind === "offscreen") {
		const blob = await handle.canvas.convertToBlob({ type: "image/png", quality: 1 });
		const base64 = await blobToBase64(blob);
		return { base64, mimeType: "image/png", approxBytes: blob.size };
	}
	const qualities = [jpegQuality, 0.86, 0.82, 0.78, 0.72]
		.map((q) => Math.max(0.55, Math.min(0.95, q)))
		.filter((q, idx, arr) => idx === 0 || q < (arr[idx - 1] ?? 1));
	let lastBase64 = "";
	let lastBytes = 0;
	for (const q of qualities) {
		if (handle.kind === "offscreen") {
			const blob = await handle.canvas.convertToBlob({ type: "image/jpeg", quality: q });
			const base64 = await blobToBase64(blob);
			lastBase64 = base64;
			lastBytes = blob.size;
			if (lastBytes <= maxBytesPerSheet) {
				return { base64, mimeType: "image/jpeg", approxBytes: lastBytes };
			}
		} else {
			const url = handle.canvas.toDataURL("image/jpeg", q);
			const comma = url.indexOf(",");
			if (url.startsWith("data:image/jpeg;base64,") && comma > 0) {
				lastBase64 = url.slice(comma + 1);
				lastBytes = estimateBase64Bytes(lastBase64);
				if (lastBytes <= maxBytesPerSheet) {
					return { base64: lastBase64, mimeType: "image/jpeg", approxBytes: lastBytes };
				}
			}
		}
	}
	return { base64: lastBase64, mimeType: "image/jpeg", approxBytes: lastBytes };
}

export async function composeSheetBrowserCanvas(
	input: ComposeSheetInput,
): Promise<ComposedSheetImage | null> {
	const sheetPad = 12;
	const sheetHeaderH = 48;
	const gap = 10;
	const totalW = sheetPad * 2 + input.columns * input.cellWidthPx + (input.columns - 1) * gap;
	const totalH = sheetHeaderH + sheetPad + input.rows * input.cellHeightPx + (input.rows - 1) * gap + sheetPad;

	const mainHandle = createBrowserCanvas(totalW, totalH);
	if (!mainHandle) return null;
	const ctx = getCanvas2dContext(mainHandle);
	if (!ctx || typeof ImageData === "undefined") return null;

	const headerH = input.compact ? 24 : 30;
	const axisTopH = input.compact ? 0 : 20;
	const axisLeftW = input.compact ? 18 : 42;
	const axisRightW = input.compact ? 18 : 22;
	const footerH = input.compact ? 18 : 22;

	ctx.fillStyle = "#090d14";
	ctx.fillRect(0, 0, totalW, totalH);
	ctx.fillStyle = "#0f172a";
	ctx.fillRect(0, 0, totalW, sheetHeaderH);
	ctx.strokeStyle = "#1e293b";
	ctx.lineWidth = 1;
	ctx.beginPath();
	ctx.moveTo(0, sheetHeaderH);
	ctx.lineTo(totalW, sheetHeaderH);
	ctx.stroke();

	ctx.fillStyle = "#f8fafc";
	ctx.font = "700 16px 'Segoe UI', Arial, sans-serif";
	ctx.textAlign = "left";
	ctx.fillText(input.sheetTitleRu, sheetPad + 4, 22);
	ctx.fillStyle = "#94a3b8";
	ctx.font = "400 11.5px 'Segoe UI', Arial, sans-serif";
	ctx.fillText(input.sheetSubtitleRu, sheetPad + 4, 39);

	for (let idx = 0; idx < input.panels.length; idx++) {
		const panel = input.panels[idx];
		if (!panel) continue;
		const col = idx % input.columns;
		const row = Math.floor(idx / input.columns);
		if (row >= input.rows) continue;
		const px0 = sheetPad + col * (input.cellWidthPx + gap);
		const py0 = sheetHeaderH + sheetPad + row * (input.cellHeightPx + gap);

		ctx.fillStyle = "#0d131d";
		ctx.fillRect(px0, py0, input.cellWidthPx, input.cellHeightPx);
		ctx.strokeStyle = "#243044";
		ctx.lineWidth = 1;
		ctx.strokeRect(px0 + 0.5, py0 + 0.5, input.cellWidthPx - 1, input.cellHeightPx - 1);

		ctx.fillStyle = "#131c2b";
		ctx.fillRect(px0 + 1, py0 + 1, input.cellWidthPx - 2, headerH);
		ctx.fillStyle = "#f1f5f9";
		ctx.font = input.compact ? "700 11px 'Segoe UI', Arial, sans-serif" : "700 13px 'Segoe UI', Arial, sans-serif";
		ctx.textAlign = "left";
		ctx.fillText(panel.titleRu, px0 + 10, py0 + (input.compact ? 16 : 20));
		if (panel.subtitle) {
			ctx.fillStyle = "#5eead4";
			ctx.font = input.compact ? "600 10px 'Segoe UI', Arial, sans-serif" : "600 11px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "right";
			ctx.fillText(panel.subtitle, px0 + input.cellWidthPx - 10, py0 + (input.compact ? 16 : 20));
		}

		const imgAreaX = px0 + axisLeftW;
		const imgAreaY = py0 + headerH + (panel.drawGrid ? axisTopH : 4);
		const usableW = Math.max(20, input.cellWidthPx - axisLeftW - axisRightW);
		const usableH = Math.max(20, input.cellHeightPx - headerH - (panel.drawGrid ? axisTopH : 4) - footerH);
		const scale = Math.min(usableW / Math.max(1, panel.width), usableH / Math.max(1, panel.height));
		const drawW = Math.max(1, Math.round(panel.width * scale));
		const drawH = Math.max(1, Math.round(panel.height * scale));
		const offX = imgAreaX + Math.floor((usableW - drawW) / 2);
		const offY = imgAreaY + Math.floor((usableH - drawH) / 2);

		const tmpHandle = createBrowserCanvas(panel.width, panel.height);
		const tmpCtx = tmpHandle ? getCanvas2dContext(tmpHandle) : null;
		if (tmpHandle && tmpCtx) {
			const buf = new Uint8ClampedArray(panel.rgba.length);
			buf.set(panel.rgba);
			tmpCtx.putImageData(new ImageData(buf, panel.width, panel.height), 0, 0);
			ctx.imageSmoothingEnabled = true;
			ctx.imageSmoothingQuality = "high";
			ctx.drawImage(tmpHandle.canvas, offX, offY, drawW, drawH);
			tmpHandle.canvas.width = 0;
			tmpHandle.canvas.height = 0;
		}

		ctx.strokeStyle = "rgba(56, 189, 248, 0.45)";
		ctx.lineWidth = 1;
		ctx.strokeRect(offX - 0.5, offY - 0.5, drawW + 1, drawH + 1);

		if (panel.drawGrid) {
			for (let c = 1; c < 10; c++) {
				const gx = offX + (c / 10) * drawW;
				const isMajor = c % 2 === 0;
				ctx.strokeStyle = isMajor ? "rgba(20,184,166,0.48)" : "rgba(20,184,166,0.24)";
				ctx.lineWidth = isMajor ? 1.1 : 0.7;
				ctx.setLineDash(isMajor ? [5, 4] : [3, 5]);
				ctx.beginPath();
				ctx.moveTo(gx, offY);
				ctx.lineTo(gx, offY + drawH);
				ctx.stroke();
			}
			for (let r = 1; r < 10; r++) {
				const gy = offY + (r / 10) * drawH;
				const isMajor = r % 2 === 0;
				ctx.strokeStyle = isMajor ? "rgba(20,184,166,0.48)" : "rgba(20,184,166,0.24)";
				ctx.lineWidth = isMajor ? 1.1 : 0.7;
				ctx.setLineDash(isMajor ? [5, 4] : [3, 5]);
				ctx.beginPath();
				ctx.moveTo(offX, gy);
				ctx.lineTo(offX + drawW, gy);
				ctx.stroke();
			}
			ctx.setLineDash([]);
			ctx.fillStyle = "#5eead4";
			ctx.font = "700 11px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "center";
			for (let c = 0; c < 10; c++) {
				ctx.fillText(String.fromCharCode(65 + c), offX + ((c + 0.5) / 10) * drawW, offY - 5);
			}
			ctx.font = "600 10.5px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "right";
			for (const val of [0, 200, 400, 600, 800, 1000]) {
				const ty = offY + (val / 1000) * drawH;
				ctx.fillText(String(val), offX - 6, ty + 3.5);
			}
		}

		ctx.fillStyle = "#fbbf24";
		ctx.font = "700 11.5px 'Segoe UI', Arial, sans-serif";
		if (panel.leftLabel) {
			ctx.textAlign = "right";
			ctx.fillText(panel.leftLabel, offX - (panel.drawGrid ? 24 : 5), offY + drawH / 2 + 4);
		}
		if (panel.rightLabel) {
			ctx.textAlign = "left";
			ctx.fillText(panel.rightLabel, offX + drawW + 5, offY + drawH / 2 + 4);
		}

		// Separated footer: 10 мм anchored strictly left, metadata strictly right (zero overlap)
		const footerMidY = py0 + cellHFooterCenter(input.cellHeightPx, footerH);
		const barAnchorX = input.compact ? px0 + 10 : offX;
		const rightAnchorX = input.compact ? px0 + input.cellWidthPx - 10 : offX + drawW - 2;
		if (panel.mmPerPx && panel.mmPerPx > 0) {
			const barPx = Math.max(
				10,
				Math.min(Math.floor(input.compact ? input.cellWidthPx * 0.25 : drawW * 0.45), Math.round((10 / panel.mmPerPx) * scale)),
			);
			ctx.fillStyle = "#14b8a6";
			ctx.fillRect(barAnchorX, footerMidY - 1, barPx, 3);
			ctx.fillStyle = "#5eead4";
			ctx.font = input.compact ? "600 9.5px 'Segoe UI', Arial, sans-serif" : "600 10px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "left";
			ctx.fillText("10 мм", barAnchorX + barPx + 5, footerMidY + 3.5);
		}
		if (panel.footerRightRu) {
			ctx.fillStyle = "#94a3b8";
			ctx.font = input.compact ? "400 9.5px 'Segoe UI', Arial, sans-serif" : "400 10px 'Segoe UI', Arial, sans-serif";
			ctx.textAlign = "right";
			ctx.fillText(panel.footerRightRu, rightAnchorX, footerMidY + 3.5);
		}

		if (input.archMapOverlay) {
			const ov = input.archMapOverlay;
			const toPx = (wx: number, wy: number) => ({
				x: offX + ((wx - ov.roiMinX) / Math.max(1e-3, ov.roiSpanX)) * drawW,
				y: offY + ((wy - ov.roiMinY) / Math.max(1e-3, ov.roiSpanY)) * drawH,
			});
			ctx.strokeStyle = "rgba(20, 184, 166, 0.88)";
			ctx.lineWidth = 2.2;
			ctx.beginPath();
			ov.splinePointsMm.forEach((p, i) => {
				const q = toPx(p.x, p.y);
				if (i === 0) ctx.moveTo(q.x, q.y);
				else ctx.lineTo(q.x, q.y);
			});
			ctx.stroke();

			for (const st of ov.stations) {
				const pIn = toPx(st.xMm - st.buccalX * 4.5, st.yMm - st.buccalY * 4.5);
				const pOut = toPx(st.xMm + st.buccalX * 5.0, st.yMm + st.buccalY * 5.0);
				const pLbl = toPx(st.xMm + st.buccalX * 9.0, st.yMm + st.buccalY * 9.0);
				ctx.strokeStyle = "#fbbf24";
				ctx.lineWidth = 2;
				ctx.beginPath();
				ctx.moveTo(pIn.x, pIn.y);
				ctx.lineTo(pOut.x, pOut.y);
				ctx.stroke();

				ctx.fillStyle = "#22d3ee";
				ctx.beginPath();
				ctx.arc(pOut.x, pOut.y, 2.6, 0, Math.PI * 2);
				ctx.fill();

				ctx.fillStyle = "rgba(15, 23, 42, 0.92)";
				ctx.strokeStyle = "#fbbf24";
				ctx.lineWidth = 1.4;
				ctx.beginPath();
				ctx.arc(pLbl.x, pLbl.y, 10.5, 0, Math.PI * 2);
				ctx.fill();
				ctx.stroke();

				ctx.fillStyle = "#fde68a";
				ctx.font = "700 11px 'Segoe UI', Arial, sans-serif";
				ctx.textAlign = "center";
				ctx.fillText(String(st.idx), pLbl.x, pLbl.y + 4);
			}
		}
	}

	const encoded = await encodeCanvasWithBudget(
		mainHandle,
		input.jpegQuality,
		input.maxBytesPerSheet,
		input.preferPng,
	);
	mainHandle.canvas.width = 0;
	mainHandle.canvas.height = 0;
	return {
		base64: encoded.base64,
		mimeType: encoded.mimeType,
		widthPx: totalW,
		heightPx: totalH,
		approxBytes: encoded.approxBytes,
	};
}
