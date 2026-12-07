export class DataSourceError extends Error {
    code;
    constructor(message, code) {
        super(message);
        this.code = code;
        this.name = 'DataSourceError';
    }
}
