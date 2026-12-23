import type {
  ApiClayAttestationProvider,
  ApiClayCallOptions,
  ApiClayClientOptions,
  ApiClayStorageAdapter,
  StorageMode,
} from "@apiclay/web";
import { ApiClayClient, ApiClayError } from "@apiclay/web";

export { ApiClayClient, ApiClayError };

export type CapacitorPlatform = "ios" | "android" | "web";

export interface CapacitorHttpPlugin {
  request(options: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    data?: unknown;
    connectTimeout?: number;
    readTimeout?: number;
  }): Promise<{
    status: number;
    headers?: Record<string, string>;
    data?: unknown;
  }>;
}

export interface ApiClayCapacitorStartOptions {
  ios?: string;
  android?: string;
  web?: string;
  platform?: CapacitorPlatform;
  baseUrl?: string;
  appVersion?: string;
  fetchImpl?: typeof fetch | null;
  capacitorHttp?: CapacitorHttpPlugin | null;
  timeoutMs?: number;
  maxRetries?: number;
  allowInsecureHttp?: boolean;
  storage?: StorageMode | ApiClayStorageAdapter;
  attestationProvider?: ApiClayAttestationProvider | null;
  attestationMode?: "auto" | "required" | "off";
}

export function detectCapacitorPlatform(explicitPlatform?: CapacitorPlatform): CapacitorPlatform;
export function createCapacitorNativeFetch(capacitorHttp: CapacitorHttpPlugin, timeoutMs?: number): typeof fetch;

export class ApiClayCapacitorClient {
  constructor(options?: ApiClayClientOptions);
  readonly platform: CapacitorPlatform | "";
  start(options: ApiClayCapacitorStartOptions): this;
  stop(): void;
  call<T = unknown>(
    route: string,
    params?: Record<string, unknown>,
    options?: ApiClayCallOptions
  ): Promise<T>;
}

export const ApiClay: ApiClayCapacitorClient;
export default ApiClay;
