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

function findClockNameConflict(PDO $pdo, string $name): ?array {
    $stmt = $pdo->prepare("SELECT id, name FROM broadcast_clocks WHERE name = :name LIMIT 1");
    $stmt->execute([':name' => $name]);
    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}

function findClockContentConflict(PDO $pdo, string $hour, ?string $date): ?array {
    if ($date !== null) {
        $stmt = $pdo->prepare("
            SELECT bc.id, bc.name
            FROM broadcast_clocks bc
            INNER JOIN broadcast_clock_items bci ON bci.clock_id = bc.id
            WHERE bc.hour = :hour
              AND bc.date = :date
            LIMIT 1
        ");
        $stmt->execute([
            ':hour' => $hour,
            ':date' => $date
        ]);
    } else {
        $stmt = $pdo->prepare("
            SELECT bc.id, bc.name
            FROM broadcast_clocks bc
            INNER JOIN broadcast_clock_items bci ON bci.clock_id = bc.id
            WHERE bc.hour = :hour
              AND bc.date IS NULL
            LIMIT 1
        ");
        $stmt->execute([':hour' => $hour]);
    }

    $row = $stmt->fetch(PDO::FETCH_ASSOC);
    return $row ?: null;
}

function insertBroadcastClockItemsFromPayload(PDO $pdo, int $clockId, array $items): void {
    $insert = $pdo->prepare("INSERT INTO broadcast_clock_items (
        clock_id, minute, item_name, element_type, file_path, music_speed, music_type, music_category,
        jingles_speed, jingles_type, ai_prompt, ai_prompt_result, ai_prompt_provider, content_script, output_filename, voice_id, tts_speed,
        ai_scrape_url_1, ai_scrape_text_1, ai_scrape_url_2, ai_scrape_text_2, ai_scrape_url_3, ai_scrape_text_3,
        content_prev_source, content_prev_name,
        content_prev_bed, content_prev_start_sec, content_current_folder,
        content_current_name, content_next_source, content_next_name, combination_config,
        create_ai_content_automatically, sort_order
    ) VALUES (
        :clock_id, :minute, :item_name, :element_type, :file_path, :music_speed, :music_type, :music_category,
        :jingles_speed, :jingles_type, :ai_prompt, :ai_prompt_result, :ai_prompt_provider, :content_script, :output_filename, :voice_id, :tts_speed,
        :ai_scrape_url_1, :ai_scrape_text_1, :ai_scrape_url_2, :ai_scrape_text_2, :ai_scrape_url_3, :ai_scrape_text_3,
        :content_prev_source, :content_prev_name,
        :content_prev_bed, :content_prev_start_sec, :content_current_folder,
        :content_current_name, :content_next_source, :content_next_name, :combination_config,
        :create_ai_content_automatically, :sort_order
    )");

    $ttsSpeedMap = ['0.7' => 0.7, '0.8' => 0.8, '1.0' => 1.0, '1.1' => 1.1, '1.2' => 1.2];
    $order = 0;
    foreach ($items as $item) {
        if (!is_array($item)) {
            throw new InvalidArgumentException('Each clock item must be an object.');
        }
        $minute = (int)($item['minute'] ?? 0);
        if ($minute < 0 || $minute > 59) {
            throw new InvalidArgumentException('Each clock item minute must be between 0 and 59.');
        }
        $ttsKey = number_format((float)($item['tts_speed'] ?? 1), 1, '.', '');
        $ttsSpeed = $ttsSpeedMap[$ttsKey] ?? 1.0;
        $autoAiFlag = false;
        if (isset($item['create_ai_content_automatically'])) {
            $v = $item['create_ai_content_automatically'];
            $autoAiFlag = $v === true || $v === 1 || $v === '1' || $v === 'true';
        }
        $combinationConfig = $item['combination_config'] ?? null;
        if (is_array($combinationConfig) || is_object($combinationConfig)) {
            $combinationConfig = json_encode($combinationConfig, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
        }
        $insert->execute([
            ':clock_id' => $clockId,
            ':minute' => $minute,
            ':item_name' => $item['item_name'] ?? null,
            ':element_type' => $item['element_type'] ?? 'Music',
            ':file_path' => $item['file_path'] ?? null,
            ':music_speed' => $item['music_speed'] ?? null,
            ':music_type' => $item['music_type'] ?? null,
            ':music_category' => $item['music_category'] ?? null,
            ':jingles_speed' => $item['jingles_speed'] ?? null,
            ':jingles_type' => $item['jingles_type'] ?? null,
            ':ai_prompt' => $item['ai_prompt'] ?? null,
            ':ai_prompt_result' => $item['ai_prompt_result'] ?? null,
            ':ai_prompt_provider' => (($item['ai_prompt_provider'] ?? '') === 'deepseek') ? 'deepseek' : 'chatgpt',
            ':content_script' => $item['content_script'] ?? null,
            ':output_filename' => $item['output_filename'] ?? null,
            ':voice_id' => $item['voice_id'] ?? null,
            ':tts_speed' => $ttsSpeed,
            ':ai_scrape_url_1' => $item['ai_scrape_url_1'] ?? null,
            ':ai_scrape_text_1' => $item['ai_scrape_text_1'] ?? null,
            ':ai_scrape_url_2' => $item['ai_scrape_url_2'] ?? null,
            ':ai_scrape_text_2' => $item['ai_scrape_text_2'] ?? null,
            ':ai_scrape_url_3' => $item['ai_scrape_url_3'] ?? null,
            ':ai_scrape_text_3' => $item['ai_scrape_text_3'] ?? null,
            ':content_prev_source' => $item['content_prev_source'] ?? null,
            ':content_prev_name' => $item['content_prev_name'] ?? null,
            ':content_prev_bed' => $item['content_prev_bed'] ?? null,
            ':content_prev_start_sec' => $item['content_prev_start_sec'] ?? null,
            ':content_current_folder' => $item['content_current_folder'] ?? null,
            ':content_current_name' => $item['content_current_name'] ?? null,
            ':content_next_source' => $item['content_next_source'] ?? null,
            ':content_next_name' => $item['content_next_name'] ?? null,
            ':combination_config' => $combinationConfig,
            ':create_ai_content_automatically' => $autoAiFlag ? 1 : 0,
            ':sort_order' => $order
        ]);
        $order++;
    }
}

try {
    $pdo = getDbConnection();
    ensureBroadcastClockTables($pdo);

    if ($action === 'save') {
        $id = isset($data['id']) ? (int)$data['id'] : 0;
        $name = trim((string)($data['name'] ?? ''));
        $hour = trim((string)($data['hour'] ?? '01'));
        $type = trim((string)($data['type'] ?? 'Individual'));
        $date = isset($data['date']) && $data['date'] !== '' ? $data['date'] : null;
        $isStandard = !empty($data['is_standard']) ? 1 : 0;
        $jingleBetweenMusic = !empty($data['jingle_between_music']) ? 1 : 0;
        $startAtTotp = !empty($data['start_at_totp']) ? 1 : 0;
        $createAiContentBeforeMinutes = null;
        $lockedFromPlayingMinutes = max(0, min(1440, (int)($data['locked_from_playing_minutes'] ?? 0)));
        $lockedFromRotationMinutes = max(0, min(1440, (int)($data['locked_from_rotation_minutes'] ?? 0)));
        $jinglesLockedFromPlayingSeconds = max(0, min(1440, (int)($data['jingles_locked_from_playing_seconds'] ?? 0)));

        if ($name === '') {
            http_response_code(400);
            echo json_encode(['error' => 'name is required']);
            exit;
        }

        if (!$isStandard) {
            if ($date !== null) {
                $conflictStmt = $pdo->prepare("
                    SELECT id, name
                    FROM broadcast_clocks
                    WHERE is_standard = 0
                      AND hour = :hour
                      AND date = :date
                      AND (:id = 0 OR id <> :id)
                    LIMIT 1
                ");
                $conflictStmt->execute([
                    ':hour' => $hour,
                    ':date' => $date,
                    ':id' => $id
                ]);
            } else {
                $conflictStmt = $pdo->prepare("
                    SELECT id, name
                    FROM broadcast_clocks
                    WHERE is_standard = 0
                      AND hour = :hour
                      AND date IS NULL
                      AND (:id = 0 OR id <> :id)
                    LIMIT 1
                ");
                $conflictStmt->execute([
                    ':hour' => $hour,
                    ':id' => $id
                ]);
            }

            $conflict = $conflictStmt->fetch(PDO::FETCH_ASSOC);
            if ($conflict) {
                http_response_code(409);
                echo json_encode([
                    'error' => $date !== null
                        ? 'A broadcast clock already exists for this date and hour.'
                        : 'A broadcast clock already exists for this hour.'
                ]);
                exit;
            }
        }

        $pdo->beginTransaction();
        try {
            if ($id > 0) {
                $stmt = $pdo->prepare("UPDATE broadcast_clocks SET name = :name, hour = :hour, type = :type, date = :date, is_standard = :is_standard, jingle_between_music = :jingle_between_music, start_at_totp = :start_at_totp, create_ai_content_before_minutes = :create_ai_content_before_minutes, locked_from_playing_minutes = :locked_from_playing_minutes, locked_from_rotation_minutes = :locked_from_rotation_minutes, jingles_locked_from_playing_seconds = :jingles_locked_from_playing_seconds WHERE id = :id");
                $stmt->execute([
                    ':name' => $name,
                    ':hour' => $hour,
                    ':type' => $type,
                    ':date' => $date,
                    ':is_standard' => $isStandard,
                    ':jingle_between_music' => $jingleBetweenMusic,
                    ':start_at_totp' => $startAtTotp,
                    ':create_ai_content_before_minutes' => $createAiContentBeforeMinutes,
                    ':locked_from_playing_minutes' => $lockedFromPlayingMinutes,
                    ':locked_from_rotation_minutes' => $lockedFromRotationMinutes,
                    ':jingles_locked_from_playing_seconds' => $jinglesLockedFromPlayingSeconds,
                    ':id' => $id
                ]);
            } else {
                $stmt = $pdo->prepare("INSERT INTO broadcast_clocks (name, hour, type, date, is_standard, jingle_between_music, start_at_totp, create_ai_content_before_minutes, locked_from_playing_minutes, locked_from_rotation_minutes, jingles_locked_from_playing_seconds) VALUES (:name, :hour, :type, :date, :is_standard, :jingle_between_music, :start_at_totp, :create_ai_content_before_minutes, :locked_from_playing_minutes, :locked_from_rotation_minutes, :jingles_locked_from_playing_seconds)");
                $stmt->execute([
                    ':name' => $name,
                    ':hour' => $hour,
                    ':type' => $type,
                    ':date' => $date,
                    ':is_standard' => $isStandard,
                    ':jingle_between_music' => $jingleBetweenMusic,
                    ':start_at_totp' => $startAtTotp,
                    ':create_ai_content_before_minutes' => $createAiContentBeforeMinutes,
                    ':locked_from_playing_minutes' => $lockedFromPlayingMinutes,
                    ':locked_from_rotation_minutes' => $lockedFromRotationMinutes,
                    ':jingles_locked_from_playing_seconds' => $jinglesLockedFromPlayingSeconds
                ]);
                $id = (int)$pdo->lastInsertId();
            }

            if ($isStandard) {
                $stmt = $pdo->prepare("UPDATE broadcast_clocks SET is_standard = 0 WHERE id <> :id");
                $stmt->execute([':id' => $id]);

                $stmt = $pdo->prepare("UPDATE broadcast_clocks SET is_standard = 1 WHERE id = :id");
                $stmt->execute([':id' => $id]);
            }

            $pdo->commit();
        } catch (Exception $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        echo json_encode(['success' => true, 'id' => $id]);
        exit;
    }

    if ($action === 'copy') {
        $sourceId = isset($data['source_id']) ? (int)$data['source_id'] : 0;
        $name = trim((string)($data['name'] ?? ''));
        $hour = trim((string)($data['hour'] ?? '01'));
        $date = isset($data['date']) && $data['date'] !== '' ? $data['date'] : null;

        if ($sourceId <= 0) {
            http_response_code(400);
            echo json_encode(['error' => 'source_id is required']);
            exit;
        }
        if ($name === '') {
            http_response_code(400);
            echo json_encode(['error' => 'Please enter a name.']);
            exit;
        }

        $sourceStmt = $pdo->prepare("SELECT * FROM broadcast_clocks WHERE id = :id LIMIT 1");
        $sourceStmt->execute([':id' => $sourceId]);
        $sourceClock = $sourceStmt->fetch(PDO::FETCH_ASSOC);
        if (!$sourceClock) {
            http_response_code(404);
            echo json_encode(['error' => 'Source broadcast clock not found.']);
            exit;
        }

        if (findClockNameConflict($pdo, $name)) {
            http_response_code(409);
            echo json_encode(['error' => 'A broadcast clock with this name already exists.']);
            exit;
        }

        if (findClockContentConflict($pdo, $hour, $date)) {
            http_response_code(409);
            echo json_encode(['error' => 'Content already exists for this date and hour.']);
            exit;
        }

        $sameHourUndatedConflict = findClockContentConflict($pdo, $hour, null);
        if ($sameHourUndatedConflict) {
            http_response_code(409);
            echo json_encode(['error' => 'Content already exists for this hour without a date.']);
            exit;
        }

        $pdo->beginTransaction();
        try {
            $insertClock = $pdo->prepare("
                INSERT INTO broadcast_clocks (
                    name, hour, type, date, is_standard, jingle_between_music, start_at_totp, create_ai_content_before_minutes,
                    locked_from_playing_minutes, locked_from_rotation_minutes, jingles_locked_from_playing_seconds
                ) VALUES (
                    :name, :hour, :type, :date, 0, :jingle_between_music, :start_at_totp, :create_ai_content_before_minutes,
                    :locked_from_playing_minutes, :locked_from_rotation_minutes, :jingles_locked_from_playing_seconds
                )
            ");
            $insertClock->execute([
                ':name' => $name,
                ':hour' => $hour,
                ':type' => $sourceClock['type'] ?? 'Individual',
                ':date' => $date,
                ':jingle_between_music' => !empty($sourceClock['jingle_between_music']) ? 1 : 0,
                ':start_at_totp' => !empty($sourceClock['start_at_totp']) ? 1 : 0,
                ':create_ai_content_before_minutes' => null,
                ':locked_from_playing_minutes' => (int)($sourceClock['locked_from_playing_minutes'] ?? 0),
                ':locked_from_rotation_minutes' => (int)($sourceClock['locked_from_rotation_minutes'] ?? 0),
                ':jingles_locked_from_playing_seconds' => (int)($sourceClock['jingles_locked_from_playing_seconds'] ?? 0)
            ]);
            $newClockId = (int)$pdo->lastInsertId();

            $pdo->prepare("
                INSERT INTO broadcast_clock_items (
                    clock_id, minute, item_name, element_type, file_path, music_speed, music_type, music_category,
                    jingles_speed, jingles_type, ai_prompt, ai_prompt_result, ai_prompt_provider, content_script, output_filename, voice_id, tts_speed,
                    ai_scrape_url_1, ai_scrape_text_1, ai_scrape_url_2, ai_scrape_text_2, ai_scrape_url_3, ai_scrape_text_3,
                    content_prev_source, content_prev_name, content_prev_bed, content_prev_start_sec, content_current_folder,
                    content_current_name, content_next_source, content_next_name, combination_config, sort_order
                )
                SELECT
                    :new_clock_id, minute, item_name, element_type, file_path, music_speed, music_type, music_category,
                    jingles_speed, jingles_type, ai_prompt, ai_prompt_result, ai_prompt_provider, content_script, output_filename, voice_id, tts_speed,
                    ai_scrape_url_1, ai_scrape_text_1, ai_scrape_url_2, ai_scrape_text_2, ai_scrape_url_3, ai_scrape_text_3,
                    content_prev_source, content_prev_name, content_prev_bed, content_prev_start_sec, content_current_folder,
                    content_current_name, content_next_source, content_next_name, combination_config, sort_order
                FROM broadcast_clock_items
                WHERE clock_id = :source_clock_id
                ORDER BY minute ASC, sort_order ASC
            ")->execute([
                ':new_clock_id' => $newClockId,
                ':source_clock_id' => $sourceId
            ]);

            $pdo->commit();
        } catch (Exception $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        echo json_encode(['success' => true, 'id' => $newClockId]);
        exit;
    }

    if ($action === 'import') {
        $importClock = $data['clock'] ?? [];
        if (!is_array($importClock)) {
            http_response_code(400);
            echo json_encode(['error' => 'Invalid import payload: clock settings must be an object.']);
            exit;
        }
        $items = $data['items'] ?? null;
        if (!is_array($items)) {
            http_response_code(400);
            echo json_encode(['error' => 'Invalid import payload: items must be an array.']);
            exit;
        }

        $name = trim((string)($data['name'] ?? $importClock['name'] ?? ''));
        $hour = trim((string)($data['hour'] ?? $importClock['hour'] ?? '00'));
        $type = trim((string)($data['type'] ?? $importClock['type'] ?? 'Individual'));
        $dateRaw = $data['date'] ?? $importClock['date'] ?? null;
        $date = ($dateRaw !== null && $dateRaw !== '') ? (string)$dateRaw : null;
        $isStandard = !empty($importClock['is_standard']) ? 1 : 0;
        $jingleBetweenMusic = !empty($importClock['jingle_between_music']) ? 1 : 0;
        $startAtTotp = !empty($importClock['start_at_totp']) ? 1 : 0;
        $createAiContentBeforeMinutes = null;
        $lockedFromPlayingMinutes = max(0, min(1440, (int)($importClock['locked_from_playing_minutes'] ?? 0)));
        $lockedFromRotationMinutes = max(0, min(1440, (int)($importClock['locked_from_rotation_minutes'] ?? 0)));
        $jinglesLockedFromPlayingSeconds = max(0, min(1440, (int)($importClock['jingles_locked_from_playing_seconds'] ?? 0)));

        if ($name === '') {
            http_response_code(400);
            echo json_encode(['error' => 'Name is required.']);
            exit;
        }

        if (findClockNameConflict($pdo, $name)) {
            http_response_code(409);
            echo json_encode(['error' => 'A broadcast clock with this name already exists.']);
            exit;
        }

        if (!$isStandard) {
            if ($date !== null) {
                $conflictStmt = $pdo->prepare("
                    SELECT id, name
                    FROM broadcast_clocks
                    WHERE is_standard = 0
                      AND hour = :hour
                      AND date = :date
                    LIMIT 1
                ");
                $conflictStmt->execute([
                    ':hour' => $hour,
                    ':date' => $date
                ]);
            } else {
                $conflictStmt = $pdo->prepare("
                    SELECT id, name
                    FROM broadcast_clocks
                    WHERE is_standard = 0
                      AND hour = :hour
                      AND date IS NULL
                    LIMIT 1
                ");
                $conflictStmt->execute([':hour' => $hour]);
            }

            $conflict = $conflictStmt->fetch(PDO::FETCH_ASSOC);
            if ($conflict) {
                http_response_code(409);
                echo json_encode([
                    'error' => $date !== null
                        ? 'A broadcast clock already exists for this date and hour.'
                        : 'A broadcast clock already exists for this hour.'
                ]);
                exit;
            }
        }

        $pdo->beginTransaction();
        try {
            $insertClock = $pdo->prepare("
                INSERT INTO broadcast_clocks (
                    name, hour, type, date, is_standard, jingle_between_music, start_at_totp, create_ai_content_before_minutes,
                    locked_from_playing_minutes, locked_from_rotation_minutes, jingles_locked_from_playing_seconds
                ) VALUES (
                    :name, :hour, :type, :date, :is_standard, :jingle_between_music, :start_at_totp, :create_ai_content_before_minutes,
                    :locked_from_playing_minutes, :locked_from_rotation_minutes, :jingles_locked_from_playing_seconds
                )
            ");
            $insertClock->execute([
                ':name' => $name,
                ':hour' => $hour,
                ':type' => $type,
                ':date' => $date,
                ':is_standard' => $isStandard,
                ':jingle_between_music' => $jingleBetweenMusic,
                ':start_at_totp' => $startAtTotp,
                ':create_ai_content_before_minutes' => $createAiContentBeforeMinutes,
                ':locked_from_playing_minutes' => $lockedFromPlayingMinutes,
                ':locked_from_rotation_minutes' => $lockedFromRotationMinutes,
                ':jingles_locked_from_playing_seconds' => $jinglesLockedFromPlayingSeconds
            ]);
            $newClockId = (int)$pdo->lastInsertId();

            if ($isStandard) {
                $pdo->prepare("UPDATE broadcast_clocks SET is_standard = 0 WHERE id <> :id")
                    ->execute([':id' => $newClockId]);
                $pdo->prepare("UPDATE broadcast_clocks SET is_standard = 1 WHERE id = :id")
                    ->execute([':id' => $newClockId]);
            }

            insertBroadcastClockItemsFromPayload($pdo, $newClockId, $items);
            $pdo->commit();
        } catch (InvalidArgumentException $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            http_response_code(400);
            echo json_encode(['error' => $e->getMessage()]);
            exit;
        } catch (Exception $e) {
            if ($pdo->inTransaction()) {
                $pdo->rollBack();
            }
            throw $e;
        }

        echo json_encode(['success' => true, 'id' => $newClockId]);
        exit;
    }

    if ($action === 'delete') {
        $id = isset($data['id']) ? (int)$data['id'] : 0;
        if ($id <= 0) {
            http_response_code(400);
            echo json_encode(['error' => 'id is required']);
            exit;
        }
        $stmt = $pdo->prepare("DELETE FROM broadcast_clocks WHERE id = :id");
        $stmt->execute([':id' => $id]);
        echo json_encode(['success' => true]);
        exit;
    }

    http_response_code(400);
    echo json_encode(['error' => 'Unknown action']);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
