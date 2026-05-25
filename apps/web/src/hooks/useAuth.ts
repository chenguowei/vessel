import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';

export interface MeResponse {
  user: { uid: string; tid: string; role: 'admin' | 'editor' | 'viewer' };
}

export function useAuth() {
  const q = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      try {
        return await api.get<MeResponse>('/auth/me');
      } catch {
        return null;
      }
    },
    retry: false,
  });
  return { user: q.data?.user ?? null, loading: q.isLoading };
}

export async function login(email: string, password: string) {
  return api.post<{ token: string; user: { id: string; email: string; role: string; tenantId: string } }>(
    '/auth/login', { email, password },
  );
}

export async function logout() {
  await api.post('/auth/logout');
}
