export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** 没登录时跳登录页，由 main.ts 注入（测试里可以不设）。 */
let onUnauthorized: () => void = () => {};
export const setUnauthorizedHandler = (fn: () => void) => (onUnauthorized = fn);

export async function api<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? (init.body ? 'POST' : 'GET'),
    credentials: 'same-origin',
    headers: init.body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    if (res.status === 401 && !path.endsWith('/login')) onUnauthorized();
    const msg = Array.isArray(data.message) ? data.message.join('；') : data.message;
    throw new ApiError(res.status, data.error ?? String(res.status), msg ?? '请求失败');
  }
  return data as T;
}

/** 上传附件：请求体是文件本身，?name=文件名。 */
export async function uploadAttachment<T>(taskId: string, file: Blob, name: string): Promise<T> {
  const res = await fetch(
    `/api/admin/tasks/${taskId}/attachments?name=${encodeURIComponent(name)}`,
    {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': file.type || 'application/octet-stream' },
      body: file,
    },
  );
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    if (res.status === 401) onUnauthorized();
    throw new ApiError(res.status, data.error ?? String(res.status), data.message ?? '上传失败');
  }
  return data as T;
}
