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

function normalizeSelection(string $selection): string {
    return strtolower($selection) === 'jingles' ? 'jingles' : 'music';
}

function defaultValue($value): string {
    $trimmed = trim((string)$value);
    return $trimmed !== '' ? $trimmed : 'Standard';
}

try {
    $pdo = getDbConnection();

    if ($_SERVER['REQUEST_METHOD'] === 'GET') {
        $selection = normalizeSelection((string)($_GET['selection'] ?? 'music'));
        $fileName = trim((string)($_GET['file_name'] ?? ''));
        if ($fileName === '') {
            http_response_code(400);
            echo json_encode(['error' => 'file_name is required']);
            exit;
        }

        ensureAudioTable($pdo, $selection);

        $columns = $selection === 'music'
            ? 'fade, music_speed, music_type, music_category, spectral_flux_result'
            : 'fade, jingles_speed, jingles_type, spectral_flux_result';
        $stmt = $pdo->prepare("SELECT {$columns} FROM {$selection} WHERE file_name = :file_name LIMIT 1");
        $stmt->execute([':file_name' => $fileName]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC) ?: [];

        $payload = [
            'fade' => defaultValue($row['fade'] ?? 'fast'),
            'spectral_flux_result' => $row['spectral_flux_result'] ?? null,
        ];

        if ($selection === 'music') {
            $payload['music_speed'] = defaultValue($row['music_speed'] ?? 'Standard');
            $payload['music_type'] = defaultValue($row['music_type'] ?? 'Standard');
            $payload['music_category'] = defaultValue($row['music_category'] ?? 'Standard');
        } else {
            $payload['jingles_speed'] = defaultValue($row['jingles_speed'] ?? 'Standard');
            $payload['jingles_type'] = defaultValue($row['jingles_type'] ?? 'Standard');
        }

        echo json_encode($payload);
        exit;
    }

    $data = json_decode(file_get_contents('php://input'), true);
    $selection = normalizeSelection((string)($data['selection'] ?? 'music'));
    $fileName = trim((string)($data['file_name'] ?? ''));
    if ($fileName === '') {
        http_response_code(400);
        echo json_encode(['error' => 'file_name is required']);
        exit;
    }

    ensureAudioTable($pdo, $selection);

    $fade = strtolower(trim((string)($data['fade'] ?? 'fast')));
    if (!in_array($fade, ['fast', 'slow', 'slowfadeout', 'abrupt'], true)) {
        $fade = 'fast';
    }

    $columns = ['file_name', 'fade', 'spectral_flux_result'];
    $params = [
        ':file_name' => $fileName,
        ':fade' => $fade,
        ':spectral_flux_result' => '-',
    ];
    $updates = [
        'fade = VALUES(fade)',
        'spectral_flux_result = VALUES(spectral_flux_result)',
    ];

    if ($selection === 'music') {
        $columns[] = 'music_speed';
        $columns[] = 'music_type';
        $columns[] = 'music_category';
        $params[':music_speed'] = defaultValue($data['music_speed'] ?? 'Standard');
        $params[':music_type'] = defaultValue($data['music_type'] ?? 'Standard');
        $params[':music_category'] = defaultValue($data['music_category'] ?? 'Standard');
        $updates[] = 'music_speed = VALUES(music_speed)';
        $updates[] = 'music_type = VALUES(music_type)';
        $updates[] = 'music_category = VALUES(music_category)';
        $placeholders = [':file_name', ':fade', ':spectral_flux_result', ':music_speed', ':music_type', ':music_category'];
    } else {
        $columns[] = 'jingles_speed';
        $columns[] = 'jingles_type';
        $params[':jingles_speed'] = defaultValue($data['jingles_speed'] ?? 'Standard');
        $params[':jingles_type'] = defaultValue($data['jingles_type'] ?? 'Standard');
        $updates[] = 'jingles_speed = VALUES(jingles_speed)';
        $updates[] = 'jingles_type = VALUES(jingles_type)';
        $placeholders = [':file_name', ':fade', ':spectral_flux_result', ':jingles_speed', ':jingles_type'];
    }

    $sql = "INSERT INTO {$selection} (" . implode(', ', $columns) . ")
        VALUES (" . implode(', ', $placeholders) . ")
        ON DUPLICATE KEY UPDATE " . implode(', ', $updates);
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);

    echo json_encode(['success' => true]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
