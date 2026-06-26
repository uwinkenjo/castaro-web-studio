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

$data = json_decode(file_get_contents('php://input'), true) ?: [];
$channel = $data['channel'] ?? '';
$levelRaw = strtoupper(trim((string)($data['level'] ?? 'INFO')));
$level = preg_replace('/[^A-Z0-9_-]/', '', $levelRaw);
if ($level === '') {
    $level = 'INFO';
}
$message = trim((string)($data['message'] ?? ''));

if ($message === '') {
    http_response_code(400);
    echo json_encode(['success' => false, 'error' => 'message required']);
    exit;
}

$fileKey = ($channel === 'content-element') ? 'content-element' : 'ai-content';

$dir = __DIR__ . DIRECTORY_SEPARATOR . 'logs';
if (!is_dir($dir) && !mkdir($dir, 0777, true) && !is_dir($dir)) {
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Could not create logs directory']);
    exit;
}

$basename = ($fileKey === 'content-element') ? 'content-element.log' : 'ai-content.log';
$path = $dir . DIRECTORY_SEPARATOR . $basename;

$dt = new DateTime();
$micro = sprintf('%06d', (int)($dt->format('u')));
$timestamp = $dt->format('Y-m-d H:i:s') . '.' . $micro;
$line = "[{$timestamp}] [{$level}] {$message}\n";

if (file_put_contents($path, $line, FILE_APPEND | LOCK_EX) === false) {
    http_response_code(500);
    echo json_encode(['success' => false, 'error' => 'Could not write log']);
    exit;
}

echo json_encode(['success' => true]);
