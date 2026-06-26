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

function normalizeNowPlayingTitle(string $value): string {
    $value = trim($value);
    $value = preg_replace('/\.mp3$/i', '', $value);
    $value = preg_replace('/[\r\n\x00]/', '', $value);
    return $value;
}

function normalizeStationName(string $value): string {
    $value = trim($value);
    $value = preg_replace('/[\r\n\x00]/', '', $value);
    return $value;
}

function readNowPlayingSettings(PDO $pdo): array {
    ensureBroadcastClockTables($pdo);
    $stmt = $pdo->prepare("
        SELECT setting_key, setting_value
        FROM settings
        WHERE setting_key IN ('now_playing_title', 'station_name')
    ");
    $stmt->execute();
    $rows = $stmt->fetchAll(PDO::FETCH_KEY_PAIR) ?: [];

    return [
        'now_playing_title' => normalizeNowPlayingTitle((string)($rows['now_playing_title'] ?? '')),
        'station_name' => normalizeStationName((string)($rows['station_name'] ?? '')),
    ];
}

function resolveNowPlayingDisplayText(array $settings): string {
    $title = normalizeNowPlayingTitle((string)($settings['now_playing_title'] ?? ''));
    if ($title !== '') {
        return $title;
    }
    return normalizeStationName((string)($settings['station_name'] ?? ''));
}

function sendNowPlayingPlainResponse(string $text): void {
    header('Content-Type: text/plain; charset=utf-8');
    header('Cache-Control: no-store, no-cache, must-revalidate, max-age=0');
    header('Cache-Control: post-check=0, pre-check=0', false);
    header('Pragma: no-cache');
    header('Expires: 0');
    echo $text;
}

function upsertSetting(PDO $pdo, string $key, string $value): void {
    $stmt = $pdo->prepare("
        INSERT INTO settings (setting_key, setting_value)
        VALUES (:setting_key, :setting_value)
        ON DUPLICATE KEY UPDATE setting_value = VALUES(setting_value)
    ");
    $stmt->execute([
        ':setting_key' => $key,
        ':setting_value' => $value,
    ]);
}
