export class SupplyEdoDomainError extends Error {
	public readonly statusCode: number;
	public readonly code: string;

	constructor(statusCode: number, code: string, message: string) {
		super(message);
		this.name = "SupplyEdoDomainError";
		this.statusCode = statusCode;
		this.code = code;
	}
}
