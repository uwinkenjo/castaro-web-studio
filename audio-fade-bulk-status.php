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

try {
    if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
        http_response_code(405);
        echo json_encode(['error' => 'Method not allowed']);
        exit;
    }

    $selection = normalizeSelection((string)($_GET['selection'] ?? 'music'));
    $pdo = getDbConnection();
    ensureAudioTable($pdo, $selection);

    $stmt = $pdo->query("SELECT file_name, fade, spectral_flux_result FROM {$selection}");
    $rows = $stmt->fetchAll(PDO::FETCH_ASSOC) ?: [];

    $items = [];
    foreach ($rows as $row) {
        $items[] = [
            'file_name' => (string)($row['file_name'] ?? ''),
            'fade' => $row['fade'] ?? null,
            'spectral_flux_result' => $row['spectral_flux_result'] ?? null,
        ];
    }

    echo json_encode(['items' => $items]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
