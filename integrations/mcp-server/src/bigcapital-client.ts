export class BigcapitalApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'BigcapitalApiError';
  }
}

type QueryValue = string | number | boolean | null | undefined | QueryValue[] | { [key: string]: QueryValue };

/**
 * Encodes nested query objects the way the server's `qs` ("extended") parser
 * reads them: arrays as `key[]=v`, objects as `key[sub]=v`.
 */
export function encodeQuery(query: Record<string, QueryValue> = {}): string {
  const parts: string[] = [];
  const add = (key: string, value: QueryValue) => {
    if (value === undefined || value === null || value === '') return;
    if (Array.isArray(value)) {
      value.forEach((item, index) =>
        typeof item === 'object' && item !== null ? add(`${key}[${index}]`, item) : add(`${key}[]`, item),
      );
    } else if (typeof value === 'object') {
      for (const [sub, subValue] of Object.entries(value)) add(`${key}[${sub}]`, subValue);
    } else {
      parts.push(`${encodeURIComponent(key)}=${encodeURIComponent(String(value))}`);
    }
  };
  for (const [key, value] of Object.entries(query)) add(key, value);
  return parts.length ? `?${parts.join('&')}` : '';
}

export interface RequestOptions {
  query?: Record<string, QueryValue>;
  body?: unknown;
  accept?: string;
}

/** Minimal client for the Bigcapital REST API, authenticated with an API key. */
export class BigcapitalClient {
  constructor(
    private readonly baseUrl: string,
    private readonly apiKey: string,
    private readonly timeoutMs = 60_000,
  ) {}

  get<T = any>(path: string, query?: Record<string, QueryValue>, accept?: string): Promise<T> {
    return this.request<T>('GET', path, { query, accept });
  }

  post<T = any>(path: string, body?: unknown): Promise<T> {
    return this.request<T>('POST', path, { body });
  }

  async request<T>(method: string, path: string, options: RequestOptions = {}): Promise<T> {
    const url = `${this.baseUrl}${path.startsWith('/') ? path : `/${path}`}${encodeQuery(options.query)}`;
    const headers: Record<string, string> = {
      Authorization: `Bearer ${this.apiKey}`,
      Accept: options.accept ?? 'application/json',
    };
    if (options.body !== undefined) headers['Content-Type'] = 'application/json';

    let response: Response;
    try {
      response = await fetch(url, {
        method,
        headers,
        body: options.body === undefined ? undefined : JSON.stringify(options.body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new BigcapitalApiError(`Could not reach Bigcapital (${method} ${path}): ${reason}`, 0);
    }

    const text = await response.text();
    let data: any = undefined;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }
    if (!response.ok) {
      throw new BigcapitalApiError(describeError(response.status, data), response.status, data);
    }
    return data as T;
  }
}

function describeError(status: number, data: any): string {
  if (status === 401) return 'Bigcapital rejected the API key (401). Check that it is valid and not revoked.';
  if (status === 403) {
    return `Not allowed (403): the API key's user lacks the permission for this action.${messageOf(data)}`;
  }
  if (status === 429) return 'Bigcapital rate limit reached (429). Wait a minute and retry with fewer calls.';
  return `Bigcapital API error ${status}.${messageOf(data)}`;
}

function messageOf(data: any): string {
  if (!data || typeof data !== 'object') return typeof data === 'string' ? ` ${data.slice(0, 500)}` : '';
  const errors = Array.isArray(data.errors)
    ? data.errors.map((e: any) => [e.type, e.message].filter(Boolean).join(': ')).filter(Boolean)
    : [];
  const message = Array.isArray(data.message) ? data.message.join('; ') : data.message;
  return ' ' + [message, ...errors].filter(Boolean).join(' | ');
}
