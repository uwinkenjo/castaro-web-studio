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

if (!isset($data['musicFiles']) || !is_array($data['musicFiles'])) {
    http_response_code(400);
    echo json_encode(['error' => 'musicFiles array is required']);
    exit;
}

$musicFiles = $data['musicFiles'];
$selection = $data['selection'] ?? 'Music';
$tableName = strtolower((string)$selection) === 'jingles' ? 'jingles' : 'music';

try {
    $pdo = getDbConnection();
    ensureAudioTable($pdo, $tableName);

    if (count($musicFiles) === 0) {
        $deletedCount = $pdo->exec("DELETE FROM {$tableName}");
    } else {
        $placeholders = implode(',', array_fill(0, count($musicFiles), '?'));
        $stmt = $pdo->prepare("DELETE FROM {$tableName} WHERE file_name NOT IN ($placeholders)");
        $stmt->execute($musicFiles);
        $deletedCount = $stmt->rowCount();
    }

    echo json_encode(['deleted' => $deletedCount]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
?>

