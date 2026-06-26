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
$action = $data['action'] ?? null;
$group = $data['group'] ?? null;
$value = isset($data['value']) ? trim((string)$data['value']) : null;
$oldValue = isset($data['old_value']) ? trim((string)$data['old_value']) : null;

if (!$action || !$group) {
    http_response_code(400);
    echo json_encode(['error' => 'action and group are required']);
    exit;
}

try {
    $pdo = getDbConnection();
    ensureBroadcastClockTables($pdo);

    if ($action === 'add') {
        if ($value === '') {
            http_response_code(400);
            echo json_encode(['error' => 'value is empty']);
            exit;
        }
        $stmt = $pdo->prepare("INSERT IGNORE INTO broadcast_options (group_name, value, is_default, sort_order) VALUES (:group, :value, 0, 0)");
        $stmt->execute([':group' => $group, ':value' => $value]);
    } elseif ($action === 'remove') {
        $stmt = $pdo->prepare("DELETE FROM broadcast_options WHERE group_name = :group AND value = :value");
        $stmt->execute([':group' => $group, ':value' => $value]);
    } elseif ($action === 'update') {
        if ($oldValue === null || $oldValue === '' || $value === '') {
            http_response_code(400);
            echo json_encode(['error' => 'old_value and value are required']);
            exit;
        }
        $stmt = $pdo->prepare("UPDATE broadcast_options SET value = :value WHERE group_name = :group AND value = :old_value");
        $stmt->execute([
            ':group' => $group,
            ':old_value' => $oldValue,
            ':value' => $value
        ]);
    } elseif ($action === 'setDefault') {
        $pdo->prepare("UPDATE broadcast_options SET is_default = 0 WHERE group_name = :group")
            ->execute([':group' => $group]);
        $pdo->prepare("UPDATE broadcast_options SET is_default = 1 WHERE group_name = :group AND value = :value")
            ->execute([':group' => $group, ':value' => $value]);
    } else {
        http_response_code(400);
        echo json_encode(['error' => 'Unknown action']);
        exit;
    }

    echo json_encode(['success' => true]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
