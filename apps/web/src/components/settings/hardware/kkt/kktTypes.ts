export interface TestReceiptResult {
	docNum: string | null;
	fpd: string | null;
	qrString: string;
	totalRub: number;
	timestamp: string;
	fiscalMissing?: boolean | undefined;
}
