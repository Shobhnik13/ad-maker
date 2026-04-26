import { ValidationError } from '../errors/ValidationError';

const BLOCKED_PATTERNS = [
  /^localhost/i,
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[01])\./,
  /^::1/,
  /^fd[0-9a-f]{2}:/i,
];

export function validateUrl(url: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ValidationError('Invalid URL format', [{ field: 'url', message: 'Must be a valid URL' }]);
  }

  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new ValidationError('Invalid URL protocol', [
      { field: 'url', message: 'URL must use http or https' },
    ]);
  }

  const host = parsed.hostname;
  for (const pattern of BLOCKED_PATTERNS) {
    if (pattern.test(host)) {
      throw new ValidationError('URL not allowed', [
        { field: 'url', message: 'Private/internal URLs are not permitted' },
      ]);
    }
  }

  return parsed;
}
