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

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    echo json_encode(['error' => 'POST only.']);
    exit;
}

$data = json_decode(file_get_contents('php://input'), true) ?: [];
$relativePath = str_replace('\\', '/', trim((string)($data['relative_path'] ?? '')));
$folder = trim((string)($data['folder'] ?? ''));
$fileName = trim((string)($data['file_name'] ?? ''));

$allowedFlatFolders = ['Mods', 'News', 'AdHoc', 'Beds'];
$allowedExtensions = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];

function resolveAudioFileByStem(string $dir, string $stem, array $extensions): ?string {
    foreach ($extensions as $extension) {
        $candidate = $dir . DIRECTORY_SEPARATOR . $stem . '.' . $extension;
        if (is_file($candidate)) {
            return $candidate;
        }
    }
    return null;
}

if ($relativePath !== '') {
    $prefix = 'files/';
    if (strpos($relativePath, $prefix) !== 0) {
        http_response_code(400);
        echo json_encode(['error' => 'Only files under audio/files can be deleted by path.']);
        exit;
    }

    $relativeFile = substr($relativePath, strlen($prefix));
    if ($relativeFile === '' || strpos($relativeFile, '..') !== false) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid file path.']);
        exit;
    }

    $baseDir = realpath(__DIR__ . '/audio/files');
    if ($baseDir === false) {
        http_response_code(500);
        echo json_encode(['error' => 'Base directory not found.']);
        exit;
    }

    $targetPath = realpath($baseDir . DIRECTORY_SEPARATOR . str_replace('/', DIRECTORY_SEPARATOR, $relativeFile));
    if ($targetPath === false || !is_file($targetPath)) {
        http_response_code(404);
        echo json_encode(['error' => 'File not found.']);
        exit;
    }

    if (strpos($targetPath, $baseDir) !== 0) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid target path.']);
        exit;
    }
} elseif ($folder !== '' && $fileName !== '') {
    if (!in_array($folder, $allowedFlatFolders, true)) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid folder for delete.']);
        exit;
    }

    $fileStem = preg_replace('/\.[A-Za-z0-9]+$/', '', $fileName);
    if ($fileStem === '' || strpos($fileStem, '..') !== false || preg_match('/[\\\\\\/]/', $fileStem)) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid file name.']);
        exit;
    }

    $baseDir = realpath(__DIR__ . '/audio/' . $folder);
    if ($baseDir === false) {
        http_response_code(404);
        echo json_encode(['error' => 'Folder not found.']);
        exit;
    }

    $targetPath = resolveAudioFileByStem($baseDir, $fileStem, $allowedExtensions);
    if ($targetPath === null) {
        http_response_code(404);
        echo json_encode(['error' => 'File not found.']);
        exit;
    }

    if (strpos($targetPath, $baseDir) !== 0) {
        http_response_code(400);
        echo json_encode(['error' => 'Invalid target path.']);
        exit;
    }
} else {
    http_response_code(400);
    echo json_encode(['error' => 'relative_path or folder + file_name is required.']);
    exit;
}

if (!unlink($targetPath)) {
    http_response_code(500);
    echo json_encode(['error' => 'File could not be deleted.']);
    exit;
}

echo json_encode(['success' => true]);
