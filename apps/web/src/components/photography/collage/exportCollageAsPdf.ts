import type { BeforeAfterCollagePayload } from './collageTypes';
import { generateBeforeAfterPrintableHtml } from './printableHtmlTemplate';
import { DentePrintEngine } from '../../print/DentePrintEngine';

export function exportCollageAsPdf(payload: BeforeAfterCollagePayload): void {
	const html = generateBeforeAfterPrintableHtml(payload);
	DentePrintEngine.printHtml(html, {
		title: 'Фотопротокол до и после лечения',
		printDelayMs: 120,
	});
}
