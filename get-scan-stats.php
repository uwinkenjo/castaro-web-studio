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

function getSelectionTarget(): array {
    $selection = $_GET['selection'] ?? 'Music';
    if (strtolower($selection) === 'jingles') {
        return ['folder' => 'Jingles', 'table' => 'jingles'];
    }
    return ['folder' => 'Music', 'table' => 'music'];
}

$target = getSelectionTarget();
$audioDir = __DIR__ . '/audio/' . $target['folder'] . '/';
$audioFiles = [];

// Read all MP3 files from the selected folder
if (is_dir($audioDir)) {
    $items = scandir($audioDir);
    foreach ($items as $item) {
        if ($item !== '.' && $item !== '..' && is_file($audioDir . $item)) {
            $extension = strtolower(pathinfo($item, PATHINFO_EXTENSION));
            if ($extension === 'mp3') {
                $fileName = pathinfo($item, PATHINFO_FILENAME);
                $audioFiles[] = $fileName;
            }
        }
    }
}

try {
    $pdo = getDbConnection();
    ensureAudioTable($pdo, $target['table']);

    $stmt = $pdo->query("SELECT file_name FROM {$target['table']}");
    $dbFiles = $stmt->fetchAll(PDO::FETCH_COLUMN, 0);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
    exit;
}

$notScanned = 0;
$deleted = 0;

foreach ($audioFiles as $audioFile) {
    if (!in_array($audioFile, $dbFiles, true)) {
        $notScanned++;
    }
}

foreach ($dbFiles as $dbFile) {
    if (!in_array($dbFile, $audioFiles, true)) {
        $deleted++;
    }
}

echo json_encode([
    'notScanned' => $notScanned,
    'deleted' => $deleted,
    'totalMusic' => count($audioFiles),
    'totalScanned' => count($dbFiles)
]);
?>

