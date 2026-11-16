<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Note;
use App\Services\GeminiService;
use App\Services\NoteSearchService;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use RuntimeException;

class NoteController extends Controller
{
    // Get all notes with pagination
    public function index(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'limit' => 'sometimes|integer|min:1|max:100',
        ]);

        $notes = Note::latest()->paginate(
            $validated['limit'] ?? 10
        );

        return response()->json([
            'success' => true,
            'message' => 'Notes retrieved successfully',
            'data' => $notes->items(),
            'pagination' => [
                'current_page' => $notes->currentPage(),
                'last_page' => $notes->lastPage(),
                'per_page' => $notes->perPage(),
                'total' => $notes->total(),
            ],
        ], 200);
    }

    /**
     * Semantic search across notes.
     *
     * The query is embedded and compared against each note's stored vector, so
     * results match on meaning rather than wording. Falls back to keyword
     * matching if the embedding service is unavailable; the response says which
     * strategy produced the results.
     */
    public function search(Request $request, NoteSearchService $search): JsonResponse
    {
        $validated = $request->validate([
            'q' => 'required|string|min:2|max:500',
            'limit' => 'sometimes|integer|min:1|max:100',
            'page' => 'sometimes|integer|min:1',
        ]);

        $perPage = (int) ($validated['limit'] ?? 10);
        $page = (int) ($validated['page'] ?? 1);

        $results = $search->search($validated['q'], $page, $perPage);

        $lastPage = (int) max(1, ceil($results['total'] / $perPage));

        return response()->json([
            'success' => true,
            'message' => 'Search completed successfully',
            'query' => $validated['q'],
            'strategy' => $results['strategy'],
            'data' => $results['notes'],
            'pagination' => [
                'current_page' => $page,
                'last_page' => $lastPage,
                'per_page' => $perPage,
                'total' => $results['total'],
            ],
        ], 200);
    }

    // Create a new note
    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'title' => 'required|string|max:255',
            'content' => 'required|string',
        ]);

        $note = Note::create($validated);

        return response()->json([
            'success' => true,
            'message' => 'Note created successfully',
            'data' => $note,
        ], 201);
    }

    // Get a single note
    public function show(string $id): JsonResponse
    {
        $note = Note::findOrFail($id);

        return response()->json([
            'success' => true,
            'message' => 'Note retrieved successfully',
            'data' => $note,
        ], 200);
    }

    // Update an existing note
    public function update(Request $request, string $id): JsonResponse
    {
        $note = Note::findOrFail($id);

        $validated = $request->validate([
            'title' => 'sometimes|required|string|max:255',
            'content' => 'sometimes|required|string',
        ]);

        $note->update($validated);

        return response()->json([
            'success' => true,
            'message' => 'Note updated successfully',
            'data' => $note->fresh(),
        ], 200);
    }

    // Delete a note
    public function destroy(string $id): JsonResponse
    {
        $note = Note::findOrFail($id);

        $note->delete();

        return response()->json([
            'success' => true,
            'message' => 'Note deleted successfully',
        ], 200);
    }

    // ai generated summary method
    public function summary(string $id, GeminiService $geminiService): JsonResponse
    {
        $note = Note::findOrFail($id);

        try {
            $summary = $geminiService->generateSummary($note->content);

            return response()->json([
                'success' => true,
                'message' => 'AI summary generated successfully',
                'data' => [
                    'note_id' => $note->id,
                    'title' => $note->title,
                    'summary' => $summary,
                ],
            ], 200);

        } catch (RuntimeException $exception) {
            Log::error('Note summary generation failed', [
                'note_id' => $note->id,
                'error' => $exception->getMessage(),
            ]);

            return response()->json([
                'success' => false,
                'message' => 'Unable to generate note summary. Please try again.',
            ], 502);
        }
    }
}
