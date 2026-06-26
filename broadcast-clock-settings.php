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
require_once __DIR__ . '/nowplaying-lib.php';

$data = json_decode(file_get_contents('php://input'), true);
$action = $data['action'] ?? null;

function normalizeSettingSeconds($value, float $defaultValue): string {
    $number = (float)$value;
    if (!is_finite($number) || $number < 0) {
        $number = $defaultValue;
    }
    return rtrim(rtrim(number_format($number, 2, '.', ''), '0'), '.');
}

function normalizeSettingMinutes($value, int $defaultValue = 0): string {
    $number = (int)$value;
    if ($number < 0) {
        $number = $defaultValue;
    }
    return (string)min(1440, $number);
}

/** JSON map category => locked minutes for Music; only keys from broadcast_options/music_category */
function normalizeMusicPlayingLockByCategory($payload, PDO $pdo): string {
    $allowedStmt = $pdo->prepare("SELECT value FROM broadcast_options WHERE group_name = 'music_category' ORDER BY sort_order, value");
    $allowedStmt->execute();
    $allowedCats = array_map(static fn ($v) => trim((string)$v), $allowedStmt->fetchAll(PDO::FETCH_COLUMN) ?: []);
    $allowedSet = [];
    foreach ($allowedCats as $c) {
        if ($c !== '') {
            $allowedSet[$c] = true;
        }
    }

    $decoded = [];
    if (is_string($payload)) {
        $try = json_decode($payload, true);
        $decoded = is_array($try) ? $try : [];
    } elseif (is_array($payload)) {
        $decoded = $payload;
    }

    $normalized = [];
    foreach ($decoded as $key => $minutes) {
        $catKey = trim((string)$key);
        if ($catKey === '' || empty($allowedSet[$catKey])) {
            continue;
        }
        $normalized[$catKey] = normalizeSettingMinutes($minutes, 0);
    }

    foreach (array_keys($allowedSet) as $catFromOptions) {
        $ck = (string)$catFromOptions;
        if (!isset($normalized[$ck])) {
            $normalized[$ck] = normalizeSettingMinutes(0, 0);
        }
    }

    ksort($normalized);
    foreach ($normalized as $k => $strVal) {
        $normalized[$k] = normalizeSettingMinutes($strVal, 0);
    }

    $json = json_encode($normalized, JSON_UNESCAPED_UNICODE);
    return $json === false ? '{}' : $json;
}

function normalizeSettingText($value): string {
    return trim((string)($value ?? ''));
}

try {
    $pdo = getDbConnection();
    ensureBroadcastClockTables($pdo);

    if ($action !== 'save') {
        http_response_code(400);
        echo json_encode(['error' => 'Unknown action']);
        exit;
    }

    $musicLockJson = normalizeMusicPlayingLockByCategory($data['music_locked_from_playing_by_category'] ?? [], $pdo);

    $settings = [
        'station_name' => normalizeStationName((string)($data['station_name'] ?? '')),
        'crossfade_after_fast_ending_seconds' => normalizeSettingSeconds($data['crossfade_after_fast_ending_seconds'] ?? 1.5, 1.5),
        'broadcast_clock_start_before_totp_seconds' => normalizeSettingSeconds($data['broadcast_clock_start_before_totp_seconds'] ?? 3, 3),
        'totp_fade_length_seconds' => normalizeSettingSeconds($data['totp_fade_length_seconds'] ?? 10, 10),
        'totp_new_clock_start_after_fade_start_seconds' => normalizeSettingSeconds($data['totp_new_clock_start_after_fade_start_seconds'] ?? 4, 4),
        'music_locked_from_playing_by_category' => $musicLockJson,
        'jingles_locked_from_playing_minutes' => normalizeSettingMinutes($data['jingles_locked_from_playing_minutes'] ?? 0),
        'chatgpt_model' => normalizeSettingText($data['chatgpt_model'] ?? 'gpt-5-mini'),
        'chatgpt_key' => normalizeSettingText($data['chatgpt_key'] ?? ''),
        'deepseek_model' => normalizeSettingText($data['deepseek_model'] ?? 'deepseek-chat'),
        'deepseek_key' => normalizeSettingText($data['deepseek_key'] ?? ''),
        'elevenlabs_key' => normalizeSettingText($data['elevenlabs_key'] ?? ''),
        'full_power_when_automatic_broadcast' => !empty($data['full_power_when_automatic_broadcast']) ? '1' : '0',
        'music_logging_enabled' => !empty($data['music_logging_enabled']) ? '1' : '0',
        'mic_mix_minus_local_monitor' => array_key_exists('mic_mix_minus_local_monitor', $data)
            ? (!empty($data['mic_mix_minus_local_monitor']) ? '1' : '0')
            : '1',
        'browser_local_monitor_muted' => !empty($data['browser_local_monitor_muted']) ? '1' : '0',
        'mic_echo_cancellation' => !empty($data['mic_echo_cancellation']) ? '1' : '0',
        'create_ai_content_enabled' => !empty($data['create_ai_content_enabled']) ? '1' : '0',
    ];

    $stmt = $pdo->prepare("
        INSERT INTO settings (setting_key, setting_value)
        VALUES (:setting_key, :setting_value)
        ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)
    ");

    foreach ($settings as $key => $value) {
        $stmt->execute([
            ':setting_key' => $key,
            ':setting_value' => $value,
        ]);
    }

    echo json_encode(['success' => true, 'settings' => $settings]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
