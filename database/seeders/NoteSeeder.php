<?php

namespace Database\Seeders;

use App\Models\Note;
use Illuminate\Database\Seeder;

/**
 * Demo notes spanning clearly different topics.
 *
 * The wording is deliberately varied so semantic search can be told apart from
 * substring matching: searching "how do I get the app running" should surface
 * the environment setup note even though it shares no keywords with it.
 */
class NoteSeeder extends Seeder
{
    public function run(): void
    {
        $notes = [
            [
                'title' => 'Sprint planning outcomes',
                'content' => 'The team committed to shipping the notes API by Friday. The mobile client is deferred to Q3 because the design system is not ready. One backend engineer will be hired before the next cycle, and finance still has to approve the budget.',
            ],
            [
                'title' => 'Local environment setup',
                'content' => 'Copy .env.example to .env, then run composer install and npm install. Create the database, run php artisan migrate, and start the dev server. If HTTPS calls fail on Windows, point curl at a cacert.pem bundle.',
            ],
            [
                'title' => 'Database indexing notes',
                'content' => 'Queries filtering on created_at were doing sequential scans. Adding a descending index cut the listing endpoint from 180ms to 12ms. Composite indexes only help when the leading column is in the predicate.',
            ],
            [
                'title' => 'Coffee order for the office',
                'content' => 'Three flat whites, one oat milk latte with no sugar, and a decaf americano. The place on the corner opens at seven and takes card only. Ask for the pastry that sold out last week.',
            ],
            [
                'title' => 'Retrospective actions',
                'content' => 'Standups run too long, so we will timebox them to ten minutes. Code review turnaround was the main complaint; reviewers now have one working day. We will revisit the on-call rota next month.',
            ],
            [
                'title' => 'Rate limiting strategy',
                'content' => 'Public endpoints should cap each client to sixty requests per minute. Burst traffic is better handled with a token bucket than a fixed window, since a fixed window lets twice the limit through at the boundary.',
            ],
            [
                'title' => 'Holiday plans',
                'content' => 'Flights to Lisbon are cheapest in late September. Two weeks, mostly coastal, with a few days inland for the vineyards. Need to renew the passport first because it expires in March.',
            ],
            [
                'title' => 'Caching layer decisions',
                'content' => 'We are using the database cache store for now. Redis would be faster and supports tag-based invalidation, but it is another service to run in development. Revisit once the read volume grows.',
            ],
            [
                'title' => 'Error handling conventions',
                'content' => 'Services throw domain exceptions; controllers translate them into status codes. Never leak a provider message to the client. Log the upstream status and body, return a short, stable message to the caller.',
            ],
            [
                'title' => 'Book recommendations',
                'content' => 'Finished a novel about a lighthouse keeper on a remote island. Next up is a history of the spice trade, then something lighter. The short story collection from last winter is still unread on the shelf.',
            ],
            [
                'title' => 'Testing approach',
                'content' => 'Feature tests cover the HTTP contract, unit tests cover the scoring arithmetic. External calls are faked so the suite never touches the network. A test that needs a real API key belongs in a separate, manual group.',
            ],
            [
                'title' => 'Gym routine',
                'content' => 'Three sessions a week, alternating upper and lower body. Squats have stalled at the same weight for a month, so drop back ten percent and build up again. Stretch properly afterwards.',
            ],
        ];

        foreach ($notes as $note) {
            Note::create($note);
        }
    }
}
