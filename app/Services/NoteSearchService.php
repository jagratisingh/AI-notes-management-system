<?php

namespace App\Services;

use App\Models\Note;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/**
 * Semantic search over notes.
 *
 * pgvector is unavailable on this database, so ranking happens in PHP: every
 * stored vector is unit length, which makes cosine similarity a dot product.
 * Only id and embedding are loaded for scoring, so the full note bodies are
 * fetched for one page of results rather than the whole table.
 */
class NoteSearchService
{
    public function __construct(private readonly EmbeddingService $embeddings) {}

    /**
     * @return array{
     *     notes: list<array<string, mixed>>,
     *     total: int,
     *     strategy: 'semantic'|'keyword'
     * }
     */
    public function search(string $query, int $page, int $perPage): array
    {
        $query = trim($query);

        // Keyword matching is the fallback for when semantic search *cannot*
        // run: the service is unreachable, or nothing has been embedded yet. A
        // semantic search that simply finds nothing relevant is a valid empty
        // result, not a reason to fall back.
        if (Note::query()->whereNotNull('embedding')->doesntExist()) {
            Log::info('No notes are embedded; using keyword search');

            return $this->keywordSearch($query, $page, $perPage);
        }

        try {
            $queryVector = $this->embeddings->embedQuery($query);
        } catch (RuntimeException $exception) {
            Log::warning('Falling back to keyword search', [
                'error' => $exception->getMessage(),
            ]);

            return $this->keywordSearch($query, $page, $perPage);
        }

        $scored = $this->scoreAgainst($queryVector);

        $total = count($scored);
        $window = array_slice($scored, ($page - 1) * $perPage, $perPage, true);

        return [
            'notes' => $this->hydrate($window),
            'total' => $total,
            'strategy' => 'semantic',
        ];
    }

    /**
     * Score every embedded note against the query vector, best first.
     *
     * @param  list<float>  $queryVector
     * @return array<int, float> note id => similarity, highest first
     */
    private function scoreAgainst(array $queryVector): array
    {
        $threshold = (float) config('services.gemini.search_threshold', 0.6);

        $scores = [];

        // Only the vectors are needed to rank, so leave the bodies in the table.
        Note::query()
            ->whereNotNull('embedding')
            ->select(['id', 'embedding'])
            ->chunk(500, function ($chunk) use ($queryVector, $threshold, &$scores): void {
                foreach ($chunk as $note) {
                    $vector = $note->embedding;

                    if (! is_array($vector) || count($vector) !== count($queryVector)) {
                        // A vector from a different model or dimension cannot
                        // be compared; it needs re-embedding.
                        continue;
                    }

                    $similarity = $this->dot($queryVector, $vector);

                    if ($similarity >= $threshold) {
                        $scores[$note->id] = $similarity;
                    }
                }
            });

        arsort($scores);

        return $scores;
    }

    /**
     * Both vectors are unit length, so the dot product is the cosine.
     *
     * @param  list<float>  $a
     * @param  list<float>  $b
     */
    private function dot(array $a, array $b): float
    {
        $sum = 0.0;

        foreach ($a as $index => $value) {
            $sum += $value * (float) $b[$index];
        }

        return $sum;
    }

    /**
     * Load the notes for one page of scores, preserving the ranked order.
     *
     * @param  array<int, float>  $scores
     * @return list<array<string, mixed>>
     */
    private function hydrate(array $scores): array
    {
        if ($scores === []) {
            return [];
        }

        $notes = Note::query()
            ->whereIn('id', array_keys($scores))
            ->get()
            ->keyBy('id');

        $results = [];

        foreach ($scores as $id => $score) {
            $note = $notes->get($id);

            if (! $note) {
                continue;
            }

            $results[] = [
                ...$note->toArray(),
                'score' => round($score, 4),
            ];
        }

        return $results;
    }

    /**
     * Plain substring matching, used when embeddings are unavailable.
     *
     * @return array{notes: list<array<string, mixed>>, total: int, strategy: 'keyword'}
     */
    private function keywordSearch(string $query, int $page, int $perPage): array
    {
        $builder = Note::query()
            // Bound parameters, so the term is never interpolated into SQL.
            ->where('title', 'ilike', '%'.$query.'%')
            ->orWhere('content', 'ilike', '%'.$query.'%')
            ->latest();

        $total = (clone $builder)->count();

        $notes = [];

        foreach ($builder->forPage($page, $perPage)->get() as $note) {
            // No similarity score exists for a keyword match.
            $notes[] = [...$note->toArray(), 'score' => null];
        }

        return [
            'notes' => $notes,
            'total' => $total,
            'strategy' => 'keyword',
        ];
    }
}
