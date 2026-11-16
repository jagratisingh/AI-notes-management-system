<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    /**
     * Store the note's embedding alongside the note.
     *
     * pgvector is not available on this PostgreSQL instance, so the vector is
     * kept as a JSON array of floats and similarity is computed in PHP. The
     * model and timestamp are recorded so stale vectors can be identified and
     * re-generated when the embedding model changes.
     */
    public function up(): void
    {
        Schema::table('notes', function (Blueprint $table) {
            $table->json('embedding')->nullable()->after('content');
            $table->string('embedding_model')->nullable()->after('embedding');
            $table->timestamp('embedded_at')->nullable()->after('embedding_model');
        });
    }

    public function down(): void
    {
        Schema::table('notes', function (Blueprint $table) {
            $table->dropColumn(['embedding', 'embedding_model', 'embedded_at']);
        });
    }
};
