import {
  IUser,
  IWorkflow,
  IExecution,
  IDashboardStats,
  IActivityChartPoint,
  IAppDefinition,
  ConnectorDestination,
} from '../types';

const getApiBase = (): string => {
  const envUrl = import.meta.env.VITE_API_URL;
  if (envUrl && typeof envUrl === 'string' && envUrl.trim()) {
    let clean = envUrl.trim().replace(/\/+$/, '');
    if (clean.startsWith('http') && !clean.endsWith('/api')) {
      clean += '/api';
    }
    return clean;
  }
  return '/api';
};

const API_BASE = getApiBase();

const PUBLIC_AUTH_ENDPOINTS = ['/auth/login', '/auth/register', '/auth/demo', '/auth/refresh', '/auth/logout'];

class ApiService {
  private refreshPromise: Promise<string | null> | null = null;

  private getToken(): string | null {
    return localStorage.getItem('worksync_token');
  }

  private setToken(token: string | null): void {
    if (token) {
      localStorage.setItem('worksync_token', token);
      localStorage.setItem('worksync_has_session', '1');
    } else {
      localStorage.removeItem('worksync_token');
    }
  }

  private async ensureRefreshedToken(signal?: AbortSignal): Promise<string | null> {
    if (!this.refreshPromise) {
      this.refreshPromise = this.refresh(signal)
        .then((refreshRes) => {
          if (refreshRes.success && refreshRes.token) {
            this.setToken(refreshRes.token);
            return refreshRes.token;
          }
          if (!signal?.aborted) {
            this.setToken(null);
            localStorage.removeItem('worksync_has_session');
          }
          return null;
        })
        .catch(() => {
          if (!signal?.aborted) {
            this.setToken(null);
            localStorage.removeItem('worksync_has_session');
          }
          return null;
        })
        .finally(() => {
          this.refreshPromise = null;
        });
    }
    return this.refreshPromise;
  }

  private async request<T>(
    endpoint: string,
    options: RequestInit = {},
    isRetry = false
  ): Promise<T> {
    const token = this.getToken();
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(options.headers as Record<string, string>),
    };

    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const url = `${API_BASE}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;
    const response = await fetch(url, {
      credentials: 'include',
      ...options,
      headers,
    });

    const isPublicAuth = PUBLIC_AUTH_ENDPOINTS.some((p) => endpoint.startsWith(p));

    // Attempt token refresh on 401 for all protected endpoints (including /auth/me, /auth/profile, /auth/password, /auth/preferences)
    if (response.status === 401 && !isRetry && !isPublicAuth) {
      const refreshedToken = await this.ensureRefreshedToken(options.signal ?? undefined);
      if (refreshedToken) {
        return this.request<T>(endpoint, options, true);
      }
    }

    let data: any;
    const contentType = response.headers.get('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        data = await response.json();
      } catch {
        data = { message: 'Failed to parse JSON response from server' };
      }
    } else {
      const text = await response.text();
      if (!response.ok) {
        throw new Error(`The API returned HTTP ${response.status}. Please try again.`);
      }
      data = { success: true, message: text };
    }

    if (!response.ok) {
      throw new Error(data.message || data.error || 'An unexpected error occurred');
    }

    return data;
  }

  // Auth APIs
  async register(body: { name: string; email: string; password: string; confirmPassword?: string }) {
    return this.request<{ success: boolean; token: string; user: IUser }>('/auth/register', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async login(body: { email: string; password: string }) {
    return this.request<{ success: boolean; token: string; user: IUser }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  async demoLogin(signal?: AbortSignal) {
    return this.request<{ success: boolean; token: string; user: IUser }>('/auth/demo', {
      method: 'POST',
      signal,
    });
  }

  async refresh(signal?: AbortSignal) {
    return this.request<{ success: boolean; token: string }>('/auth/refresh', {
      method: 'POST',
      signal,
    });
  }

  async logout() {
    return this.request<{ success: boolean; message: string }>('/auth/logout', {
      method: 'POST',
    });
  }

  async getMe(signal?: AbortSignal) {
    return this.request<{ success: boolean; user: IUser }>('/auth/me', { signal });
  }

  async isDemoReady() {
    const response = await fetch(`${API_BASE}/health`, {
      cache: 'no-store', signal: AbortSignal.timeout(8000),
    });
    if (![200, 503].includes(response.status) || !response.headers.get('content-type')?.includes('application/json')) return false;
    const health = await response.json();
    return health.database === 'connected';
  }

  async updateProfile(body: { name: string }) {
    return this.request<{ success: boolean; user: IUser }>('/auth/profile', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  async changePassword(body: { currentPassword: string; newPassword: string }) {
    return this.request<{ success: boolean; message: string }>('/auth/password', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  async updatePreferences(body: {
    emailNotifications: boolean;
    workflowNotifications: boolean;
    autoRetryFailed: boolean;
  }) {
    return this.request<{ success: boolean; user: IUser }>('/auth/preferences', {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  }

  // Workflow APIs
  async getWorkflows(params?: { status?: string; search?: string; sort?: string }) {
    const query = new URLSearchParams();
    if (params?.status) query.append('status', params.status);
    if (params?.search) query.append('search', params.search);
    if (params?.sort) query.append('sort', params.sort);
    const queryString = query.toString() ? `?${query.toString()}` : '';
    return this.request<{ success: boolean; count: number; workflows: IWorkflow[] }>(
      `/workflows${queryString}`
    );
  }

  async getWorkflow(id: string) {
    return this.request<{ success: boolean; workflow: IWorkflow }>(`/workflows/${id}`);
  }

  async createWorkflow(workflow: Partial<IWorkflow>) {
    return this.request<{ success: boolean; workflow: IWorkflow }>('/workflows', {
      method: 'POST',
      body: JSON.stringify(workflow),
    });
  }

  async updateWorkflow(id: string, workflow: Partial<IWorkflow>) {
    return this.request<{ success: boolean; workflow: IWorkflow }>(`/workflows/${id}`, {
      method: 'PUT',
      body: JSON.stringify(workflow),
    });
  }

  async deleteWorkflow(id: string) {
    return this.request<{ success: boolean; message: string }>(`/workflows/${id}`, {
      method: 'DELETE',
    });
  }

  async toggleWorkflow(id: string) {
    return this.request<{ success: boolean; enabled: boolean; workflow: IWorkflow }>(
      `/workflows/${id}/toggle`,
      { method: 'PATCH' }
    );
  }

  async duplicateWorkflow(id: string) {
    return this.request<{ success: boolean; workflow: IWorkflow }>(
      `/workflows/${id}/duplicate`,
      { method: 'POST' }
    );
  }

  async testWorkflow(id: string, triggerData?: Record<string, any>) {
    return this.request<{ success: boolean; execution: IExecution }>(
      `/workflows/${id}/test`,
      {
        method: 'POST',
        body: JSON.stringify({ triggerData }),
      }
    );
  }

  async getWorkflowHistory(id: string) {
    return this.request<{ success: boolean; count: number; executions: IExecution[] }>(
      `/workflows/${id}/history`
    );
  }

  async pollWorkflow(id: string) {
    return this.request<{ success: boolean; message: string; eventsFound: number }>(
      `/workflows/${id}/poll`,
      { method: 'POST' }
    );
  }

  // Execution History APIs
  async getHistory(params?: { status?: string; workflowId?: string; page?: number; limit?: number }) {
    const query = new URLSearchParams();
    if (params?.status) query.append('status', params.status);
    if (params?.workflowId) query.append('workflowId', params.workflowId);
    if (params?.page) query.append('page', String(params.page));
    if (params?.limit) query.append('limit', String(params.limit));
    const queryString = query.toString() ? `?${query.toString()}` : '';
    return this.request<{
      success: boolean;
      total: number;
      page: number;
      totalPages: number;
      executions: IExecution[];
    }>(`/history${queryString}`);
  }

  async getExecution(id: string, signal?: AbortSignal) {
    return this.request<{ success: boolean; execution: IExecution }>(`/history/${id}`, { signal });
  }

  async clearHistory() {
    return this.request<{ success: boolean; message: string }>('/history', {
      method: 'DELETE',
    });
  }

  // Analytics APIs
  async getDashboardStats() {
    return this.request<{
      success: boolean;
      stats: IDashboardStats;
      recentWorkflows: IWorkflow[];
      recentExecutions: IExecution[];
      activityChart: IActivityChartPoint[];
    }>('/analytics/stats');
  }

  // Apps APIs
  async getApps() {
    return this.request<{ success: boolean; apps: IAppDefinition[] }>('/apps');
  }

  async connectApp(appId: string, authData?: any) {
    return this.request<{ success: boolean; message: string }>(`/apps/${appId}/connect`, {
      method: 'POST',
      body: JSON.stringify({ authData }),
    });
  }

  async getAppDestinations(appId: 'linear' | 'todoist', cursor?: string, signal?: AbortSignal) {
    const query = cursor ? `?cursor=${encodeURIComponent(cursor)}` : '';
    return this.request<{ success: boolean; destinations: ConnectorDestination[]; nextCursor: string | null }>(
      `/apps/${appId}/destinations${query}`, { signal },
    );
  }

  async getOAuthStartUrl(appId: string) {
    const origin = typeof window !== 'undefined' && window.location ? window.location.origin : '';
    const query = origin ? `?mode=json&return_to=${encodeURIComponent(origin)}` : '?mode=json';
    return this.request<{ success: boolean; url: string }>(`/apps/${appId}/oauth/start${query}`);
  }

  async disconnectApp(appId: string) {
    return this.request<{ success: boolean; message: string }>(`/apps/${appId}/disconnect`, {
      method: 'POST',
    });
  }

  getWebhookUrl(webhookId: string): string {
    const base = API_BASE.startsWith('http') ? API_BASE : `${window.location.origin}${API_BASE}`;
    return `${base.replace(/\/+$/, '')}/workflows/webhook/${webhookId}`;
  }
}

export const api = new ApiService();
