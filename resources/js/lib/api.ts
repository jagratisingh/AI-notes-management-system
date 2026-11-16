/**
 * Typed client for the Notes REST API.
 *
 * Every response from the backend follows the same envelope, so the shapes
 * here mirror `App\Http\Controllers\Api\NoteController` exactly.
 */

export interface Note {
    id: number;
    title: string;
    content: string;
    created_at: string;
    updated_at: string;
}

export interface Pagination {
    current_page: number;
    last_page: number;
    per_page: number;
    total: number;
}

export interface NoteList {
    notes: Note[];
    pagination: Pagination;
}

export interface NoteSummary {
    note_id: number;
    title: string;
    summary: string;
}

/** A note returned by search, with its similarity to the query. */
export interface SearchHit extends Note {
    /** Cosine similarity in 0..1, or null when matched by keyword. */
    score: number | null;
}

export interface SearchResults {
    hits: SearchHit[];
    pagination: Pagination;
    /** 'keyword' means embeddings were unavailable, not merely unmatched. */
    strategy: 'semantic' | 'keyword';
}

export interface NoteInput {
    title: string;
    content: string;
}

/** A 422 from Laravel, carrying per-field messages. */
export class ValidationError extends Error {
    constructor(
        message: string,
        public readonly errors: Record<string, string[]>,
    ) {
        super(message);
        this.name = 'ValidationError';
    }

    /** First message for a field, if the backend rejected it. */
    public for(field: string): string | undefined {
        return this.errors[field]?.[0];
    }
}

/** Any other non-2xx response, with the status kept for the caller. */
export class ApiError extends Error {
    constructor(
        message: string,
        public readonly status: number,
    ) {
        super(message);
        this.name = 'ApiError';
    }
}

interface Envelope<T> {
    success: boolean;
    message: string;
    data: T;
    pagination?: Pagination;
    /** Present on search responses. */
    strategy?: 'semantic' | 'keyword';
}

async function request<T>(
    path: string,
    init: RequestInit = {},
): Promise<Envelope<T>> {
    let response: Response;

    // `HeadersInit` may be a record, an array of pairs or a Headers instance,
    // so normalise through Headers rather than spreading it.
    const headers = new Headers(init.headers);
    headers.set('Accept', 'application/json');

    if (init.body !== undefined) {
        headers.set('Content-Type', 'application/json');
    }

    try {
        response = await fetch(`/api${path}`, { ...init, headers });
    } catch (error) {
        // A superseded request was aborted on purpose; let callers ignore it
        // rather than reporting it as a connection failure.
        if (error instanceof DOMException && error.name === 'AbortError') {
            throw error;
        }

        // Network-level failure: the server is down or unreachable.
        throw new ApiError('Could not reach the server.', 0);
    }

    // A 204 or an error page may carry no JSON body at all.
    const body = (await response.json().catch(() => null)) as
        | (Envelope<T> & { errors?: Record<string, string[]> })
        | null;

    if (response.ok) {
        if (!body) {
            throw new ApiError(
                'The server returned an unreadable response.',
                response.status,
            );
        }

        return body;
    }

    if (response.status === 422 && body?.errors) {
        throw new ValidationError(
            body.message ?? 'The given data was invalid.',
            body.errors,
        );
    }

    throw new ApiError(
        body?.message ?? `Request failed with status ${response.status}.`,
        response.status,
    );
}

export const api = {
    async list(page: number, limit: number): Promise<NoteList> {
        const body = await request<Note[]>(
            `/notes?page=${page}&limit=${limit}`,
        );

        return {
            notes: body.data,
            pagination: body.pagination ?? {
                current_page: 1,
                last_page: 1,
                per_page: limit,
                total: body.data.length,
            },
        };
    },

    async search(
        query: string,
        page: number,
        limit: number,
        signal?: AbortSignal,
    ): Promise<SearchResults> {
        const body = await request<SearchHit[]>(
            `/notes/search?q=${encodeURIComponent(query)}&page=${page}&limit=${limit}`,
            { signal },
        );

        return {
            hits: body.data,
            pagination: body.pagination ?? {
                current_page: 1,
                last_page: 1,
                per_page: limit,
                total: body.data.length,
            },
            strategy: body.strategy ?? 'semantic',
        };
    },

    async get(id: number): Promise<Note> {
        return (await request<Note>(`/notes/${id}`)).data;
    },

    async create(input: NoteInput): Promise<Note> {
        return (
            await request<Note>('/notes', {
                method: 'POST',
                body: JSON.stringify(input),
            })
        ).data;
    },

    async update(id: number, input: NoteInput): Promise<Note> {
        return (
            await request<Note>(`/notes/${id}`, {
                method: 'PUT',
                body: JSON.stringify(input),
            })
        ).data;
    },

    async remove(id: number): Promise<void> {
        await request<unknown>(`/notes/${id}`, { method: 'DELETE' });
    },

    async summarize(id: number): Promise<NoteSummary> {
        return (
            await request<NoteSummary>(`/notes/${id}/summary`, {
                method: 'POST',
            })
        ).data;
    },
};
