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

if (!isset($_FILES['file']) || !is_array($_FILES['file'])) {
    http_response_code(400);
    echo json_encode(['error' => 'No file received.']);
    exit;
}

$file = $_FILES['file'];
if (($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
    http_response_code(400);
    echo json_encode(['error' => 'Upload failed.']);
    exit;
}

$allowedFolders = ['Files', 'Mods', 'News', 'AdHoc', 'Beds'];
$folder = isset($_POST['folder']) ? (string)$_POST['folder'] : 'Files';
if (!in_array($folder, $allowedFolders, true)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid upload folder.']);
    exit;
}

$originalName = (string)($file['name'] ?? '');
$extension = strtolower(pathinfo($originalName, PATHINFO_EXTENSION));
$allowedExtensions = ['mp3', 'wav', 'm4a', 'aac', 'ogg', 'flac'];
if (!in_array($extension, $allowedExtensions, true)) {
    http_response_code(400);
    echo json_encode(['error' => 'Only audio files are supported.']);
    exit;
}

$baseName = pathinfo($originalName, PATHINFO_FILENAME);
$sanitizedBaseName = preg_replace('/[^A-Za-z0-9._ -]+/', '_', $baseName);
$sanitizedBaseName = trim((string)$sanitizedBaseName);
if ($sanitizedBaseName === '') {
    $sanitizedBaseName = 'upload';
}

$targetDir = $folder === 'Files'
    ? __DIR__ . '/audio/files/'
    : __DIR__ . '/audio/' . $folder . '/';

if (!is_dir($targetDir) && !mkdir($targetDir, 0777, true) && !is_dir($targetDir)) {
    http_response_code(500);
    echo json_encode(['error' => 'Target directory could not be created.']);
    exit;
}

$targetName = $sanitizedBaseName . '.' . $extension;
$targetPath = $targetDir . $targetName;
$counter = 1;
while (file_exists($targetPath)) {
    $targetName = $sanitizedBaseName . '_' . $counter . '.' . $extension;
    $targetPath = $targetDir . $targetName;
    $counter++;
}

if (!move_uploaded_file($file['tmp_name'], $targetPath)) {
    http_response_code(500);
    echo json_encode(['error' => 'File could not be saved.']);
    exit;
}

$fileStem = pathinfo($targetName, PATHINFO_FILENAME);
$response = [
    'success' => true,
    'folder' => $folder,
    'file_name' => $fileStem,
    'display_name' => $fileStem,
];

if ($folder === 'Files') {
    $response['relative_path'] = 'files/' . $targetName;
} else {
    $response['relative_path'] = '';
}

echo json_encode($response);
