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

$data = json_decode(file_get_contents('php://input'), true);
$prompt = trim((string)($data['prompt'] ?? ''));
$provider = strtolower(trim((string)($data['provider'] ?? 'chatgpt')));
if (!in_array($provider, ['chatgpt', 'deepseek'], true)) {
    $provider = 'chatgpt';
}

function extractAssistantMessageText(array $response): string {
    $directOutputText = $response['output_text'] ?? null;
    if (is_string($directOutputText) && trim($directOutputText) !== '') {
        return trim($directOutputText);
    }

    $parts = [];
    foreach (($response['output'] ?? []) as $outputItem) {
        if (!is_array($outputItem) || ($outputItem['type'] ?? '') !== 'message') {
            continue;
        }

        foreach (($outputItem['content'] ?? []) as $contentItem) {
            if (!is_array($contentItem)) {
                continue;
            }

            $text = $contentItem['text'] ?? null;
            if (is_string($text) && trim($text) !== '') {
                $parts[] = trim($text);
                continue;
            }

            $nestedText = $contentItem['output_text'] ?? null;
            if (is_string($nestedText) && trim($nestedText) !== '') {
                $parts[] = trim($nestedText);
            }
        }
    }

    return trim(implode("\n", array_values(array_unique($parts))));
}

function extractDeepSeekMessageText(?array $response): string {
    if (!is_array($response)) {
        return '';
    }
    $choices = $response['choices'] ?? null;
    if (!is_array($choices) || !isset($choices[0]) || !is_array($choices[0])) {
        return '';
    }
    $msg = $choices[0]['message'] ?? [];
    $content = is_array($msg) ? ($msg['content'] ?? '') : '';
    return is_string($content) ? trim($content) : '';
}

function runDeepSeekChatCompletion(string $apiKey, string $model, string $prompt): array {
    $system = 'Follow the user instructions carefully. Answer in German unless the prompt explicitly requests another language.';

    $payload = json_encode([
        'model' => $model,
        'messages' => [
            ['role' => 'system', 'content' => $system],
            ['role' => 'user', 'content' => $prompt],
        ],
        'temperature' => 0.7,
        'stream' => false,
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

    $ch = curl_init('https://api.deepseek.com/chat/completions');
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $apiKey,
        ],
        CURLOPT_POSTFIELDS => $payload,
        CURLOPT_TIMEOUT => 120,
    ]);

    $responseBody = curl_exec($ch);
    $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlError = curl_error($ch);
    curl_close($ch);

    if ($responseBody === false || $curlError) {
        throw new RuntimeException($curlError ?: 'DeepSeek request failed.');
    }

    $response = json_decode($responseBody, true);
    if ($httpCode >= 400) {
        $errorMessage = is_array($response) && isset($response['error']['message'])
            ? (string)$response['error']['message']
            : 'DeepSeek request failed.';
        return ['ok' => false, 'http' => $httpCode, 'error' => $errorMessage, 'text' => ''];
    }

    $text = extractDeepSeekMessageText($response);
    return ['ok' => true, 'http' => $httpCode, 'error' => '', 'text' => $text];
}

if ($prompt === '') {
    http_response_code(400);
    echo json_encode(['error' => 'Prompt is required.']);
    exit;
}

try {
    $pdo = getDbConnection();
    ensureBroadcastClockTables($pdo);

    $stmt = $pdo->prepare("SELECT setting_value FROM settings WHERE setting_key = :setting_key LIMIT 1");

    if ($provider === 'deepseek') {
        $stmt->execute([':setting_key' => 'deepseek_key']);
        $apiKey = trim((string)$stmt->fetchColumn());
        $stmt->execute([':setting_key' => 'deepseek_model']);
        $model = trim((string)$stmt->fetchColumn());

        if ($apiKey === '') {
            http_response_code(400);
            echo json_encode(['error' => 'DeepSeek API Key is not configured in General Settings.']);
            exit;
        }
        if ($model === '') {
            $model = 'deepseek-chat';
        }

        $ds = runDeepSeekChatCompletion($apiKey, $model, $prompt);
        if (!$ds['ok']) {
            http_response_code($ds['http'] >= 400 ? $ds['http'] : 502);
            echo json_encode(['error' => $ds['error']]);
            exit;
        }
        if ($ds['text'] === '') {
            http_response_code(502);
            echo json_encode(['error' => 'DeepSeek returned no readable text output.']);
            exit;
        }

        echo json_encode([
            'success' => true,
            'result' => $ds['text'],
        ]);
        exit;
    }

    $stmt->execute([':setting_key' => 'chatgpt_key']);
    $apiKey = trim((string)$stmt->fetchColumn());
    $stmt->execute([':setting_key' => 'chatgpt_model']);
    $model = trim((string)$stmt->fetchColumn());

    if ($apiKey === '') {
        http_response_code(400);
        echo json_encode(['error' => 'ChatGPT Key is not configured in General Settings.']);
        exit;
    }
    if ($model === '') {
        $model = 'gpt-5-mini';
    }

    $payload = json_encode([
        'model' => $model,
        'tools' => [
            [
                'type' => 'web_search',
            ]
        ],
        'tool_choice' => 'auto',
        'input' => [
            [
                'role' => 'developer',
                'content' => [
                    [
                        'type' => 'input_text',
                        'text' => 'Use web search for current information when needed. Follow the user prompt for source preferences and answer in German unless the prompt explicitly asks for another language.'
                    ]
                ]
            ],
            [
                'role' => 'user',
                'content' => [
                    [
                        'type' => 'input_text',
                        'text' => $prompt,
                    ]
                ]
            ]
        ],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

    $ch = curl_init('https://api.openai.com/v1/responses');
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'Authorization: Bearer ' . $apiKey,
        ],
        CURLOPT_POSTFIELDS => $payload,
        CURLOPT_TIMEOUT => 90,
    ]);

    $responseBody = curl_exec($ch);
    $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlError = curl_error($ch);
    curl_close($ch);

    if ($responseBody === false || $curlError) {
        throw new RuntimeException($curlError ?: 'OpenAI request failed.');
    }

    $response = json_decode($responseBody, true);
    if ($httpCode >= 400) {
        $errorMessage = $response['error']['message'] ?? 'OpenAI request failed.';
        http_response_code($httpCode);
        echo json_encode(['error' => $errorMessage]);
        exit;
    }

    $resultText = extractAssistantMessageText($response);

    if ($resultText === '') {
        http_response_code(502);
        echo json_encode([
            'error' => 'OpenAI returned no readable text output.',
        ]);
        exit;
    }

    echo json_encode([
        'success' => true,
        'result' => $resultText,
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => 'AI prompt error: ' . $e->getMessage()]);
}
