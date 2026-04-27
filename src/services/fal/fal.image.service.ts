// fal.ai FLUX image pipeline removed — images now use OpenAI gpt-image-2.
// FalJobStatus kept here because fal.video.service imports it.
export type FalJobStatus = 'IN_QUEUE' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
