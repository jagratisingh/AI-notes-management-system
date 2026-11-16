<?php

namespace App\Models;

use Carbon\CarbonImmutable;
use Illuminate\Database\Eloquent\Model;

/**
 * The attribute types below come from the casts defined on this model; without
 * them static analysis reads the raw column types (the embedding, for example,
 * is a json column but is always an array of floats in PHP).
 *
 * @property int $id
 * @property string $title
 * @property string $content
 * @property list<float>|null $embedding
 * @property string|null $embedding_model
 * @property CarbonImmutable|null $embedded_at
 * @property CarbonImmutable|null $created_at
 * @property CarbonImmutable|null $updated_at
 */
class Note extends Model
{
    protected $fillable = [
        'title',
        'content',
    ];

    /**
     * The embedding is internal retrieval machinery, not part of the note's
     * public representation, so it is hidden from JSON responses.
     *
     * @var list<string>
     */
    protected $hidden = [
        'embedding',
        'embedding_model',
    ];

    /**
     * @return array<string, string>
     */
    protected function casts(): array
    {
        return [
            'embedding' => 'array',
            'embedded_at' => 'datetime',
        ];
    }
}
