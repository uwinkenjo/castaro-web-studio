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
$action = strtolower(trim((string)($data['action'] ?? 'mark')));
$fileName = trim((string)($data['fileName'] ?? ''));
$selection = strtolower(trim((string)($data['selection'] ?? 'music'))) === 'jingles' ? 'jingles' : 'music';

try {
    $pdo = getDbConnection();
    ensureAudioTable($pdo, 'music');
    ensureAudioTable($pdo, 'jingles');

    if ($action === 'clear_all') {
        $pdo->exec("UPDATE music SET last_played = NULL");
        $pdo->exec("UPDATE jingles SET last_played = NULL");
        echo json_encode(['success' => true]);
        exit;
    }

    if ($fileName === '') {
        http_response_code(400);
        echo json_encode(['error' => 'fileName is required']);
        exit;
    }

    ensureAudioTable($pdo, $selection);
    $stmt = $pdo->prepare("UPDATE {$selection} SET last_played = NOW() WHERE file_name = :file_name");
    $stmt->execute([':file_name' => $fileName]);

    echo json_encode(['success' => true]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
