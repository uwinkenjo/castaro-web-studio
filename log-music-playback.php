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

$data = json_decode(file_get_contents('php://input'), true) ?: [];
$fileName = trim((string)($data['fileName'] ?? ''));
$fileName = preg_replace('/\.mp3$/i', '', $fileName);
$fileName = preg_replace('/[\r\n\x00]/', '', $fileName);

if ($fileName === '') {
    http_response_code(400);
    echo json_encode(['success' => false, 'error' => 'fileName required']);
    exit;
}

try {
    $pdo = getDbConnection();
    ensureBroadcastClockTables($pdo);
    $stmt = $pdo->prepare("SELECT setting_value FROM settings WHERE setting_key = 'music_logging_enabled' LIMIT 1");
    $stmt->execute();
    $loggingEnabled = trim((string)($stmt->fetchColumn() ?: ''));
    if ($loggingEnabled !== '1') {
        echo json_encode(['success' => true, 'skipped' => true]);
        exit;
    }
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Could not read settings']);
    exit;
}

$dir = __DIR__ . DIRECTORY_SEPARATOR . 'logs';
if (!is_dir($dir) && !mkdir($dir, 0777, true) && !is_dir($dir)) {
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Could not create logs directory']);
    exit;
}

$dt = new DateTime();
$timestamp = $dt->format('Y-m-d H:i:s');
$basename = $dt->format('Y-m-d') . '_music.log';
$path = $dir . DIRECTORY_SEPARATOR . $basename;
$line = "{$timestamp} {$fileName}\n";

if (file_put_contents($path, $line, FILE_APPEND | LOCK_EX) === false) {
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Could not write log']);
    exit;
}

echo json_encode(['success' => true]);
