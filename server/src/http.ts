/** Fehler mit HTTP-Status, wird von der Fehlerbehandlung der Router als JSON ausgegeben. */
export class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}
export const fail = (status: number, message: string): never => { throw new HttpError(status, message); };
