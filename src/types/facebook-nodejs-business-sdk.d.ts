declare module 'facebook-nodejs-business-sdk' {
  export class FacebookAdsApi {
    static init(accessToken: string): FacebookAdsApi;
  }

  export class AdAccount {
    constructor(id: string);
    createCampaign(fields: string[], params: Record<string, unknown>): Promise<{ id: string }>;
    createAdSet(fields: string[], params: Record<string, unknown>): Promise<{ id: string }>;
    createAdCreative(fields: string[], params: Record<string, unknown>): Promise<{ id: string }>;
    createAd(fields: string[], params: Record<string, unknown>): Promise<{ id: string }>;
    createAdVideo(fields: string[], params: Record<string, unknown>): Promise<{ id: string }>;
    createAdImage(fields: string[], params: Record<string, unknown>): Promise<{ images: Record<string, { hash: string; url: string }> }>;
    getInsights(fields: string[], params: Record<string, unknown>): Promise<unknown[]>;
  }

  export class Campaign {
    static Fields: Record<string, string>;
    constructor(id: string);
    update(fields: string[], params: Record<string, unknown>): Promise<void>;
    getInsights(fields: string[], params: Record<string, unknown>): Promise<unknown[]>;
  }

  export class AdSet {
    static Fields: Record<string, string>;
    constructor(id: string);
    getInsights(fields: string[], params: Record<string, unknown>): Promise<unknown[]>;
  }

  export class AdCreative {
    static Fields: Record<string, string>;
    constructor(id: string);
  }

  export class Ad {
    static Fields: Record<string, string>;
    constructor(id: string);
    getInsights(fields: string[], params: Record<string, unknown>): Promise<unknown[]>;
  }

  export class AdVideo {
    static Fields: Record<string, string>;
    constructor(id: string);
  }

  export class AdsInsights {
    static Fields: Record<string, string>;
  }
}
