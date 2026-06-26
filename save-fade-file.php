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

if (!isset($data['fileName'])) {
    http_response_code(400);
    echo json_encode(['error' => 'fileName is required']);
    exit;
}

$fileName = trim((string)$data['fileName']);
if ($fileName === '') {
    http_response_code(400);
    echo json_encode(['error' => 'fileName is empty']);
    exit;
}
function normalizeDbValue($value) {
    if ($value === null || $value === '' || $value === 'null') {
        return -60.0;
    }
    if (!is_numeric($value)) {
        return -60.0;
    }
    return (float)$value;
}

function normalizeIndicatorResult($value) {
    $normalized = strtolower(trim((string)$value));
    return in_array($normalized, ['fast', 'slow', 'slowfadeout', 'abrupt'], true) ? $normalized : null;
}

$dbValues = [];
for ($i = 10; $i >= 0; $i--) {
    $key = 'db' . $i;
    $dbValues[$key] = normalizeDbValue($data[$key] ?? null);
}
$fade = isset($data['fade']) ? strtolower((string)$data['fade']) : null;
if (!in_array($fade, ['fast', 'slow', 'slowfadeout', 'abrupt'], true)) {
    $fade = null;
}
$indicatorColumns = [
    'spectral_flux_result',
    'transient_result',
    'silence_hysteresis_result',
    'high_frequency_result',
    'beat_confidence_result',
    'vocal_end_result',
    'slow_fade_out_result',
];

$selection = $data['selection'] ?? 'Music';
$tableName = strtolower((string)$selection) === 'jingles' ? 'jingles' : 'music';

try {
    $pdo = getDbConnection();
    ensureAudioTable($pdo, $tableName);

    $columns = ['file_name'];
    $placeholders = [':file_name'];
    $updates = [];
    $params = [':file_name' => $fileName];

    foreach ($dbValues as $key => $value) {
        $column = 'db_' . substr($key, 2);
        $columns[] = $column;
        $placeholder = ':' . $column;
        $placeholders[] = $placeholder;
        $updates[] = $column . ' = VALUES(' . $column . ')';
        $params[$placeholder] = $value;
    }

    $columns[] = 'fade';
    $placeholders[] = ':fade';
    $updates[] = 'fade = VALUES(fade)';
    $params[':fade'] = $fade;

    foreach ($indicatorColumns as $column) {
        $columns[] = $column;
        $placeholders[] = ':' . $column;
        $updates[] = $column . ' = VALUES(' . $column . ')';
        $params[':' . $column] = normalizeIndicatorResult($data[$column] ?? null);
    }

    $sql = "INSERT INTO {$tableName} (" . implode(', ', $columns) . ")
            VALUES (" . implode(', ', $placeholders) . ")
            ON DUPLICATE KEY UPDATE " . implode(', ', $updates);
    $stmt = $pdo->prepare($sql);
    $stmt->execute($params);

    echo json_encode(['success' => true, 'file' => $fileName]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
?>
