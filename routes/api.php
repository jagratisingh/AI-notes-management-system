<?php

use App\Http\Controllers\Api\NoteController;
use Illuminate\Support\Facades\Route;

// Declared before the resource routes so that /notes/search is not captured
// by the /notes/{note} show route.
Route::get('/notes/search', [NoteController::class, 'search'])
    ->middleware('throttle:ai');

Route::apiResource('notes', NoteController::class);
Route::post('/notes/{id}/summary', [NoteController::class, 'summary'])
    ->middleware('throttle:ai');
