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

function ensureBroadcastDefaults(PDO $pdo) {
    $defaults = [
        'music_speed' => ['Standard', 'slow', 'medium', 'fast'],
        'music_type' => ['Standard', 'Rock', 'Pop', 'Disco', 'R&B'],
        'music_category' => ['Standard', 'Light Rotation', 'Heavy Rotation'],
        'jingles_speed' => ['Standard', 'slow', 'medium', 'fast'],
        'jingles_type' => ['Standard', 'Rock', 'Pop', 'Disco', 'R&B'],
        'clock_element' => ['Jingle', 'Music', 'Content', 'AI Content', 'File', 'Combination Element'],
        'clock_hour' => array_map(fn($h) => str_pad((string)$h, 2, '0', STR_PAD_LEFT), range(0, 23)),
        'clock_type' => ['Standard', 'Individual']
    ];

    foreach ($defaults as $group => $values) {
        $stmt = $pdo->prepare("SELECT value FROM broadcast_options WHERE group_name = :group");
        $stmt->execute([':group' => $group]);
        $existing = $stmt->fetchAll(PDO::FETCH_COLUMN);
        $existingMap = array_flip($existing);
        $order = 0;
        foreach ($values as $value) {
            if (!isset($existingMap[$value])) {
                $isDefault = ($value === 'Standard' && in_array($group, ['music_speed','music_type','music_category','jingles_speed','jingles_type'], true)) ? 1 : 0;
                $insert = $pdo->prepare("INSERT INTO broadcast_options (group_name, value, is_default, sort_order) VALUES (:group, :value, :is_default, :sort_order)");
                $insert->execute([
                    ':group' => $group,
                    ':value' => $value,
                    ':is_default' => $isDefault,
                    ':sort_order' => $order
                ]);
            }
            $order++;
        }
    }
}

try {
    $pdo = getDbConnection();
    ensureBroadcastClockTables($pdo);
    ensureBroadcastDefaults($pdo);

    $clockId = isset($_GET['clock_id']) ? (int)$_GET['clock_id'] : null;

    $optionsStmt = $pdo->query("SELECT id, group_name, value, is_default FROM broadcast_options ORDER BY group_name, sort_order, value");
    $options = $optionsStmt->fetchAll();

    $settingsStmt = $pdo->query("SELECT setting_key, setting_value FROM settings");
    $settingsRows = $settingsStmt ? $settingsStmt->fetchAll() : [];
    $settings = [];
    foreach ($settingsRows as $row) {
        $settings[$row['setting_key']] = $row['setting_value'];
    }

    $clocksStmt = $pdo->query("SELECT id, name, hour, type, date, is_standard, jingle_between_music, start_at_totp, locked_from_playing_minutes, locked_from_rotation_minutes, jingles_locked_from_playing_seconds FROM broadcast_clocks ORDER BY is_standard DESC, name ASC");
    $clocks = $clocksStmt->fetchAll();

    $items = [];
    if ($clockId) {
        $itemsStmt = $pdo->prepare("SELECT * FROM broadcast_clock_items WHERE clock_id = :clock_id ORDER BY minute ASC, sort_order ASC");
        $itemsStmt->execute([':clock_id' => $clockId]);
        $items = $itemsStmt->fetchAll();
    }

    echo json_encode([
        'options' => $options,
        'settings' => $settings,
        'clocks' => $clocks,
        'items' => $items
    ]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
