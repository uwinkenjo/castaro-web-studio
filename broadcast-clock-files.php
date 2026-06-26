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

$audioRoot = __DIR__ . DIRECTORY_SEPARATOR . 'audio' . DIRECTORY_SEPARATOR . 'files';
$result = [];

if (!is_dir($audioRoot)) {
    echo json_encode(['files' => []]);
    exit;
}

$iterator = new RecursiveIteratorIterator(
    new RecursiveDirectoryIterator($audioRoot, FilesystemIterator::SKIP_DOTS)
);

foreach ($iterator as $file) {
    if (!$file->isFile()) {
        continue;
    }
    if (strtolower($file->getExtension()) !== 'mp3') {
        continue;
    }

    $fullPath = $file->getPathname();
    $relativePath = str_replace($audioRoot . DIRECTORY_SEPARATOR, '', $fullPath);
    $relativePath = str_replace('\\', '/', $relativePath);
    $result[] = $relativePath;
}

sort($result, SORT_NATURAL | SORT_FLAG_CASE);

echo json_encode(['files' => $result]);
