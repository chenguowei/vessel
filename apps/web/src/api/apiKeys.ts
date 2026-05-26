import { api } from './client';

export interface AppApiKeyRow {
  id: string;
  appId: string;
  name: string;
  createdAt: number | null;
  revokedAt: number | null;
}

export interface AppApiKeyCreated extends AppApiKeyRow {
  plaintext: string;
}

export const apiKeys = {
  list:   (appId: string) => api.get<AppApiKeyRow[]>(`/apps/${appId}/api-keys`),
  create: (appId: string, name: string) =>
    api.post<AppApiKeyCreated>(`/apps/${appId}/api-keys`, { name }),
  revoke: (appId: string, keyId: string) =>
    api.delete<AppApiKeyRow>(`/apps/${appId}/api-keys/${keyId}`),
};
