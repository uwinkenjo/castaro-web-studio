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
header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
header('Pragma: no-cache');
header('Expires: 0');

$folder = isset($_GET['folder']) ? (string)$_GET['folder'] : 'Music';
$allowedFolders = ['Music', 'Jingles', 'Mods', 'News', 'AdHoc', 'Beds', 'Files'];
if (!in_array($folder, $allowedFolders, true)) {
    $folder = 'Music';
}

function collectMp3FilesRecursively(string $baseDir, string $relativePrefix = ''): array {
    $result = [];
    $items = scandir($baseDir);
    if ($items === false) {
        return $result;
    }

    foreach ($items as $item) {
        if ($item === '.' || $item === '..') {
            continue;
        }

        $fullPath = $baseDir . $item;
        $relativePath = $relativePrefix === '' ? $item : $relativePrefix . '/' . $item;

        if (is_dir($fullPath)) {
            $result = array_merge($result, collectMp3FilesRecursively($fullPath . DIRECTORY_SEPARATOR, $relativePath));
            continue;
        }

        if (!is_file($fullPath)) {
            continue;
        }

        if (strtolower(pathinfo($item, PATHINFO_EXTENSION)) !== 'mp3') {
            continue;
        }

        $relativeWithoutExtension = preg_replace('/\.mp3$/i', '', str_replace('\\', '/', $relativePath));
        $result[] = [
            'file_name' => pathinfo($item, PATHINFO_FILENAME),
            'display_name' => $relativeWithoutExtension,
            'relative_path' => 'files/' . $relativeWithoutExtension . '.mp3'
        ];
    }

    return $result;
}

$audioDir = $folder === 'Files'
    ? __DIR__ . '/audio/files/'
    : __DIR__ . '/audio/' . $folder . '/';

if (!is_dir($audioDir)) {
    echo json_encode(['error' => "Directory does not exist: $audioDir"]);
    exit;
}

if ($folder === 'Files') {
    $files = collectMp3FilesRecursively($audioDir);
    usort($files, static function ($left, $right) {
        return strcmp($left['display_name'], $right['display_name']);
    });
    echo json_encode($files);
    exit;
}

$items = scandir($audioDir);
if ($items === false) {
    echo json_encode(['error' => "Could not scan directory: $audioDir"]);
    exit;
}

$files = [];
$debugItems = [];

foreach ($items as $item) {
    if ($item === '.' || $item === '..') {
        continue;
    }

    $fullPath = $audioDir . $item;
    $debugItems[] = [
        'name' => $item,
        'is_file' => is_file($fullPath),
        'is_dir' => is_dir($fullPath),
        'extension' => strtolower(pathinfo($item, PATHINFO_EXTENSION))
    ];

    if (!is_file($fullPath)) {
        continue;
    }

    if (strtolower(pathinfo($item, PATHINFO_EXTENSION)) === 'mp3') {
        $files[] = pathinfo($item, PATHINFO_FILENAME);
    }
}

if (isset($_GET['debug']) && count($files) === 0 && count($debugItems) > 0) {
    echo json_encode(['error' => 'No MP3 files found', 'debug' => $debugItems, 'files' => $files]);
    exit;
}

sort($files);
echo json_encode($files);
?>
