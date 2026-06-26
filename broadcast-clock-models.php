<?php
/**
 * Castaro Web Studio
 *
 * Copyright (C) 2026 Udo Winkenjohann
 *
 * This file is part of Castaro Web Studio.
 *
 * Castaro Web Studio is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * Castaro Web Studio is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with Castaro Web Studio.  If not, see <https://www.gnu.org/licenses/>.
 */
header('Content-Type: application/json');
require_once __DIR__ . '/db.php';

function getFallbackChatGptModels(): array {
    return [
        ['value' => 'gpt-5.1', 'label' => 'gpt-5.1'],
        ['value' => 'gpt-5', 'label' => 'gpt-5'],
        ['value' => 'gpt-5-mini', 'label' => 'gpt-5-mini'],
        ['value' => 'gpt-5-nano', 'label' => 'gpt-5-nano'],
        ['value' => 'gpt-4.1', 'label' => 'gpt-4.1'],
        ['value' => 'gpt-4.1-mini', 'label' => 'gpt-4.1-mini'],
        ['value' => 'gpt-4o', 'label' => 'gpt-4o'],
        ['value' => 'gpt-4o-mini', 'label' => 'gpt-4o-mini'],
        ['value' => 'o4-mini', 'label' => 'o4-mini'],
        ['value' => 'o3', 'label' => 'o3'],
        ['value' => 'o3-mini', 'label' => 'o3-mini'],
    ];
}

function isChatGptModelId(string $id): bool {
    $trimmed = trim($id);
    if ($trimmed === '') {
        return false;
    }

    $excludedFragments = [
        'audio',
        'realtime',
        'transcribe',
        'tts',
        'image',
        'embedding',
        'moderation',
        'search-preview',
        'search-api',
        'whisper',
        'omni-moderation',
        'computer-use',
    ];
    foreach ($excludedFragments as $fragment) {
        if (stripos($trimmed, $fragment) !== false) {
            return false;
        }
    }

    return preg_match('/^(gpt-(5|4\.1|4o)|o[134](?:-mini)?)(?:$|-)/i', $trimmed) === 1;
}

function compareChatGptModelIds(string $left, string $right): int {
    $priorityPatterns = [
        '/^gpt-5\.1$/i',
        '/^gpt-5$/i',
        '/^gpt-5-mini$/i',
        '/^gpt-5-nano$/i',
        '/^gpt-4\.1$/i',
        '/^gpt-4\.1-mini$/i',
        '/^gpt-4o$/i',
        '/^gpt-4o-mini$/i',
        '/^o4-mini$/i',
        '/^o3$/i',
        '/^o3-mini$/i',
    ];
    foreach ($priorityPatterns as $index => $pattern) {
        $leftMatches = preg_match($pattern, $left) === 1;
        $rightMatches = preg_match($pattern, $right) === 1;
        if ($leftMatches && !$rightMatches) {
            return -1;
        }
        if ($rightMatches && !$leftMatches) {
            return 1;
        }
    }

    return strcasecmp($left, $right);
}

try {
    $pdo = getDbConnection();
    ensureBroadcastClockTables($pdo);

    $stmt = $pdo->prepare("SELECT setting_value FROM settings WHERE setting_key = :setting_key LIMIT 1");
    $stmt->execute([':setting_key' => 'chatgpt_key']);
    $apiKey = trim((string)$stmt->fetchColumn());

    $models = getFallbackChatGptModels();

    if ($apiKey !== '') {
        $ch = curl_init('https://api.openai.com/v1/models');
        curl_setopt_array($ch, [
            CURLOPT_RETURNTRANSFER => true,
            CURLOPT_HTTPGET => true,
            CURLOPT_HTTPHEADER => [
                'Authorization: Bearer ' . $apiKey,
            ],
            CURLOPT_TIMEOUT => 30,
        ]);

        $responseBody = curl_exec($ch);
        $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
        $curlError = curl_error($ch);
        curl_close($ch);

        if ($responseBody !== false && !$curlError && $httpCode < 400) {
            $response = json_decode($responseBody, true);
            $modelIds = [];
            foreach (($response['data'] ?? []) as $model) {
                $id = trim((string)($model['id'] ?? ''));
                if ($id !== '' && isChatGptModelId($id)) {
                    $modelIds[$id] = $id;
                }
            }

            if ($modelIds) {
                $sortedModelIds = array_values($modelIds);
                usort($sortedModelIds, 'compareChatGptModelIds');
                $models = array_map(static function (string $id): array {
                    return ['value' => $id, 'label' => $id];
                }, $sortedModelIds);
            }
        }
    }

    echo json_encode([
        'success' => true,
        'models' => $models,
        'default' => 'gpt-5-mini',
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode([
        'error' => 'Model list error: ' . $e->getMessage(),
        'models' => getFallbackChatGptModels(),
        'default' => 'gpt-5-mini',
    ]);
}
