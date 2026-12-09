export class Radiology3dDomainError extends Error {
	readonly statusCode: number;
	readonly errorCode: string;

	constructor(statusCode: number, errorCode: string, message: string) {
		super(message);
		this.name = "Radiology3dDomainError";
		this.statusCode = statusCode;
		this.errorCode = errorCode;
	}
}
