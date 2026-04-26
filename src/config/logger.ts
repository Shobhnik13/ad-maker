import winston from 'winston';
import DailyRotateFile from 'winston-daily-rotate-file';

const { combine, timestamp, errors, json, colorize, simple } = winston.format;

const isDev = process.env['NODE_ENV'] !== 'production';

export const logger = winston.createLogger({
  level: process.env['LOG_LEVEL'] ?? 'info',
  format: combine(timestamp(), errors({ stack: true }), json()),
  transports: [
    isDev
      ? new winston.transports.Console({
          format: combine(colorize(), simple()),
        })
      : new winston.transports.Console(),
    new DailyRotateFile({
      dirname: process.env['LOG_DIR'] ?? './logs',
      filename: 'ad-maker-%DATE%.log',
      datePattern: 'YYYY-MM-DD',
      maxFiles: '14d',
      zippedArchive: true,
    }),
  ],
});
