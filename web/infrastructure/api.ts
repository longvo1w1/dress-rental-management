export class HttpError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
    public fields: { path: string; message: string }[] = [],
  ) {
    super(message);
  }
}
export async function readJson(res: Response) {
  if (res.headers.get('content-type')?.includes('json')) {
    try {
      return await res.json();
    } catch {
      /* Invalid upstream response */
    }
  }
  throw new HttpError(
    res.status,
    'INVALID_RESPONSE',
    res.status === 503
      ? 'Máy chủ tạm ngừng hoạt động. Kiểm tra lại dữ liệu trước khi thử lại.'
      : 'Máy chủ trả về dữ liệu không hợp lệ. Vui lòng tải lại để kiểm tra kết quả.',
  );
}
let refreshing: Promise<void> | null = null;
let requestBranch: string | null = null;
export function setRequestBranch(branch: string | null) {
  requestBranch = branch;
}
const isHrRequest = (path: string) =>
  /^\/(pricing|coupons|rental-images|rentals|wardrobe|rental-ledger|employees|employee-options|workforce|workforce-board|work-shifts|employee-schedules|attendance|attendance-adjustments|attendance-payroll|shift-requests|overtime|payroll-periods|payroll-entries|salary-structures|payslips)(?:[/?-]|$)/.test(
    path,
  );
async function refresh() {
  const res = await fetch('/api/auth/refresh', {
    method: 'POST',
    credentials: 'include',
    headers: { 'X-Requested-With': '79sports' },
  });
  if (!res.ok) throw new HttpError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn.');
}
export async function api<T>(
  path: string,
  options: {
    method?: string;
    body?: unknown;
    expectedBranch?: string | null;
    signal?: AbortSignal;
  } = {},
  retry = true,
): Promise<T> {
  options = {
    ...options,
    expectedBranch: options.expectedBranch === undefined ? requestBranch : options.expectedBranch,
  };
  const res = await fetch(`/api${path}`, {
    signal: options.signal,
    method: options.method ?? 'GET',
    credentials: 'include',
    headers: {
      'Content-Type': options.body instanceof File ? options.body.type : 'application/json',
      'X-Requested-With': '79sports',
      ...(isHrRequest(path) && options.expectedBranch
        ? { 'X-Expected-Branch': options.expectedBranch }
        : {}),
    },
    ...(options.body !== undefined
      ? { body: options.body instanceof File ? options.body : JSON.stringify(options.body) }
      : {}),
  });
  const data = await readJson(res);
  if (res.status === 401 && data.error?.code === 'SESSION_EXPIRED' && retry) {
    try {
      if (!refreshing)
        refreshing = refresh().finally(() => {
          refreshing = null;
        });
      await refreshing;
      return api<T>(path, options, false);
    } catch {
      window.dispatchEvent(new Event('auth-expired'));
      throw new HttpError(401, 'UNAUTHENTICATED', 'Phiên đăng nhập đã hết hạn.');
    }
  }
  if (!res.ok) {
    if (res.status === 401 && path !== '/auth/login')
      window.dispatchEvent(new Event('auth-expired'));
    if (data.error?.code === 'PASSWORD_CHANGE_REQUIRED')
      window.dispatchEvent(new Event('password-required'));
    throw new HttpError(
      res.status,
      data.error?.code ?? 'REQUEST_FAILED',
      data.error?.message ?? 'Không thể kết nối máy chủ.',
      data.error?.fields ?? [],
    );
  }
  if (options.method && options.method !== 'GET' && /payments|sepay/.test(path))
    window.dispatchEvent(new Event('billing-changed'));
  return data as T;
}

export async function fileApi(
  path: string,
  file?: File,
  retry = true,
  expectedBranch = requestBranch,
): Promise<Response> {
  const res = await fetch(`/api${path}`, {
    method: file ? 'POST' : 'GET',
    credentials: 'include',
    headers: {
      'X-Requested-With': '79sports',
      ...(isHrRequest(path) && expectedBranch ? { 'X-Expected-Branch': expectedBranch } : {}),
      ...(file
        ? {
            'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'X-File-Name': encodeURIComponent(file.name),
          }
        : {}),
    },
    ...(file ? { body: file } : {}),
  });
  if (!res.ok) {
    const data = await readJson(res);
    if (res.status === 401 && data.error?.code === 'SESSION_EXPIRED' && retry) {
      if (!refreshing)
        refreshing = refresh().finally(() => {
          refreshing = null;
        });
      await refreshing;
      return fileApi(path, file, false, expectedBranch);
    }
    if (res.status === 401) window.dispatchEvent(new Event('auth-expired'));
    throw new HttpError(
      res.status,
      data.error?.code ?? 'REQUEST_FAILED',
      data.error?.message ?? 'Không thể xử lý tệp.',
    );
  }
  return res;
}
export async function download(path: string, filename: string, useResponseFilename = false) {
  const response = await fileApi(path);
  const declared = response.headers
    .get('content-disposition')
    ?.match(/filename="([A-Za-z0-9_.-]+)"/)?.[1];
  const blob = await response.blob(),
    url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = useResponseFilename && declared ? declared : filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
