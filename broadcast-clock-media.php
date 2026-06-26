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

function normalizeSelection($value) {
    $selection = strtolower(trim((string)$value));
    return $selection === 'jingles' ? 'Jingles' : 'Music';
}

function buildAudioDir($selection) {
    return __DIR__ . '/audio/' . $selection;
}

function normalizeLockMinutes($value) {
    return max(0, min(1440, (int)$value));
}

function loadSettingScalar(PDO $pdo, string $key): ?string {
    $stmt = $pdo->prepare("SELECT setting_value FROM settings WHERE setting_key = :setting_key LIMIT 1");
    $stmt->execute([':setting_key' => $key]);
    $raw = $stmt->fetchColumn();
    return $raw === false ? null : (string)$raw;
}

/** @return array<string, int> */
function decodeMusicPlayingLockMap(?string $json): array {
    if ($json === null || $json === '') {
        return [];
    }
    $data = json_decode($json, true);
    if (!is_array($data)) {
        return [];
    }
    $out = [];
    foreach ($data as $category => $minutes) {
        $catKey = trim((string)$category);
        if ($catKey === '') {
            continue;
        }
        $out[$catKey] = normalizeLockMinutes($minutes ?? 0);
    }
    return $out;
}

function buildMusicLockMinuteCaseSql(PDO $pdo, array $lockMapByCategory, int $defaultMinutes): string {
    $defaultMinutes = normalizeLockMinutes($defaultMinutes);
    $categorySqlExpr = 'TRIM(IFNULL(music_category, \'Standard\'))';
    if (!$lockMapByCategory) {
        return (string)$defaultMinutes;
    }
    $parts = [];
    foreach ($lockMapByCategory as $cat => $mins) {
        $catTrimmed = trim((string)$cat);
        if ($catTrimmed === '') {
            continue;
        }
        $m = normalizeLockMinutes($mins);
        $parts[] = 'WHEN ' . $categorySqlExpr . ' = ' . $pdo->quote($catTrimmed) . ' THEN ' . $m;
    }
    if (!$parts) {
        return (string)$defaultMinutes;
    }
    return 'CASE ' . implode(' ', $parts) . ' ELSE ' . $defaultMinutes . ' END';
}

function buildMusicTypeMatchSql(string $requestedType): ?array {
    $type = trim($requestedType);
    if ($type === '') {
        return null;
    }
    $musicTypeExpr = "TRIM(IFNULL(music_type, 'Standard'))";
    return [
        'sql' => "(
            {$musicTypeExpr} = :music_type_exact
            OR {$musicTypeExpr} LIKE CONCAT(:music_type_pipe_start, '|%')
            OR {$musicTypeExpr} LIKE CONCAT('%|', :music_type_pipe_middle, '|%')
            OR {$musicTypeExpr} LIKE CONCAT('%|', :music_type_pipe_end)
        )",
        'params' => [
            ':music_type_exact' => $type,
            ':music_type_pipe_start' => $type,
            ':music_type_pipe_middle' => $type,
            ':music_type_pipe_end' => $type,
        ],
    ];
}

function scanAudioFolder($selection) {
    $dir = buildAudioDir($selection);
    if (!is_dir($dir)) {
        return [];
    }

    $items = scandir($dir);
    if ($items === false) {
        return [];
    }

    $files = [];
    foreach ($items as $item) {
        if ($item === '.' || $item === '..') {
            continue;
        }
        $path = $dir . DIRECTORY_SEPARATOR . $item;
        if (!is_file($path)) {
            continue;
        }
        if (strtolower(pathinfo($item, PATHINFO_EXTENSION)) !== 'mp3') {
            continue;
        }
        $files[] = pathinfo($item, PATHINFO_FILENAME);
    }

    sort($files);
    return $files;
}

try {
    $selection = normalizeSelection($_GET['selection'] ?? 'Music');
    $mode = strtolower(trim((string)($_GET['mode'] ?? 'random')));
    $name = trim((string)($_GET['name'] ?? ''));
    $lockedFromPlayingMinutes = normalizeLockMinutes($_GET['locked_from_playing_minutes'] ?? 0);
    $table = strtolower($selection) === 'jingles' ? 'jingles' : 'music';

    $pdo = getDbConnection();
    ensureAudioTable($pdo, $table);

    $row = null;
    $musicStrictSelection = false;

    if ($mode === 'named' && $name !== '') {
        $stmt = $pdo->prepare("SELECT file_name, fade, last_played FROM {$table} WHERE file_name = :file_name LIMIT 1");
        $stmt->execute([':file_name' => $name]);
        $row = $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
        if (!$row) {
            $availableFiles = scanAudioFolder($selection);
            if (in_array($name, $availableFiles, true)) {
                $row = ['file_name' => $name, 'fade' => null, 'last_played' => null];
            }
        }
    } else {
        if ($selection === 'Jingles' && $lockedFromPlayingMinutes > 0) {
            $stmt = $pdo->prepare("
                SELECT file_name, fade, last_played
                FROM {$table}
                WHERE last_played IS NULL
                    OR last_played <= DATE_SUB(NOW(), INTERVAL :lock_minutes MINUTE)
                ORDER BY RAND()
                LIMIT 1
            ");
            $stmt->bindValue(':lock_minutes', $lockedFromPlayingMinutes, PDO::PARAM_INT);
            $stmt->execute();
            $row = $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
        } elseif ($selection === 'Music') {
            $musicCatExpr = "TRIM(IFNULL(music_category, 'Standard'))";
            $lockMap = decodeMusicPlayingLockMap(loadSettingScalar($pdo, 'music_locked_from_playing_by_category'));
            $legacyMusicLock = normalizeLockMinutes((int)(loadSettingScalar($pdo, 'music_locked_from_playing_minutes') ?? '0'));

            $caseElse = $legacyMusicLock;
            if ($caseElse === 0 && $lockMap === []) {
                $caseElse = $lockedFromPlayingMinutes;
            }

            $musicLocksActive = ($caseElse > 0);
            foreach ($lockMap as $__min) {
                if (normalizeLockMinutes($__min) > 0) {
                    $musicLocksActive = true;
                    break;
                }
            }

            $caseSql = buildMusicLockMinuteCaseSql($pdo, $lockMap, $caseElse);
            $requestedCategory = trim((string)($_GET['music_category'] ?? ''));
            $requestedMusicType = trim((string)($_GET['music_type'] ?? ''));
            $whereLockSql = '(last_played IS NULL OR last_played <= DATE_SUB(NOW(), INTERVAL (' . $caseSql . ') MINUTE))';

            $musicStrictSelection = ($musicLocksActive || $requestedCategory !== '' || $requestedMusicType !== '');

            $sql = "
                    SELECT file_name, fade, last_played, music_category, music_type
                    FROM {$table}
                    WHERE {$whereLockSql}";
            if ($requestedCategory !== '') {
                $sql .= ' AND ' . $musicCatExpr . ' = :music_category_filter';
            }
            $musicTypeMatch = buildMusicTypeMatchSql($requestedMusicType);
            if ($musicTypeMatch) {
                $sql .= ' AND ' . $musicTypeMatch['sql'];
            }

            $sql .= '
                    ORDER BY RAND()
                    LIMIT 1
                ';
            $stmt = $pdo->prepare($sql);
            if ($requestedCategory !== '') {
                $stmt->bindValue(':music_category_filter', $requestedCategory, PDO::PARAM_STR);
            }
            if ($musicTypeMatch) {
                foreach ($musicTypeMatch['params'] as $paramName => $paramValue) {
                    $stmt->bindValue($paramName, $paramValue, PDO::PARAM_STR);
                }
            }
            $stmt->execute();
            $row = $stmt->fetch(PDO::FETCH_ASSOC) ?: null;
        }

        if (!$row && $selection === 'Jingles') {
            $stmt = $pdo->query("SELECT file_name, fade, last_played FROM {$table} ORDER BY RAND() LIMIT 1");
            $row = $stmt ? ($stmt->fetch(PDO::FETCH_ASSOC) ?: null) : null;
        }

        if (!$row && $selection === 'Music' && !$musicStrictSelection) {
            $stmt = $pdo->query("SELECT file_name, fade, last_played, music_category FROM music ORDER BY RAND() LIMIT 1");
            $row = $stmt ? ($stmt->fetch(PDO::FETCH_ASSOC) ?: null) : null;
        }

        if (!$row && !($selection === 'Music' && $musicStrictSelection)) {
            $availableFiles = scanAudioFolder($selection);
            if ($availableFiles) {
                $randomName = $availableFiles[array_rand($availableFiles)];
                $row = ['file_name' => $randomName, 'fade' => null, 'last_played' => null];
            }
        }
    }

    if (!$row) {
        http_response_code(404);
        echo json_encode(['error' => 'No audio file found']);
        exit;
    }

    echo json_encode([
        'fileName' => $row['file_name'],
        'fade' => $row['fade'] ?? null,
        'selection' => $selection,
        'last_played' => $row['last_played'] ?? null
    ]);
} catch (Exception $e) {
    http_response_code(500);
    echo json_encode(['error' => 'DB error: ' . $e->getMessage()]);
}
