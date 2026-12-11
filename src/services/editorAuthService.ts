export type EditorPasswordSource = 'env' | 'claimed' | 'unconfigured' | 'unavailable';

export interface EditorAuthStatus {
  configured: boolean;
  source: EditorPasswordSource;
}

export async function fetchEditorStatus(): Promise<EditorAuthStatus> {
  try {
    const res = await fetch('/api/editor/status');
    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('application/json')) {
      return { configured: false, source: 'unavailable' };
    }
    const data = (await res.json()) as { configured?: boolean; source?: EditorPasswordSource };
    return {
      configured: Boolean(data.configured),
      source: data.source || 'unconfigured',
    };
  } catch {
    return { configured: false, source: 'unavailable' };
  }
}

export async function setupEditorPassword(password: string): Promise<string> {
  const res = await fetch('/api/editor/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Could not set editor password.');
  }
  return data.token;
}

export async function unlockEditorWithPassword(password: string): Promise<string> {
  const res = await fetch('/api/editor/unlock', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ password }),
  });
  const data = (await res.json().catch(() => ({}))) as { token?: string; error?: string };
  if (!res.ok || !data.token) {
    throw new Error(data.error || 'Incorrect editor password.');
  }
  return data.token;
}

export async function verifyEditorSession(token: string): Promise<boolean> {
  if (!token) return false;
  try {
    const res = await fetch('/api/editor/verify', {
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { valid?: boolean };
    return Boolean(data.valid);
  } catch {
    return false;
  }
}
