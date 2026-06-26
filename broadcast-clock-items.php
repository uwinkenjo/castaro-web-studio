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

try {
    $pdo = getDbConnection();
    ensureBroadcastClockTables($pdo);

    if ($action === 'save') {
        $clockId = isset($data['clock_id']) ? (int)$data['clock_id'] : 0;
        $items = $data['items'] ?? [];
        if ($clockId <= 0) {
            http_response_code(400);
            echo json_encode(['error' => 'clock_id is required']);
            exit;
        }

        $pdo->beginTransaction();

        $pdo->prepare("DELETE FROM broadcast_clock_items WHERE clock_id = :clock_id")
            ->execute([':clock_id' => $clockId]);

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

        $order = 0;
        $ttsSpeedMap = ['0.7' => 0.7, '0.8' => 0.8, '1.0' => 1.0, '1.1' => 1.1, '1.2' => 1.2];
        foreach ($items as $item) {
            $ttsKey = number_format((float)($item['tts_speed'] ?? 1), 1, '.', '');
            $ttsSpeed = $ttsSpeedMap[$ttsKey] ?? 1.0;
            $autoAiFlag = false;
            if (isset($item['create_ai_content_automatically'])) {
                $v = $item['create_ai_content_automatically'];
                $autoAiFlag = $v === true || $v === 1 || $v === '1' || $v === 'true';
            }
            $insert->execute([
                ':clock_id' => $clockId,
                ':minute' => (int)($item['minute'] ?? 0),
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
                ':combination_config' => isset($item['combination_config']) ? json_encode($item['combination_config'], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES) : null,
                ':create_ai_content_automatically' => $autoAiFlag ? 1 : 0,
                ':sort_order' => $order
            ]);
            $order++;
        }

        $pdo->commit();
        echo json_encode(['success' => true]);
        exit;
    }

    http_response_code(400);
    echo json_encode(['error' => 'Unknown action']);
} catch (Exception $e) {
    if (isset($pdo) && $pdo->inTransaction()) {
        $pdo->rollBack();
    }
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
