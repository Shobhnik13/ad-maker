import * as bizSdk from 'facebook-nodejs-business-sdk';
import { config } from '../../config/index';

const { FacebookAdsApi } = bizSdk;

let initialized = false;

export function getMetaApi(): typeof bizSdk {
  if (!initialized) {
    FacebookAdsApi.init(config.meta.accessToken);
    initialized = true;
  }
  return bizSdk;
}

export function getAdAccountId(): string {
  return config.meta.adAccountId;
}
