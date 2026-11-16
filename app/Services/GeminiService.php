<?php

namespace App\Services;

use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\PendingRequest;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Log;
use RuntimeException;

class GeminiService
{
    private const BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

    private const SYSTEM_PROMPT = 'Summarize the given note clearly and concisely. Preserve its key points.';

    /** How many models to try before giving up, so one request cannot hang forever. */
    private const MAX_ATTEMPTS = 4;

    /** Do not start another attempt with less than this much budget left. */
    private const MIN_ATTEMPT_SECONDS = 4;

    private const WORKING_MODEL_CACHE_KEY = 'gemini.working_model';

    private const MODEL_LIST_CACHE_KEY = 'gemini.text_models';

    private const UNHEALTHY_CACHE_PREFIX = 'gemini.unhealthy.';

    /** A busy model usually recovers; a retired one never comes back. */
    private const BUSY_COOLDOWN_MINUTES = 10;

    private const RETIRED_COOLDOWN_HOURS = 24;

    /**
     * Free-tier Gemini models are frequently overloaded (503) or retired (404),
     * and which ones are healthy changes hour to hour. So we try the configured
     * model first and fall through to other text models the key can see,
     * remembering whichever one worked.
     */
    public function generateSummary(string $content): string
    {
        $apiKey = config('services.gemini.api_key');

        if (! is_string($apiKey) || $apiKey === '') {
            throw new RuntimeException('Gemini API key is not configured. Set GEMINI_API_KEY in your .env file.');
        }

        $attempted = [];

        // Walking several models must still fit inside the request's own time
        // limit, so the whole loop shares one wall-clock budget.
        $deadline = microtime(true) + $this->budget();

        foreach (array_slice($this->candidateModels($apiKey), 0, self::MAX_ATTEMPTS) as $model) {
            $remaining = $deadline - microtime(true);

            if ($remaining < self::MIN_ATTEMPT_SECONDS) {
                Log::warning('Gemini time budget exhausted; stopping', [
                    'attempted' => $attempted,
                ]);

                break;
            }

            $attempted[] = $model;

            try {
                $response = $this->request($apiKey, (int) ceil($remaining))->post(
                    self::BASE_URL.'/models/'.$model.':generateContent',
                    $this->payload($content)
                );
            } catch (ConnectionException $exception) {
                // An overloaded model often just stops responding rather than
                // returning 503, so a timeout is a reason to try the next one.
                Log::warning('Gemini request timed out; trying next model', [
                    'model' => $model,
                    'error' => $exception->getMessage(),
                ]);

                $this->markUnhealthy($model, now()->addMinutes(self::BUSY_COOLDOWN_MINUTES));

                continue;
            }

            if ($response->successful()) {
                $summary = $response->json('candidates.0.content.parts.0.text');

                if (is_string($summary) && trim($summary) !== '') {
                    $this->rememberWorkingModel($model);

                    return trim($summary);
                }

                $blockReason = $response->json('promptFeedback.blockReason');

                Log::error('Gemini returned no summary text', [
                    'model' => $model,
                    'finish_reason' => $response->json('candidates.0.finishReason'),
                    'block_reason' => $blockReason,
                ]);

                // A blocked prompt is about the note's content, so another model
                // would refuse it too. Anything else may be model-specific.
                if ($blockReason !== null) {
                    throw new RuntimeException('Gemini declined to summarize this note.');
                }

                continue;
            }

            if ($this->isUnknownModel($response)) {
                Log::warning('Gemini model unavailable; trying next model', [
                    'model' => $model,
                    'error' => $response->json('error.message'),
                ]);

                $this->forgetWorkingModel($model);
                $this->markUnhealthy($model, now()->addHours(self::RETIRED_COOLDOWN_HOURS));

                continue;
            }

            if ($this->isTransient($response)) {
                Log::warning('Gemini model busy; trying next model', [
                    'model' => $model,
                    'status' => $response->status(),
                    'error' => $response->json('error.message'),
                ]);

                $this->forgetWorkingModel($model);
                $this->markUnhealthy($model, now()->addMinutes(self::BUSY_COOLDOWN_MINUTES));

                continue;
            }

            // A rejected key or malformed request will fail the same way on
            // every model, so stop rather than hammering the API.
            Log::error('Gemini API request failed', [
                'status' => $response->status(),
                'model' => $model,
                'error' => $response->json('error.message'),
            ]);

            throw new RuntimeException('Unable to generate AI summary.');
        }

        Log::error('No Gemini model could generate a summary', ['attempted' => $attempted]);

        throw new RuntimeException('Unable to generate AI summary. All available Gemini models are busy or unavailable.');
    }

    /**
     * Ordered list of models to try: the last known-good one, then the
     * configured one, then everything else the key can see.
     *
     * @return list<string>
     */
    private function candidateModels(string $apiKey): array
    {
        $configured = config('services.gemini.model');

        $candidates = [
            Cache::get(self::WORKING_MODEL_CACHE_KEY),
            is_string($configured) && $configured !== '' ? $configured : null,
            ...$this->discoverTextModels($apiKey),
        ];

        $candidates = array_values(array_unique(array_filter(
            $candidates,
            fn ($model): bool => is_string($model) && $model !== ''
        )));

        // Skip models that recently timed out, were rate limited or are retired,
        // so one unlucky request does not make every later request slow.
        $healthy = array_values(array_filter(
            $candidates,
            fn (string $model): bool => ! Cache::has(self::UNHEALTHY_CACHE_PREFIX.$model)
        ));

        // If everything is marked unhealthy the cooldowns are stale or the whole
        // API is down; retry the full list rather than failing without trying.
        return $healthy !== [] ? $healthy : $candidates;
    }

    /**
     * Ask the API which models this key can use for text generation, newest
     * first. Cached, since this rarely changes and costs a round trip.
     *
     * @return list<string>
     */
    private function discoverTextModels(string $apiKey): array
    {
        /** @var list<string> */
        return Cache::remember(self::MODEL_LIST_CACHE_KEY, now()->addHours(6), function () use ($apiKey): array {
            try {
                $response = $this->request($apiKey, 8)->get(self::BASE_URL.'/models');
            } catch (ConnectionException $exception) {
                Log::warning('Could not list Gemini models', ['error' => $exception->getMessage()]);

                return [];
            }

            if ($response->failed()) {
                Log::warning('Could not list Gemini models', [
                    'status' => $response->status(),
                    'error' => $response->json('error.message'),
                ]);

                return [];
            }

            $names = [];

            foreach ((array) $response->json('models', []) as $model) {
                $methods = (array) ($model['supportedGenerationMethods'] ?? []);

                if (! in_array('generateContent', $methods, true)) {
                    continue;
                }

                $name = (string) ($model['name'] ?? '');

                if ($name === '') {
                    continue;
                }

                // "models/gemini-3.6-flash" -> "gemini-3.6-flash"
                $name = str_starts_with($name, 'models/')
                    ? substr($name, strlen('models/'))
                    : $name;

                if ($this->isTextModel($name)) {
                    $names[] = $name;
                }
            }

            usort($names, fn (string $a, string $b): int => $this->rank($b) <=> $this->rank($a));

            return $names;
        });
    }

    /**
     * The model list also contains image, speech, music and research models,
     * which cannot return a text summary.
     */
    private function isTextModel(string $model): bool
    {
        $excluded = [
            'image', 'tts', 'transcribe', 'audio', 'omni', 'vision', 'embedding',
            'robotics', 'computer-use', 'nano-banana', 'lyria', 'antigravity',
            'deep-research', 'preview', 'exp',
        ];

        foreach ($excluded as $term) {
            if (str_contains($model, $term)) {
                return false;
            }
        }

        return str_contains($model, 'flash') || str_contains($model, 'pro');
    }

    /**
     * Sort key: prefer flash-lite, then flash, then pro, and newer versions
     * within a tier. Lite models are measurably the most available on the free
     * tier -- the heavier ones frequently time out -- and note summaries do not
     * need the extra capability.
     */
    private function rank(string $model): float
    {
        preg_match('/(\d+(?:\.\d+)?)/', $model, $matches);

        $version = (float) ($matches[1] ?? 0);

        $tier = match (true) {
            str_contains($model, 'flash-lite') => 200,
            str_contains($model, 'flash') => 100,
            default => 0,
        };

        return $tier + $version;
    }

    private function isUnknownModel(Response $response): bool
    {
        if ($response->status() !== 404) {
            return false;
        }

        $message = $response->json('error.message');

        return is_string($message) && stripos($message, 'model') !== false;
    }

    private function isTransient(Response $response): bool
    {
        return in_array($response->status(), [429, 500, 502, 503, 504], true);
    }

    /** Total wall-clock seconds one summary request may spend on the API. */
    private function budget(): float
    {
        $budget = (float) config('services.gemini.budget', 20);

        return $budget > 0 ? $budget : 20;
    }

    private function markUnhealthy(string $model, \DateTimeInterface $until): void
    {
        Cache::put(self::UNHEALTHY_CACHE_PREFIX.$model, true, $until);
    }

    private function rememberWorkingModel(string $model): void
    {
        Cache::put(self::WORKING_MODEL_CACHE_KEY, $model, now()->addMinutes(30));
    }

    private function forgetWorkingModel(string $model): void
    {
        if (Cache::get(self::WORKING_MODEL_CACHE_KEY) === $model) {
            Cache::forget(self::WORKING_MODEL_CACHE_KEY);
        }
    }

    /**
     * @return array<string, mixed>
     */
    private function payload(string $content): array
    {
        return [
            'system_instruction' => [
                'parts' => [
                    ['text' => self::SYSTEM_PROMPT],
                ],
            ],
            'contents' => [
                [
                    'role' => 'user',
                    'parts' => [
                        ['text' => $content],
                    ],
                ],
            ],
            'generationConfig' => [
                'temperature' => 0.3,
            ],
        ];
    }

    private function request(string $apiKey, ?int $maxSeconds = null): PendingRequest
    {
        $timeout = (int) config('services.gemini.timeout', 12);
        $timeout = $timeout > 0 ? $timeout : 12;

        // Never wait past the caller's remaining budget.
        if ($maxSeconds !== null) {
            $timeout = max(1, min($timeout, $maxSeconds));
        }

        $request = Http::withHeaders(['x-goog-api-key' => $apiKey])
            ->connectTimeout(5)
            ->timeout($timeout);

        // Local PHP builds on Windows often ship without a CA bundle, which makes
        // every HTTPS call fail. Point cURL at one only when it is actually there.
        $caBundle = config('services.gemini.ca_bundle');

        if (is_string($caBundle) && $caBundle !== '' && is_file($caBundle)) {
            $request = $request->withOptions(['verify' => $caBundle]);
        }

        return $request;
    }
}
