import type { ProjectedState } from "../game/view";
import type { AiSettings, CampaignListItem, InputMode, MemoryRecord, SummaryRecord, TurnView } from "../shared/api";

export type { ProjectedState, TurnView, InputMode, AiSettings, MemoryRecord, SummaryRecord, CampaignListItem };

export interface CampaignView {
  campaignId: string;
  headTurnId: number;
  depth: number;
  canRedo: boolean;
  state: ProjectedState;
  turns: TurnView[];
  ai: AiSettings;
  memoryCount: number;
  busy: boolean;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

type Transport = (url: string, init: RequestInit) => Promise<Response>;
let transport: Transport = (url, init) => fetch(url, init);
/** The artifact build answers /api/* inside the page instead of over the network. */
export function setTransport(t: Transport) {
  transport = t;
}

async function req<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await transport(`/api${url}`, { method, headers: body !== undefined ? { "content-type": "application/json" } : {}, body: body !== undefined ? JSON.stringify(body) : undefined, signal });
  } catch (e) {
    if ((e as Error).name === "AbortError") throw e;
    throw new ApiError("Cannot reach the Everwake server. Is it running?", 0);
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((data as { error?: string }).error ?? `Request failed (${res.status})`, res.status);
  return data as T;
}

export const api = {
  get: <T>(url: string) => req<T>("GET", url),
  post: <T>(url: string, body: unknown = {}, signal?: AbortSignal) => req<T>("POST", url, body, signal),
  put: <T>(url: string, body: unknown) => req<T>("PUT", url, body),
  patch: <T>(url: string, body: unknown) => req<T>("PATCH", url, body),
  del: <T>(url: string) => req<T>("DELETE", url),
};

export const newClientId = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`);
