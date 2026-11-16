<?php

namespace App\Observers;

use App\Models\Note;
use App\Services\EmbeddingService;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/**
 * Keeps each note's embedding in step with its text.
 *
 * Embedding happens inline because the project has no queue worker running;
 * moving this to a queued job is the natural next step if note creation
 * latency ever matters. A failure here is logged and swallowed so that the AI
 * service being down can never block writing a note -- `notes:embed` then
 * backfills whatever was missed.
 */
class NoteObserver
{
    public function __construct(private readonly EmbeddingService $embeddings) {}

    public function created(Note $note): void
    {
        $this->embed($note);
    }

    public function updated(Note $note): void
    {
        // Only the text drives the vector, so skip unrelated updates.
        if ($note->wasChanged(['title', 'content'])) {
            $this->embed($note);
        }
    }

    private function embed(Note $note): void
    {
        try {
            $vector = $this->embeddings->embedDocument(
                $note->title."\n\n".$note->content
            );
        } catch (RuntimeException $exception) {
            Log::warning('Could not embed note; it will be excluded from semantic search', [
                'note_id' => $note->id,
                'error' => $exception->getMessage(),
            ]);

            return;
        }

        $note->embedding = $vector;
        $note->embedding_model = $this->embeddings->model();
        $note->embedded_at = now();

        // Save without events, otherwise this update would observe itself.
        $note->saveQuietly();
    }
}
