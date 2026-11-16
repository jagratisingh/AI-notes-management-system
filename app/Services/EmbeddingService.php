<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;

/**
 * Turns text into a vector with the Gemini embedding API.
 *
 * Documents and queries are embedded with different task types, which is what
 * makes retrieval work well: the model places a question and the passage that
 * answers it close together, rather than merely matching similar wording.
 */
class EmbeddingService
{
    private const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

    /**
     * 768 is the smallest of the model's supported sizes. It keeps rows small
     * and comparisons fast while preserving retrieval quality; the full 3072
     * would quadruple storage for no practical gain at this scale.
     */
    public const DIMENSIONS = 768;

    /** The embedding model accepts roughly 2k tokens, so cap the input. */
    private const MAX_INPUT_CHARS = 8000;

    public function model(): string
    {
        $model = config('services.gemini.embedding_model');

        return is_string($model) && $model !== '' ? $model : 'gemini-embedding-001';
    }

    /**
     * Embed a note so it can be retrieved later.
     *
     * @return list<float>
     */
    public function embedDocument(string $text): array
    {
        return $this->embed($text, 'RETRIEVAL_DOCUMENT');
    }

    /**
     * Embed a search query to compare against stored notes.
     *
     * @return list<float>
     */
    public function embedQuery(string $text): array
    {
        return $this->embed($text, 'RETRIEVAL_QUERY');
    }

    /**
     * @return list<float> a unit-length vector
     */
    private function embed(string $text, string $taskType): array
    {
        $apiKey = config('services.gemini.api_key');

        if (! is_string($apiKey) || $apiKey === '') {
            throw new RuntimeException('Gemini API key is not configured. Set GEMINI_API_KEY in your .env file.');
        }

        $text = trim($text);

        if ($text === '') {
            throw new RuntimeException('Cannot embed empty text.');
        }

        $model = $this->model();

        try {
            $response = $this->request($apiKey)->post(
                self::BASE_URL.'/models/'.$model.':embedContent',
                [
                    'model' => 'models/'.$model,
                    'content' => [
                        'parts' => [
                            ['text' => mb_substr($text, 0, self::MAX_INPUT_CHARS)],
                        ],
                    ],
                    'taskType' => $taskType,
                    'outputDimensionality' => self::DIMENSIONS,
                ]
            );
        } catch (ConnectionException $exception) {
            Log::warning('Embedding request failed to connect', [
                'model' => $model,
                'error' => $exception->getMessage(),
            ]);

            throw new RuntimeException('Could not reach the embedding service.');
        }

        if ($response->failed()) {
            Log::error('Embedding request failed', [
                'model' => $model,
                'status' => $response->status(),
                'error' => $response->json('error.message'),
            ]);

            throw new RuntimeException('Unable to generate an embedding.');
        }

        $values = $response->json('embedding.values');

        if (! is_array($values) || $values === []) {
            throw new RuntimeException('The embedding service returned an empty vector.');
        }

        return $this->normalize(array_map('floatval', array_values($values)));
    }

    /**
     * Scale the vector to unit length.
     *
     * At the full 3072 dimensions the API already returns normalized vectors,
     * but the truncated sizes are not normalized. Doing it here means cosine
     * similarity is a plain dot product everywhere downstream.
     *
     * @param  list<float>  $vector
     * @return list<float>
     */
    private function normalize(array $vector): array
    {
        $magnitude = sqrt(array_sum(array_map(static fn (float $v): float => $v * $v, $vector)));

        if ($magnitude <= 0.0) {
            throw new RuntimeException('The embedding service returned a zero vector.');
        }

        return array_map(static fn (float $v): float => $v / $magnitude, $vector);
    }

    private function request(string $apiKey): PendingRequest
    {
        $timeout = (int) config('services.gemini.timeout', 12);

        $request = Http::withHeaders(['x-goog-api-key' => $apiKey])
            ->connectTimeout(5)
            ->timeout($timeout > 0 ? $timeout : 12);

        $caBundle = config('services.gemini.ca_bundle');

        if (is_string($caBundle) && $caBundle !== '' && is_file($caBundle)) {
            $request = $request->withOptions(['verify' => $caBundle]);
        }

        return $request;
    }
}
