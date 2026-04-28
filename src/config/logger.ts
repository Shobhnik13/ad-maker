import winston from 'winston';

const { combine, timestamp, errors, colorize, json, printf } = winston.format;

const prettyFormat = printf(({ level, message, timestamp: ts, ...meta }) => {
  const time = typeof ts === 'string' ? ts.slice(11, 23) : '';
  const metaClean = { ...meta };
  delete metaClean['service'];

  const hasFields = Object.keys(metaClean).length > 0;
  const fields = hasFields
    ? '\n' +
      Object.entries(metaClean)
        .map(([k, v]) => {
          const val =
            typeof v === 'object' && v !== null
              ? JSON.stringify(v, null, 2)
                  .split('\n')
                  .map((l, i) => (i === 0 ? l : '              ' + l))
                  .join('\n')
              : String(v);
          return `  ${k.padEnd(20)} ${val}`;
        })
        .join('\n')
    : '';

  return `${time} ${level.padEnd(5)} ${message}${fields}`;
});

const isDev = process.env['NODE_ENV'] !== 'production';

export const logger = winston.createLogger({
  level: process.env['LOG_LEVEL'] ?? 'info',
  format: combine(timestamp(), errors({ stack: true }), json()),
  transports: [
    new winston.transports.Console({
      format: isDev ? combine(colorize(), timestamp(), prettyFormat) : combine(timestamp(), json()),
    }),
  ],
});
