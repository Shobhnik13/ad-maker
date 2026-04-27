import fs from 'fs';
import path from 'path';
import { S3Client, PutObjectCommand } from '@aws-sdk/client-s3';
import { config } from '../../config/index';
import { logger } from '../../config/logger';

function isR2Configured(): boolean {
  const { accountId, accessKeyId, secretAccessKey, bucket, publicUrl } = config.r2;
  return !!(accountId && accessKeyId && secretAccessKey && bucket && publicUrl);
}

function getS3Client(): S3Client {
  return new S3Client({
    region: 'auto',
    endpoint: `https://${config.r2.accountId}.r2.cloudflarestorage.com`,
    credentials: {
      accessKeyId: config.r2.accessKeyId,
      secretAccessKey: config.r2.secretAccessKey,
    },
  });
}

export async function saveImage(buffer: Buffer, filename: string): Promise<string> {
  if (isR2Configured()) {
    const client = getS3Client();
    await client.send(new PutObjectCommand({
      Bucket: config.r2.bucket,
      Key: filename,
      Body: buffer,
      ContentType: 'image/png',
    }));
    const url = `${config.r2.publicUrl}/${filename}`;
    logger.info('Image uploaded to R2', { filename, url });
    return url;
  }

  // Fallback: save to local disk
  const dir = path.join(process.cwd(), 'public', 'generated');
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(path.join(dir, filename), buffer);
  logger.info('Image saved to disk', { filename });
  return `/generated/${filename}`;
}
