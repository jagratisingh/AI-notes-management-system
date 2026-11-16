<?php

namespace App\Console\Commands;

use App\Models\Note;
use App\Services\EmbeddingService;
use Illuminate\Console\Command;
use RuntimeException;

class EmbedNotes extends Command
{
    protected $signature = 'notes:embed
                            {--all : Re-embed every note, not just the missing ones}';

    protected $description = 'Generate embeddings for notes so they appear in semantic search';

    public function handle(EmbeddingService $embeddings): int
    {
        $query = Note::query();

        if (! $this->option('all')) {
            $query->whereNull('embedding');
        }

        $total = (clone $query)->count();

        if ($total === 0) {
            $this->info('Every note already has an embedding.');

            return self::SUCCESS;
        }

        $this->info("Embedding {$total} note(s) with {$embeddings->model()}...");

        $bar = $this->output->createProgressBar($total);
        $failed = 0;

        $query->chunkById(50, function ($notes) use ($embeddings, $bar, &$failed): void {
            foreach ($notes as $note) {
                try {
                    $note->embedding = $embeddings->embedDocument(
                        $note->title."\n\n".$note->content
                    );
                    $note->embedding_model = $embeddings->model();
                    $note->embedded_at = now();
                    $note->saveQuietly();
                } catch (RuntimeException $exception) {
                    $failed++;
                    $this->newLine();
                    $this->warn("Note {$note->id}: {$exception->getMessage()}");
                }

                $bar->advance();
            }
        });

        $bar->finish();
        $this->newLine(2);

        if ($failed > 0) {
            $this->warn("{$failed} note(s) could not be embedded. Re-run to retry.");

            return self::FAILURE;
        }

        $this->info('Done.');

        return self::SUCCESS;
    }
}
