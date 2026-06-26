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

function sanitizeAudioFilePart(string $value): string {
    $value = trim($value);
    $value = preg_replace('/\.[A-Za-z0-9]+$/', '', $value);
    $value = preg_replace('/[^A-Za-z0-9_-]+/', '_', $value);
    $value = trim((string)$value, '_-');
    return $value;
}

/** Exact target filename under audio/files/: basename without path; append .mp3 if missing; sanitize invalid characters only. */
function broadcastClockResolveUserMp3Basename(string $requested): ?string {
    $trimmed = str_replace("\0", '', trim($requested));
    if ($trimmed === '') {
        return null;
    }
    $base = basename(str_replace('\\', '/', $trimmed));
    if ($base === '' || $base === '.' || $base === '..') {
        return null;
    }
    if (preg_match('/[\\\\\\/:*?"<>|]/u', $base)) {
        $base = preg_replace('/[\\\\\\/:*?"<>|]+/u', '_', $base);
    }
    if (!preg_match('/\.mp3$/i', $base)) {
        $base .= '.mp3';
    }
    return $base;
}

function broadcastClockMp3Stem(string $basenameWithMp3): string {
    return (string)preg_replace('/\.mp3$/i', '', $basenameWithMp3);
}

/**
 * If Prompt Result is JSON with "Format":"Newsblock", returns segments [ ['field' => key, 'text' => ...], ... ].
 * Otherwise returns null (caller uses normal single-text TTS).
 *
 * @return list<array{field: string, text: string}>|null
 */
function parseNewsblockAudioSegments(string $text): ?array {
    $trimmed = trim($text);
    if ($trimmed === '' || ($trimmed[0] !== '{' && $trimmed[0] !== '[')) {
        return null;
    }
    $data = json_decode($trimmed, true);
    if (!is_array($data) || ($data['Format'] ?? null) !== 'Newsblock') {
        return null;
    }
    $segments = [];
    foreach ($data as $key => $value) {
        if ($key === 'Format') {
            continue;
        }
        if (!is_string($value) && !is_int($value) && !is_float($value)) {
            continue;
        }
        $segmentText = trim((string)$value);
        if ($segmentText === '') {
            continue;
        }
        $segments[] = ['field' => (string)$key, 'text' => $segmentText];
    }
    return $segments === [] ? null : $segments;
}

/**
 * @return array{body: string, contentType: string}
 */
function requestElevenLabsSpeech(string $apiKey, string $voiceId, string $text, float $speed): array {
    $apiUrl = 'https://api.elevenlabs.io/v1/text-to-speech/' . rawurlencode($voiceId) . '?output_format=mp3_44100_128';
    $payload = json_encode([
        'text' => $text,
        'model_id' => 'eleven_multilingual_v2',
        'voice_settings' => [
            'speed' => $speed,
        ],
    ], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);

    $ch = curl_init($apiUrl);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_POST => true,
        CURLOPT_HTTPHEADER => [
            'Content-Type: application/json',
            'xi-api-key: ' . $apiKey,
        ],
        CURLOPT_POSTFIELDS => $payload,
        CURLOPT_TIMEOUT => 120,
    ]);

    $responseBody = curl_exec($ch);
    $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $contentType = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
    $curlError = curl_error($ch);
    curl_close($ch);

    if ($responseBody === false || $curlError) {
        throw new RuntimeException($curlError ?: 'ElevenLabs request failed.');
    }

    if ($httpCode >= 400) {
        $errorData = json_decode($responseBody, true);
        $errorMessage = $errorData['detail']['message']
            ?? $errorData['detail']['status']
            ?? $errorData['message']
            ?? 'ElevenLabs request failed.';
        throw new RuntimeException($errorMessage);
    }

    if (stripos($contentType, 'audio/') !== 0 && stripos($contentType, 'application/octet-stream') !== 0) {
        throw new RuntimeException('ElevenLabs returned no audio stream.');
    }

    return ['body' => $responseBody, 'contentType' => $contentType];
}

function writeAudioToFile(string $targetPath, string $responseBody): void {
    if (file_put_contents($targetPath, $responseBody) === false) {
        throw new RuntimeException('Could not write audio file.');
    }
}

function getFileCreationTimestamp(string $path): int {
    clearstatcache(true, $path);
    $stat = @stat($path);
    if (is_array($stat) && isset($stat['birthtime']) && (int)$stat['birthtime'] > 0) {
        return (int)$stat['birthtime'];
    }
    if (PHP_OS_FAMILY === 'Windows') {
        $ctime = @filectime($path);
        if ($ctime !== false) {
            return (int)$ctime;
        }
    }
    $mtime = @filemtime($path);
    if ($mtime !== false) {
        return (int)$mtime;
    }
    return time();
}

function buildArchivedAudioFileName(int $creationTimestamp, string $originalBasename): string {
    $stamp = date('Y-m-d_H-i', $creationTimestamp);
    return $stamp . '_' . $originalBasename;
}

function resolveUniqueArchivePath(string $archiveDir, string $archiveFileName): string {
    $destPath = $archiveDir . DIRECTORY_SEPARATOR . $archiveFileName;
    if (!is_file($destPath)) {
        return $destPath;
    }
    $stem = broadcastClockMp3Stem($archiveFileName);
    $suffix = 2;
    do {
        $candidate = $archiveDir . DIRECTORY_SEPARATOR . $stem . '_' . $suffix . '.mp3';
        if (!is_file($candidate)) {
            return $candidate;
        }
        $suffix++;
    } while ($suffix < 10000);
    throw new RuntimeException('Could not resolve unique archive filename.');
}

/**
 * Moves an existing audio file into audio/files/archive/ before overwrite.
 * Archive name: yyyy-mm-dd_HH-mm_originalfilename.mp3 (creation time of source file).
 *
 * @return string|null Absolute archive path when archived, null if source did not exist
 */
function archiveExistingAudioFileIfPresent(string $sourcePath, string $archiveDir): ?string {
    if (!is_file($sourcePath)) {
        return null;
    }
    if (!is_dir($archiveDir) && !mkdir($archiveDir, 0777, true) && !is_dir($archiveDir)) {
        throw new RuntimeException('Could not create archive directory.');
    }
    $originalBasename = basename($sourcePath);
    $creationTimestamp = getFileCreationTimestamp($sourcePath);
    $archiveFileName = buildArchivedAudioFileName($creationTimestamp, $originalBasename);
    $destPath = resolveUniqueArchivePath($archiveDir, $archiveFileName);
    if (!@rename($sourcePath, $destPath)) {
        throw new RuntimeException('Could not archive existing file: ' . $originalBasename);
    }
    return $destPath;
}

function prepareAudioFileTargetForOverwrite(string $targetPath, string $archiveDir): void {
    archiveExistingAudioFileIfPresent($targetPath, $archiveDir);
}

$data = json_decode(file_get_contents('php://input'), true);
$elementType = trim((string)($data['element_type'] ?? ''));
$text = trim((string)($data['text'] ?? ''));
$voiceId = trim((string)($data['voice_id'] ?? ''));
$requestedName = trim((string)($data['filename'] ?? ''));
$speedKey = number_format((float)($data['speed'] ?? $data['tts_speed'] ?? 1), 1, '.', '');
$allowedSpeeds = ['0.7' => 0.7, '0.8' => 0.8, '1.0' => 1.0, '1.1' => 1.1, '1.2' => 1.2];
$speed = $allowedSpeeds[$speedKey] ?? 1.0;

if (!in_array($elementType, ['AI Content', 'Content'], true)) {
    http_response_code(400);
    echo json_encode(['error' => 'Unsupported element type.']);
    exit;
}

if ($text === '') {
    http_response_code(400);
    echo json_encode(['error' => 'No text available for audio creation.']);
    exit;
}

if ($voiceId === '') {
    http_response_code(400);
    echo json_encode(['error' => 'Voice-ID is required.']);
    exit;
}

$userBasename = broadcastClockResolveUserMp3Basename($requestedName);
if ($userBasename === null) {
    http_response_code(400);
    echo json_encode(['error' => 'Filename is required.']);
    exit;
}
$userStem = broadcastClockMp3Stem($userBasename);

try {
    $pdo = getDbConnection();
    ensureBroadcastClockTables($pdo);

    $stmt = $pdo->prepare("SELECT setting_value FROM settings WHERE setting_key = :setting_key LIMIT 1");
    $stmt->execute([':setting_key' => 'elevenlabs_key']);
    $apiKey = trim((string)$stmt->fetchColumn());

    if ($apiKey === '') {
        http_response_code(400);
        echo json_encode(['error' => 'ElevenLabs Key is not configured in General Settings.']);
        exit;
    }

    $filesDir = __DIR__ . DIRECTORY_SEPARATOR . 'audio' . DIRECTORY_SEPARATOR . 'files';
    if (!is_dir($filesDir) && !mkdir($filesDir, 0777, true) && !is_dir($filesDir)) {
        throw new RuntimeException('Could not create files directory.');
    }
    $archiveDir = $filesDir . DIRECTORY_SEPARATOR . 'archive';

    $newsblockSegments = $elementType === 'AI Content' ? parseNewsblockAudioSegments($text) : null;

    if ($newsblockSegments !== null) {
        $created = [];
        foreach ($newsblockSegments as $segment) {
            $safeField = sanitizeAudioFilePart($segment['field']);
            if ($safeField === '') {
                continue;
            }
            $targetFileName = $userStem . '-' . $safeField . '.mp3';
            $targetPath = $filesDir . DIRECTORY_SEPARATOR . $targetFileName;

            prepareAudioFileTargetForOverwrite($targetPath, $archiveDir);

            $speech = requestElevenLabsSpeech($apiKey, $voiceId, $segment['text'], $speed);
            writeAudioToFile($targetPath, $speech['body']);

            $created[] = [
                'field' => $segment['field'],
                'file_name' => $targetFileName,
                'relative_path' => 'audio/files/' . $targetFileName,
            ];
        }

        if ($created === []) {
            http_response_code(400);
            echo json_encode(['error' => 'Newsblock JSON has no fields with speakable text (except Format).']);
            exit;
        }

        echo json_encode([
            'success' => true,
            'newsblock' => true,
            'files' => $created,
            'file_name' => $created[0]['file_name'],
            'relative_path' => $created[0]['relative_path'],
        ]);
        exit;
    }

    $targetFileName = $userBasename;
    $targetPath = $filesDir . DIRECTORY_SEPARATOR . $targetFileName;

    prepareAudioFileTargetForOverwrite($targetPath, $archiveDir);

    $speech = requestElevenLabsSpeech($apiKey, $voiceId, $text, $speed);
    writeAudioToFile($targetPath, $speech['body']);

    echo json_encode([
        'success' => true,
        'file_name' => $targetFileName,
        'relative_path' => 'audio/files/' . $targetFileName,
    ]);
} catch (Throwable $e) {
    http_response_code(500);
    echo json_encode(['error' => 'ElevenLabs error: ' . $e->getMessage()]);
}
