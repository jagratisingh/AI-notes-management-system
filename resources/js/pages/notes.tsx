import { Head } from '@inertiajs/react';
import { useCallback, useEffect, useState } from 'react';
import {
    ApiError,
    ValidationError,
    api,
    type Note,
    type Pagination,
    type SearchHit,
} from '@/lib/api';
import { cn } from '@/lib/utils';

const PER_PAGE = 10;

/** Wait for typing to settle before spending an embedding call. */
const SEARCH_DEBOUNCE_MS = 350;

/** The backend rejects anything shorter. */
const MIN_QUERY_LENGTH = 2;

type Mode =
    | { kind: 'empty' }
    | { kind: 'view' }
    | { kind: 'edit' }
    | { kind: 'create' };

export default function Notes() {
    const [notes, setNotes] = useState<Note[]>([]);
    const [pagination, setPagination] = useState<Pagination>({
        current_page: 1,
        last_page: 1,
        per_page: PER_PAGE,
        total: 0,
    });
    const [page, setPage] = useState(1);
    const [selected, setSelected] = useState<Note | null>(null);
    const [mode, setMode] = useState<Mode>({ kind: 'empty' });

    const [loadingList, setLoadingList] = useState(true);
    const [listError, setListError] = useState<string | null>(null);

    const [query, setQuery] = useState('');
    const [hits, setHits] = useState<SearchHit[] | null>(null);
    const [strategy, setStrategy] = useState<'semantic' | 'keyword'>(
        'semantic',
    );
    const [searching, setSearching] = useState(false);
    const [searchError, setSearchError] = useState<string | null>(null);

    const trimmedQuery = query.trim();
    const isSearching = trimmedQuery.length >= MIN_QUERY_LENGTH;

    // Debounce typing, and abort a superseded request so that results can
    // never arrive out of order.
    useEffect(() => {
        if (!isSearching) {
            setHits(null);
            setSearchError(null);
            setSearching(false);

            return;
        }

        const controller = new AbortController();
        setSearching(true);

        const timer = setTimeout(() => {
            api.search(trimmedQuery, 1, 20, controller.signal)
                .then((results) => {
                    setHits(results.hits);
                    setStrategy(results.strategy);
                    setSearchError(null);
                })
                .catch((error: unknown) => {
                    if (
                        error instanceof DOMException &&
                        error.name === 'AbortError'
                    ) {
                        return;
                    }

                    setSearchError(describeError(error, 'Search failed.'));
                    setHits([]);
                })
                .finally(() => {
                    if (!controller.signal.aborted) {
                        setSearching(false);
                    }
                });
        }, SEARCH_DEBOUNCE_MS);

        return () => {
            clearTimeout(timer);
            controller.abort();
        };
    }, [trimmedQuery, isSearching]);

    const loadNotes = useCallback(
        async (targetPage: number, keepSelection = true) => {
            setLoadingList(true);
            setListError(null);

            try {
                const { notes: rows, pagination: meta } = await api.list(
                    targetPage,
                    PER_PAGE,
                );

                // Deleting the last note on a page leaves it empty; step back.
                if (rows.length === 0 && meta.current_page > 1) {
                    setPage(meta.current_page - 1);

                    return;
                }

                setNotes(rows);
                setPagination(meta);

                if (!keepSelection) {
                    return;
                }

                // Keep the open note in sync, or close it if it is gone.
                setSelected((current) => {
                    if (!current) {
                        return null;
                    }

                    const fresh = rows.find((note) => note.id === current.id);

                    return fresh ?? current;
                });
            } catch (error) {
                setListError(
                    error instanceof Error
                        ? error.message
                        : 'Could not load notes.',
                );
            } finally {
                setLoadingList(false);
            }
        },
        [],
    );

    useEffect(() => {
        void loadNotes(page);
    }, [page, loadNotes]);

    const openNote = (note: Note) => {
        setSelected(note);
        setMode({ kind: 'view' });
    };

    const startCreate = () => {
        setSelected(null);
        setMode({ kind: 'create' });
    };

    const handleSaved = async (note: Note) => {
        setSelected(note);
        setMode({ kind: 'view' });
        // A new note lands on page 1, so go there to reveal it.
        if (page !== 1) {
            setPage(1);
        } else {
            await loadNotes(1);
        }
    };

    const handleDeleted = async () => {
        setSelected(null);
        setMode({ kind: 'empty' });
        await loadNotes(page, false);
    };

    return (
        <>
            <Head title="Notes" />

            <div className="min-h-screen bg-[#FDFDFC] text-[#1b1b18] dark:bg-[#0a0a0a] dark:text-[#EDEDEC]">
                <header className="border-b border-[#e3e3e0] dark:border-[#2a2a28]">
                    <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-5 py-4">
                        <div>
                            <h1 className="text-sm font-medium tracking-tight">
                                Notes
                            </h1>
                            <p className="text-xs text-[#706f6c] dark:text-[#A1A09A]">
                                AI-powered notes management
                            </p>
                        </div>

                        <button
                            type="button"
                            onClick={startCreate}
                            className="rounded-md bg-[#1b1b18] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#333330] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1b1b18] dark:bg-[#EDEDEC] dark:text-[#1b1b18] dark:hover:bg-[#c9c9c6] dark:focus-visible:outline-[#EDEDEC]"
                        >
                            New note
                        </button>
                    </div>
                </header>

                <main className="mx-auto grid max-w-6xl gap-6 px-5 py-6 lg:grid-cols-[20rem_1fr] lg:items-start">
                    <section
                        aria-label="All notes"
                        className="flex flex-col gap-3"
                    >
                        <SearchBox
                            value={query}
                            onChange={setQuery}
                            searching={searching}
                        />

                        {isSearching ? (
                            <SearchResultList
                                hits={hits}
                                strategy={strategy}
                                query={trimmedQuery}
                                searching={searching}
                                error={searchError}
                                selectedId={selected?.id ?? null}
                                onSelect={openNote}
                            />
                        ) : (
                            <>
                                <NoteList
                                    notes={notes}
                                    selectedId={selected?.id ?? null}
                                    loading={loadingList}
                                    error={listError}
                                    onSelect={openNote}
                                    onRetry={() => void loadNotes(page)}
                                />

                                <Paginator
                                    pagination={pagination}
                                    disabled={loadingList}
                                    onChange={setPage}
                                />
                            </>
                        )}
                    </section>

                    <section aria-label="Note detail">
                        {mode.kind === 'create' && (
                            <NoteEditor
                                key="create"
                                note={null}
                                onSaved={handleSaved}
                                onCancel={() =>
                                    setMode(
                                        selected
                                            ? { kind: 'view' }
                                            : { kind: 'empty' },
                                    )
                                }
                            />
                        )}

                        {mode.kind === 'edit' && selected && (
                            <NoteEditor
                                key={`edit-${selected.id}`}
                                note={selected}
                                onSaved={handleSaved}
                                onCancel={() => setMode({ kind: 'view' })}
                            />
                        )}

                        {mode.kind === 'view' && selected && (
                            <NoteDetail
                                key={selected.id}
                                note={selected}
                                onEdit={() => setMode({ kind: 'edit' })}
                                onDeleted={handleDeleted}
                            />
                        )}

                        {(mode.kind === 'empty' ||
                            (mode.kind === 'view' && !selected)) && (
                            <EmptyState onCreate={startCreate} />
                        )}
                    </section>
                </main>
            </div>
        </>
    );
}

function SearchBox({
    value,
    onChange,
    searching,
}: {
    value: string;
    onChange: (value: string) => void;
    searching: boolean;
}) {
    return (
        <div className="relative">
            <label htmlFor="search" className="sr-only">
                Search notes
            </label>
            <input
                id="search"
                type="search"
                value={value}
                onChange={(event) => onChange(event.target.value)}
                placeholder="Search by meaning…"
                autoComplete="off"
                className="w-full rounded-md border border-[#e3e3e0] bg-white py-2 pr-16 pl-3 text-[13px] transition-colors placeholder:text-[#9a9994] focus:outline-2 focus:-outline-offset-1 focus:outline-[#1b1b18] dark:border-[#2a2a28] dark:bg-[#161615] dark:focus:outline-[#EDEDEC]"
            />

            {searching && (
                <span className="absolute top-1/2 right-3 -translate-y-1/2 text-[11px] text-[#9a9994]">
                    searching…
                </span>
            )}
        </div>
    );
}

function SearchResultList({
    hits,
    strategy,
    query,
    searching,
    error,
    selectedId,
    onSelect,
}: {
    hits: SearchHit[] | null;
    strategy: 'semantic' | 'keyword';
    query: string;
    searching: boolean;
    error: string | null;
    selectedId: number | null;
    onSelect: (note: Note) => void;
}) {
    if (error) {
        return (
            <Panel className="p-4">
                <p className="text-xs text-[#8b1a10] dark:text-[#e09b92]">
                    {error}
                </p>
            </Panel>
        );
    }

    if (hits === null && searching) {
        return (
            <Panel className="divide-y divide-[#e3e3e0] dark:divide-[#2a2a28]">
                {[0, 1, 2].map((row) => (
                    <div key={row} className="space-y-2 p-4">
                        <div className="h-3 w-2/3 animate-pulse rounded bg-[#eeeeec] dark:bg-[#242422]" />
                        <div className="h-2.5 w-full animate-pulse rounded bg-[#f4f4f2] dark:bg-[#1e1e1c]" />
                    </div>
                ))}
            </Panel>
        );
    }

    if (hits === null) {
        return null;
    }

    if (hits.length === 0) {
        return (
            <Panel className="p-4">
                <p className="text-xs text-[#706f6c] dark:text-[#A1A09A]">
                    Nothing matched “{query}”.
                </p>
            </Panel>
        );
    }

    return (
        <>
            <Panel
                className={cn(
                    'divide-y divide-[#e3e3e0] dark:divide-[#2a2a28]',
                    searching && 'opacity-60',
                )}
            >
                {hits.map((hit) => {
                    const active = hit.id === selectedId;

                    return (
                        <button
                            key={hit.id}
                            type="button"
                            onClick={() => onSelect(hit)}
                            aria-current={active ? 'true' : undefined}
                            className={cn(
                                'block w-full px-4 py-3 text-left transition-colors',
                                'hover:bg-[#f7f7f5] dark:hover:bg-[#1c1c1a]',
                                'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1b1b18] dark:focus-visible:outline-[#EDEDEC]',
                                active && 'bg-[#f2f2f0] dark:bg-[#1f1f1d]',
                            )}
                        >
                            <span className="flex items-baseline justify-between gap-2">
                                <span className="truncate text-[13px] font-medium">
                                    {hit.title}
                                </span>
                                {hit.score !== null && (
                                    <span className="shrink-0 text-[11px] text-[#9a9994] tabular-nums dark:text-[#6f6e6a]">
                                        {hit.score.toFixed(2)}
                                    </span>
                                )}
                            </span>
                            <span className="mt-0.5 block truncate text-xs text-[#706f6c] dark:text-[#A1A09A]">
                                {hit.content}
                            </span>
                        </button>
                    );
                })}
            </Panel>

            <p className="px-1 text-[11px] text-[#706f6c] dark:text-[#A1A09A]">
                {hits.length} {hits.length === 1 ? 'result' : 'results'} ·{' '}
                {strategy === 'semantic'
                    ? 'ranked by meaning'
                    : 'keyword match (embeddings unavailable)'}
            </p>
        </>
    );
}

function NoteList({
    notes,
    selectedId,
    loading,
    error,
    onSelect,
    onRetry,
}: {
    notes: Note[];
    selectedId: number | null;
    loading: boolean;
    error: string | null;
    onSelect: (note: Note) => void;
    onRetry: () => void;
}) {
    if (error) {
        return (
            <Panel className="p-4">
                <p className="text-xs text-[#706f6c] dark:text-[#A1A09A]">
                    {error}
                </p>
                <button
                    type="button"
                    onClick={onRetry}
                    className="mt-3 text-xs font-medium underline underline-offset-4"
                >
                    Try again
                </button>
            </Panel>
        );
    }

    if (loading && notes.length === 0) {
        return (
            <Panel className="divide-y divide-[#e3e3e0] dark:divide-[#2a2a28]">
                {[0, 1, 2, 3].map((row) => (
                    <div key={row} className="space-y-2 p-4">
                        <div className="h-3 w-2/3 rounded bg-[#eeeeec] dark:bg-[#242422]" />
                        <div className="h-2.5 w-full rounded bg-[#f4f4f2] dark:bg-[#1e1e1c]" />
                    </div>
                ))}
            </Panel>
        );
    }

    if (notes.length === 0) {
        return (
            <Panel className="p-4">
                <p className="text-xs text-[#706f6c] dark:text-[#A1A09A]">
                    No notes yet.
                </p>
            </Panel>
        );
    }

    return (
        <Panel
            className={cn(
                'divide-y divide-[#e3e3e0] dark:divide-[#2a2a28]',
                loading && 'opacity-60',
            )}
        >
            {notes.map((note) => {
                const active = note.id === selectedId;

                return (
                    <button
                        key={note.id}
                        type="button"
                        onClick={() => onSelect(note)}
                        aria-current={active ? 'true' : undefined}
                        className={cn(
                            'block w-full px-4 py-3 text-left transition-colors',
                            'hover:bg-[#f7f7f5] dark:hover:bg-[#1c1c1a]',
                            'focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[#1b1b18] dark:focus-visible:outline-[#EDEDEC]',
                            active && 'bg-[#f2f2f0] dark:bg-[#1f1f1d]',
                        )}
                    >
                        <span className="block truncate text-[13px] font-medium">
                            {note.title}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-[#706f6c] dark:text-[#A1A09A]">
                            {note.content}
                        </span>
                        <span className="mt-1 block text-[11px] text-[#9a9994] dark:text-[#6f6e6a]">
                            {formatDate(note.updated_at)}
                        </span>
                    </button>
                );
            })}
        </Panel>
    );
}

function Paginator({
    pagination,
    disabled,
    onChange,
}: {
    pagination: Pagination;
    disabled: boolean;
    onChange: (page: number) => void;
}) {
    const { current_page: current, last_page: last, total } = pagination;

    if (total === 0) {
        return null;
    }

    return (
        <div className="flex items-center justify-between gap-3 px-1">
            <p className="text-[11px] text-[#706f6c] dark:text-[#A1A09A]">
                Page {current} of {last} · {total}{' '}
                {total === 1 ? 'note' : 'notes'}
            </p>

            <div className="flex gap-1.5">
                <PagerButton
                    disabled={disabled || current <= 1}
                    onClick={() => onChange(current - 1)}
                >
                    Previous
                </PagerButton>
                <PagerButton
                    disabled={disabled || current >= last}
                    onClick={() => onChange(current + 1)}
                >
                    Next
                </PagerButton>
            </div>
        </div>
    );
}

function PagerButton({
    disabled,
    onClick,
    children,
}: {
    disabled: boolean;
    onClick: () => void;
    children: React.ReactNode;
}) {
    return (
        <button
            type="button"
            disabled={disabled}
            onClick={onClick}
            className="rounded-md border border-[#e3e3e0] px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[#f7f7f5] disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent dark:border-[#2a2a28] dark:hover:bg-[#1c1c1a]"
        >
            {children}
        </button>
    );
}

function NoteDetail({
    note,
    onEdit,
    onDeleted,
}: {
    note: Note;
    onEdit: () => void;
    onDeleted: () => void;
}) {
    const [summary, setSummary] = useState<string | null>(null);
    const [summarizing, setSummarizing] = useState(false);
    const [summaryError, setSummaryError] = useState<string | null>(null);
    const [confirmingDelete, setConfirmingDelete] = useState(false);
    const [deleting, setDeleting] = useState(false);

    const summarize = async () => {
        setSummarizing(true);
        setSummaryError(null);

        try {
            const result = await api.summarize(note.id);
            setSummary(result.summary);
        } catch (error) {
            setSummaryError(
                describeError(error, 'Could not generate a summary.'),
            );
        } finally {
            setSummarizing(false);
        }
    };

    const remove = async () => {
        setDeleting(true);

        try {
            await api.remove(note.id);
            onDeleted();
        } catch (error) {
            setSummaryError(
                error instanceof Error
                    ? error.message
                    : 'Could not delete the note.',
            );
            setDeleting(false);
            setConfirmingDelete(false);
        }
    };

    return (
        <Panel className="p-5 sm:p-6">
            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <h2 className="text-base font-medium tracking-tight break-words">
                        {note.title}
                    </h2>
                    <p className="mt-1 text-[11px] text-[#9a9994] dark:text-[#6f6e6a]">
                        Updated {formatDate(note.updated_at)}
                    </p>
                </div>

                <div className="flex shrink-0 gap-1.5">
                    <SecondaryButton onClick={onEdit}>Edit</SecondaryButton>
                    <SecondaryButton
                        onClick={() => setConfirmingDelete(true)}
                        disabled={deleting}
                    >
                        Delete
                    </SecondaryButton>
                </div>
            </div>

            {confirmingDelete && (
                <div className="mt-4 rounded-md border border-[#e3e3e0] bg-[#faf9f7] p-3 dark:border-[#2a2a28] dark:bg-[#161615]">
                    <p className="text-xs">Delete this note permanently?</p>
                    <div className="mt-2.5 flex gap-1.5">
                        <button
                            type="button"
                            onClick={() => void remove()}
                            disabled={deleting}
                            className="rounded-md bg-[#8b1a10] px-2.5 py-1 text-[11px] font-medium text-white transition-colors hover:bg-[#6f140c] disabled:opacity-50"
                        >
                            {deleting ? 'Deleting…' : 'Delete'}
                        </button>
                        <SecondaryButton
                            onClick={() => setConfirmingDelete(false)}
                            disabled={deleting}
                        >
                            Cancel
                        </SecondaryButton>
                    </div>
                </div>
            )}

            <p className="mt-5 text-[13px] leading-relaxed whitespace-pre-wrap text-[#3b3b37] dark:text-[#c9c9c6]">
                {note.content}
            </p>

            <div className="mt-6 border-t border-[#e3e3e0] pt-5 dark:border-[#2a2a28]">
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <h3 className="text-xs font-medium">AI summary</h3>
                        <p className="mt-0.5 text-[11px] text-[#706f6c] dark:text-[#A1A09A]">
                            Generated by Gemini from the note content.
                        </p>
                    </div>

                    <SecondaryButton
                        onClick={() => void summarize()}
                        disabled={summarizing}
                    >
                        {summarizing
                            ? 'Generating…'
                            : summary
                              ? 'Regenerate'
                              : 'Generate'}
                    </SecondaryButton>
                </div>

                {summarizing && (
                    <div className="mt-4 space-y-2" aria-live="polite">
                        <div className="h-2.5 w-full animate-pulse rounded bg-[#eeeeec] dark:bg-[#242422]" />
                        <div className="h-2.5 w-5/6 animate-pulse rounded bg-[#eeeeec] dark:bg-[#242422]" />
                        <div className="h-2.5 w-2/3 animate-pulse rounded bg-[#eeeeec] dark:bg-[#242422]" />
                    </div>
                )}

                {summaryError && !summarizing && (
                    <p className="mt-4 rounded-md border border-[#e8d6d3] bg-[#fdf7f6] p-3 text-xs text-[#8b1a10] dark:border-[#3a2320] dark:bg-[#1c1513] dark:text-[#e09b92]">
                        {summaryError}
                    </p>
                )}

                {summary && !summarizing && (
                    <div className="mt-4 rounded-md border border-[#e3e3e0] bg-[#faf9f7] p-4 dark:border-[#2a2a28] dark:bg-[#161615]">
                        <FormattedSummary text={summary} />
                    </div>
                )}
            </div>
        </Panel>
    );
}

function NoteEditor({
    note,
    onSaved,
    onCancel,
}: {
    note: Note | null;
    onSaved: (note: Note) => void;
    onCancel: () => void;
}) {
    const [title, setTitle] = useState(note?.title ?? '');
    const [content, setContent] = useState(note?.content ?? '');
    const [saving, setSaving] = useState(false);
    const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
    const [formError, setFormError] = useState<string | null>(null);

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        setSaving(true);
        setFieldErrors({});
        setFormError(null);

        try {
            const payload = { title, content };
            const saved = note
                ? await api.update(note.id, payload)
                : await api.create(payload);

            onSaved(saved);
        } catch (error) {
            if (error instanceof ValidationError) {
                // Surface the backend's own validation messages per field.
                setFieldErrors({
                    title: error.for('title') ?? '',
                    content: error.for('content') ?? '',
                });
            } else {
                setFormError(
                    error instanceof Error
                        ? error.message
                        : 'Could not save the note.',
                );
            }
        } finally {
            setSaving(false);
        }
    };

    return (
        <Panel className="p-5 sm:p-6">
            <h2 className="text-base font-medium tracking-tight">
                {note ? 'Edit note' : 'New note'}
            </h2>

            <form
                onSubmit={(event) => void submit(event)}
                className="mt-5 space-y-4"
            >
                <Field label="Title" htmlFor="title" error={fieldErrors.title}>
                    <input
                        id="title"
                        value={title}
                        onChange={(event) => setTitle(event.target.value)}
                        maxLength={255}
                        autoComplete="off"
                        className={inputClasses(Boolean(fieldErrors.title))}
                    />
                </Field>

                <Field
                    label="Content"
                    htmlFor="content"
                    error={fieldErrors.content}
                >
                    <textarea
                        id="content"
                        value={content}
                        onChange={(event) => setContent(event.target.value)}
                        rows={12}
                        className={cn(
                            inputClasses(Boolean(fieldErrors.content)),
                            'resize-y',
                        )}
                    />
                </Field>

                {formError && (
                    <p className="rounded-md border border-[#e8d6d3] bg-[#fdf7f6] p-3 text-xs text-[#8b1a10] dark:border-[#3a2320] dark:bg-[#1c1513] dark:text-[#e09b92]">
                        {formError}
                    </p>
                )}

                <div className="flex gap-1.5 pt-1">
                    <button
                        type="submit"
                        disabled={saving}
                        className="rounded-md bg-[#1b1b18] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-[#333330] disabled:opacity-50 dark:bg-[#EDEDEC] dark:text-[#1b1b18] dark:hover:bg-[#c9c9c6]"
                    >
                        {saving
                            ? 'Saving…'
                            : note
                              ? 'Save changes'
                              : 'Create note'}
                    </button>
                    <SecondaryButton onClick={onCancel} disabled={saving}>
                        Cancel
                    </SecondaryButton>
                </div>
            </form>
        </Panel>
    );
}

function EmptyState({ onCreate }: { onCreate: () => void }) {
    return (
        <Panel className="flex min-h-64 flex-col items-center justify-center p-10 text-center">
            <p className="text-[13px] font-medium">No note selected</p>
            <p className="mt-1 max-w-xs text-xs text-[#706f6c] dark:text-[#A1A09A]">
                Choose a note from the list to read it, or create a new one.
            </p>
            <button
                type="button"
                onClick={onCreate}
                className="mt-4 text-xs font-medium underline underline-offset-4"
            >
                New note
            </button>
        </Panel>
    );
}

/**
 * Gemini returns lightly marked-up text (** for bold, * for bullets). Rather
 * than pull in a Markdown dependency for two constructs, render them directly.
 */
function FormattedSummary({ text }: { text: string }) {
    const blocks: React.ReactNode[] = [];
    let bullets: string[] = [];

    const flushBullets = () => {
        if (bullets.length === 0) {
            return;
        }

        blocks.push(
            <ul
                key={`list-${blocks.length}`}
                className="list-disc space-y-1 pl-4 text-[13px] leading-relaxed"
            >
                {bullets.map((item, index) => (
                    <li key={index}>{renderInline(item)}</li>
                ))}
            </ul>,
        );

        bullets = [];
    };

    for (const rawLine of text.split('\n')) {
        const line = rawLine.trim();

        if (line === '') {
            flushBullets();

            continue;
        }

        const bullet = line.match(/^[*-]\s+(.*)$/);

        if (bullet) {
            bullets.push(bullet[1]);

            continue;
        }

        flushBullets();

        blocks.push(
            <p
                key={`p-${blocks.length}`}
                className="text-[13px] leading-relaxed"
            >
                {renderInline(line)}
            </p>,
        );
    }

    flushBullets();

    return (
        <div className="space-y-2 text-[#3b3b37] dark:text-[#c9c9c6]">
            {blocks}
        </div>
    );
}

function renderInline(text: string): React.ReactNode[] {
    return text.split(/\*\*(.+?)\*\*/g).map((part, index) =>
        // Odd indices are the captured groups, i.e. the bold runs.
        index % 2 === 1 ? (
            <strong
                key={index}
                className="font-medium text-[#1b1b18] dark:text-[#EDEDEC]"
            >
                {part}
            </strong>
        ) : (
            <span key={index}>{part}</span>
        ),
    );
}

function Field({
    label,
    htmlFor,
    error,
    children,
}: {
    label: string;
    htmlFor: string;
    error?: string;
    children: React.ReactNode;
}) {
    return (
        <div>
            <label
                htmlFor={htmlFor}
                className="block text-xs font-medium text-[#3b3b37] dark:text-[#c9c9c6]"
            >
                {label}
            </label>
            <div className="mt-1.5">{children}</div>
            {error && (
                <p className="mt-1.5 text-[11px] text-[#8b1a10] dark:text-[#e09b92]">
                    {error}
                </p>
            )}
        </div>
    );
}

function SecondaryButton({
    onClick,
    disabled,
    children,
}: {
    onClick: () => void;
    disabled?: boolean;
    children: React.ReactNode;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            disabled={disabled}
            className="rounded-md border border-[#e3e3e0] px-2.5 py-1 text-[11px] font-medium transition-colors hover:bg-[#f7f7f5] disabled:cursor-not-allowed disabled:opacity-50 disabled:hover:bg-transparent dark:border-[#2a2a28] dark:hover:bg-[#1c1c1a]"
        >
            {children}
        </button>
    );
}

function Panel({
    className,
    children,
}: {
    className?: string;
    children: React.ReactNode;
}) {
    return (
        <div
            className={cn(
                'overflow-hidden rounded-lg border border-[#e3e3e0] bg-white dark:border-[#2a2a28] dark:bg-[#121211]',
                className,
            )}
        >
            {children}
        </div>
    );
}

function inputClasses(hasError: boolean): string {
    return cn(
        'w-full rounded-md border bg-white px-3 py-2 text-[13px] transition-colors',
        'placeholder:text-[#9a9994] focus:outline-2 focus:-outline-offset-1',
        'dark:bg-[#161615]',
        hasError
            ? 'border-[#d9b8b3] focus:outline-[#8b1a10] dark:border-[#5a322d]'
            : 'border-[#e3e3e0] focus:outline-[#1b1b18] dark:border-[#2a2a28] dark:focus:outline-[#EDEDEC]',
    );
}

/**
 * Turn an API failure into something worth showing a person. Status codes the
 * backend uses deliberately get their own wording; anything else falls back to
 * the server's message.
 */
function describeError(error: unknown, fallback: string): string {
    if (error instanceof ApiError) {
        if (error.status === 429) {
            return 'Too many requests. Please wait a moment and try again.';
        }

        if (error.status === 502) {
            return 'The AI service is busy right now. Please try again in a moment.';
        }
    }

    return error instanceof Error ? error.message : fallback;
}

function formatDate(value: string): string {
    const date = new Date(value);

    if (Number.isNaN(date.getTime())) {
        return '';
    }

    return new Intl.DateTimeFormat(undefined, {
        dateStyle: 'medium',
        timeStyle: 'short',
    }).format(date);
}
