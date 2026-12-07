import pino from 'pino';
import { config } from '../config.js';
const prettyTarget = 'pino-pretty';
export const logger = pino({
    level: config.env === 'production' ? 'info' : 'debug',
    ...(config.env === 'production'
        ? {}
        : {
            transport: {
                target: prettyTarget,
                options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
            },
        }),
});
