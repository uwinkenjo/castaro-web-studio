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
function getDbConnection() {
    $config = loadDbConfigOrNull();
    if (!$config) {
        throw new Exception('DB configuration not found.');
    }
    $dsn = sprintf(
        'mysql:host=%s;dbname=%s;charset=%s',
        $config['host'],
        $config['database'],
        $config['charset']
    );
    $pdo = new PDO($dsn, $config['user'], $config['password'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC
    ]);
    return $pdo;
}

function ensureAudioTable(PDO $pdo, string $tableName) {
    $tableName = strtolower($tableName);
    if (!in_array($tableName, ['music', 'jingles'], true)) {
        throw new Exception('Invalid table name.');
    }

    $stmt = $pdo->query("SHOW TABLES LIKE '{$tableName}'");
    $tableExists = $stmt->rowCount() > 0;

    if (!$tableExists) {
        $columnsSql = [];
        for ($i = 10; $i >= 0; $i--) {
            $columnsSql[] = "db_{$i} DECIMAL(6,2) NULL";
        }
        $columnsSqlString = implode(', ', $columnsSql);

        $sql = "CREATE TABLE {$tableName} (
            id INT AUTO_INCREMENT PRIMARY KEY,
            file_name VARCHAR(255) NOT NULL UNIQUE,
            {$columnsSqlString},
            fade VARCHAR(50) NULL,
            spectral_flux_result VARCHAR(20) NULL,
            transient_result VARCHAR(20) NULL,
            silence_hysteresis_result VARCHAR(20) NULL,
            high_frequency_result VARCHAR(20) NULL,
            beat_confidence_result VARCHAR(20) NULL,
            vocal_end_result VARCHAR(20) NULL,
            slow_fade_out_result VARCHAR(20) NULL,
            scanned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
            last_played DATETIME NULL
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";
        $pdo->exec($sql);
    } else {
        $existingColumns = $pdo->query("SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = '{$tableName}'")
            ->fetchAll(PDO::FETCH_COLUMN);

        $lastDbColumn = 'file_name';
        for ($i = 10; $i >= 0; $i--) {
            $columnName = "db_{$i}";
            if (!in_array($columnName, $existingColumns, true)) {
                $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN {$columnName} DECIMAL(6,2) NULL AFTER {$lastDbColumn}");
            }
            $lastDbColumn = $columnName;
        }

        if (!in_array('fade', $existingColumns, true)) {
            $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN fade VARCHAR(50) NULL AFTER db_0");
            $existingColumns[] = 'fade';
        }
        if (!in_array('spectral_flux_result', $existingColumns, true)) {
            $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN spectral_flux_result VARCHAR(20) NULL AFTER fade");
            $existingColumns[] = 'spectral_flux_result';
        }
        if (!in_array('transient_result', $existingColumns, true)) {
            $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN transient_result VARCHAR(20) NULL AFTER spectral_flux_result");
            $existingColumns[] = 'transient_result';
        }
        if (!in_array('silence_hysteresis_result', $existingColumns, true)) {
            $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN silence_hysteresis_result VARCHAR(20) NULL AFTER transient_result");
            $existingColumns[] = 'silence_hysteresis_result';
        }
        if (!in_array('high_frequency_result', $existingColumns, true)) {
            $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN high_frequency_result VARCHAR(20) NULL AFTER silence_hysteresis_result");
            $existingColumns[] = 'high_frequency_result';
        }
        if (!in_array('beat_confidence_result', $existingColumns, true)) {
            $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN beat_confidence_result VARCHAR(20) NULL AFTER high_frequency_result");
            $existingColumns[] = 'beat_confidence_result';
        }
        if (!in_array('vocal_end_result', $existingColumns, true)) {
            $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN vocal_end_result VARCHAR(20) NULL AFTER beat_confidence_result");
            $existingColumns[] = 'vocal_end_result';
        }
        if (!in_array('slow_fade_out_result', $existingColumns, true)) {
            $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN slow_fade_out_result VARCHAR(20) NULL AFTER vocal_end_result");
            $existingColumns[] = 'slow_fade_out_result';
        }

        if (!in_array('last_played', $existingColumns, true)) {
            $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN last_played DATETIME NULL AFTER slow_fade_out_result");
            $existingColumns[] = 'last_played';
        }

        if ($tableName === 'music') {
            if (!in_array('music_speed', $existingColumns, true)) {
                $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN music_speed VARCHAR(100) NULL AFTER last_played");
                $existingColumns[] = 'music_speed';
            }
            if (!in_array('music_type', $existingColumns, true)) {
                $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN music_type VARCHAR(100) NULL AFTER music_speed");
                $existingColumns[] = 'music_type';
            }
            if (!in_array('music_category', $existingColumns, true)) {
                $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN music_category VARCHAR(100) NULL AFTER music_type");
            }
        }

        if ($tableName === 'jingles') {
            if (!in_array('jingles_speed', $existingColumns, true)) {
                $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN jingles_speed VARCHAR(100) NULL AFTER last_played");
                $existingColumns[] = 'jingles_speed';
            }
            if (!in_array('jingles_type', $existingColumns, true)) {
                $pdo->exec("ALTER TABLE {$tableName} ADD COLUMN jingles_type VARCHAR(100) NULL AFTER jingles_speed");
            }
        }
    }
}

function ensureMusicTable(PDO $pdo) {
    ensureAudioTable($pdo, 'music');
}

function ensureJinglesTable(PDO $pdo) {
    ensureAudioTable($pdo, 'jingles');
}

function ensureBroadcastClockTables(PDO $pdo) {
    $pdo->exec("CREATE TABLE IF NOT EXISTS settings (
        setting_key VARCHAR(100) PRIMARY KEY,
        setting_value VARCHAR(255) NOT NULL,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    $pdo->exec("CREATE TABLE IF NOT EXISTS broadcast_options (
        id INT AUTO_INCREMENT PRIMARY KEY,
        group_name VARCHAR(50) NOT NULL,
        value VARCHAR(100) NOT NULL,
        is_default TINYINT(1) NOT NULL DEFAULT 0,
        sort_order INT NOT NULL DEFAULT 0,
        UNIQUE KEY uniq_group_value (group_name, value)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    $pdo->exec("CREATE TABLE IF NOT EXISTS broadcast_clocks (
        id INT AUTO_INCREMENT PRIMARY KEY,
        name VARCHAR(100) NOT NULL,
        hour VARCHAR(2) NOT NULL,
        type VARCHAR(20) NOT NULL DEFAULT 'Individual',
        date DATE NULL,
        is_standard TINYINT(1) NOT NULL DEFAULT 0,
        jingle_between_music TINYINT(1) NOT NULL DEFAULT 0,
        start_at_totp TINYINT(1) NOT NULL DEFAULT 0,
        create_ai_content_before_minutes INT NULL DEFAULT NULL,
        locked_from_playing_minutes INT NOT NULL DEFAULT 0,
        locked_from_rotation_minutes INT NOT NULL DEFAULT 0,
        jingles_locked_from_playing_seconds INT NOT NULL DEFAULT 0,
        created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
        updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    $clockColumnsStmt = $pdo->query("SHOW COLUMNS FROM broadcast_clocks");
    $existingClockColumns = $clockColumnsStmt ? $clockColumnsStmt->fetchAll(PDO::FETCH_COLUMN) : [];
    if (!in_array('is_standard', $existingClockColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clocks ADD COLUMN is_standard TINYINT(1) NOT NULL DEFAULT 0 AFTER date");
        $existingClockColumns[] = 'is_standard';
    }
    if (!in_array('jingle_between_music', $existingClockColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clocks ADD COLUMN jingle_between_music TINYINT(1) NOT NULL DEFAULT 0 AFTER is_standard");
        $existingClockColumns[] = 'jingle_between_music';
    }
    if (!in_array('start_at_totp', $existingClockColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clocks ADD COLUMN start_at_totp TINYINT(1) NOT NULL DEFAULT 0 AFTER jingle_between_music");
        $existingClockColumns[] = 'start_at_totp';
    }
    if (!in_array('locked_from_playing_minutes', $existingClockColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clocks ADD COLUMN locked_from_playing_minutes INT NOT NULL DEFAULT 0 AFTER start_at_totp");
        $existingClockColumns[] = 'locked_from_playing_minutes';
    }
    if (!in_array('locked_from_rotation_minutes', $existingClockColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clocks ADD COLUMN locked_from_rotation_minutes INT NOT NULL DEFAULT 0 AFTER locked_from_playing_minutes");
        $existingClockColumns[] = 'locked_from_rotation_minutes';
    }
    if (!in_array('jingles_locked_from_playing_seconds', $existingClockColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clocks ADD COLUMN jingles_locked_from_playing_seconds INT NOT NULL DEFAULT 0 AFTER locked_from_rotation_minutes");
    }
    if (!in_array('create_ai_content_before_minutes', $existingClockColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clocks ADD COLUMN create_ai_content_before_minutes INT NULL DEFAULT NULL AFTER start_at_totp");
    }

    $pdo->exec("CREATE TABLE IF NOT EXISTS broadcast_clock_items (
        id INT AUTO_INCREMENT PRIMARY KEY,
        clock_id INT NOT NULL,
        minute INT NOT NULL,
        item_name VARCHAR(255) NULL,
        element_type VARCHAR(20) NOT NULL,
        file_path VARCHAR(500) NULL,
        music_speed VARCHAR(100) NULL,
        music_type VARCHAR(100) NULL,
        music_category VARCHAR(100) NULL,
        jingles_speed VARCHAR(100) NULL,
        jingles_type VARCHAR(100) NULL,
        ai_prompt LONGTEXT NULL,
        ai_prompt_result LONGTEXT NULL,
        content_script LONGTEXT NULL,
        output_filename VARCHAR(255) NULL,
        voice_id VARCHAR(255) NULL,
        content_prev_source VARCHAR(50) NULL,
        content_prev_name VARCHAR(255) NULL,
        content_prev_bed VARCHAR(255) NULL,
        content_prev_start_sec INT NULL,
        content_current_folder VARCHAR(50) NULL,
        content_current_name VARCHAR(255) NULL,
        content_next_source VARCHAR(50) NULL,
        content_next_name VARCHAR(255) NULL,
        combination_config LONGTEXT NULL,
        create_ai_content_automatically TINYINT(1) NOT NULL DEFAULT 0,
        sort_order INT NOT NULL DEFAULT 0,
        FOREIGN KEY (clock_id) REFERENCES broadcast_clocks(id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4");

    $columnsStmt = $pdo->query("SHOW COLUMNS FROM broadcast_clock_items");
    $existingColumns = $columnsStmt ? $columnsStmt->fetchAll(PDO::FETCH_COLUMN) : [];
    if (!in_array('item_name', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN item_name VARCHAR(255) NULL AFTER minute");
    }
    if (!in_array('file_path', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN file_path VARCHAR(500) NULL AFTER element_type");
    }
    if (!in_array('ai_prompt', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN ai_prompt LONGTEXT NULL AFTER jingles_type");
    }
    if (!in_array('ai_prompt_result', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN ai_prompt_result LONGTEXT NULL AFTER ai_prompt");
    }
    if (!in_array('content_script', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN content_script LONGTEXT NULL AFTER ai_prompt_result");
    }
    if (!in_array('output_filename', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN output_filename VARCHAR(255) NULL AFTER content_script");
    }
    if (!in_array('voice_id', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN voice_id VARCHAR(255) NULL AFTER output_filename");
    }
    if (!in_array('combination_config', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN combination_config LONGTEXT NULL AFTER content_next_name");
    }
    if (!in_array('ai_prompt_provider', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN ai_prompt_provider VARCHAR(20) NOT NULL DEFAULT 'chatgpt' AFTER ai_prompt_result");
    }
    if (!in_array('tts_speed', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN tts_speed DECIMAL(3,1) NOT NULL DEFAULT 1.0 AFTER voice_id");
    }
    if (!in_array('ai_scrape_url_1', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN ai_scrape_url_1 VARCHAR(2048) NULL AFTER tts_speed, ADD COLUMN ai_scrape_text_1 LONGTEXT NULL AFTER ai_scrape_url_1, ADD COLUMN ai_scrape_url_2 VARCHAR(2048) NULL AFTER ai_scrape_text_1, ADD COLUMN ai_scrape_text_2 LONGTEXT NULL AFTER ai_scrape_url_2");
    }
    if (!in_array('ai_scrape_url_3', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN ai_scrape_url_3 VARCHAR(2048) NULL AFTER ai_scrape_text_2, ADD COLUMN ai_scrape_text_3 LONGTEXT NULL AFTER ai_scrape_url_3");
    }
    if (!in_array('create_ai_content_automatically', $existingColumns, true)) {
        $pdo->exec("ALTER TABLE broadcast_clock_items ADD COLUMN create_ai_content_automatically TINYINT(1) NOT NULL DEFAULT 0 AFTER combination_config");
    }
}

function getDbConfigPath(): string {
    return __DIR__ . DIRECTORY_SEPARATOR . 'resources' . DIRECTORY_SEPARATOR . 'db-config.php';
}

function loadDbConfigOrNull(): ?array {
    $path = getDbConfigPath();
    if (!is_file($path) || !is_readable($path)) {
        return null;
    }
    $config = require $path;
    if (!is_array($config)) {
        return null;
    }
    foreach (['host', 'database', 'user', 'password', 'charset'] as $key) {
        if (!array_key_exists($key, $config)) {
            return null;
        }
    }
    if (trim((string)$config['host']) === '' || trim((string)$config['database']) === '') {
        return null;
    }
    return $config;
}

function dbConfigExists(): bool {
    return loadDbConfigOrNull() !== null;
}

function normalizeDbCharset(string $charset): string {
    $normalized = strtolower(trim($charset));
    $allowed = ['utf8mb4', 'utf8', 'latin1'];
    return in_array($normalized, $allowed, true) ? $normalized : 'utf8mb4';
}

function normalizeDbSetupCredentials(array $input): array {
    $host = trim((string)($input['host'] ?? 'localhost'));
    $database = trim((string)($input['database'] ?? 'webstudio'));
    $user = trim((string)($input['user'] ?? 'root'));
    $password = (string)($input['password'] ?? '');
    $charset = normalizeDbCharset((string)($input['charset'] ?? 'utf8mb4'));

    if ($host === '' || strlen($host) > 255) {
        throw new InvalidArgumentException('Invalid database host.');
    }
    if (!preg_match('/^[a-zA-Z0-9._:-]+$/', $host)) {
        throw new InvalidArgumentException('Invalid database host format.');
    }
    if ($database === '' || !preg_match('/^[a-zA-Z0-9_]{1,64}$/', $database)) {
        throw new InvalidArgumentException('Database name must be 1–64 characters (letters, numbers, underscore).');
    }
    if ($user === '' || strlen($user) > 64) {
        throw new InvalidArgumentException('Invalid database user.');
    }
    if (strlen($password) > 255) {
        throw new InvalidArgumentException('Database password is too long.');
    }

    return [
        'host' => $host,
        'database' => $database,
        'user' => $user,
        'password' => $password,
        'charset' => $charset,
    ];
}

function connectMysqlServerWithoutDatabase(array $config): PDO {
    $dsn = sprintf(
        'mysql:host=%s;charset=%s',
        $config['host'],
        $config['charset']
    );
    return new PDO($dsn, $config['user'], $config['password'], [
        PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION,
        PDO::ATTR_DEFAULT_FETCH_MODE => PDO::FETCH_ASSOC
    ]);
}

function createDatabaseIfMissing(PDO $pdo, string $database, string $charset = 'utf8mb4'): void {
    $charset = normalizeDbCharset($charset);
    if (!preg_match('/^[a-zA-Z0-9_]{1,64}$/', $database)) {
        throw new InvalidArgumentException('Invalid database name.');
    }
    $collation = $charset === 'utf8mb4' ? 'utf8mb4_unicode_ci' : ($charset === 'utf8' ? 'utf8_general_ci' : 'latin1_swedish_ci');
    $pdo->exec(sprintf(
        'CREATE DATABASE IF NOT EXISTS `%s` CHARACTER SET %s COLLATE %s',
        $database,
        $charset,
        $collation
    ));
}

function writeDbConfigFile(array $config): void {
    if (dbConfigExists()) {
        throw new RuntimeException('Database configuration already exists.');
    }

    $normalized = normalizeDbSetupCredentials($config);
    $path = getDbConfigPath();
    $dir = dirname($path);
    if (!is_dir($dir) && !mkdir($dir, 0755, true) && !is_dir($dir)) {
        throw new RuntimeException('Could not create resources directory.');
    }

    $export = var_export([
        'host' => $normalized['host'],
        'database' => $normalized['database'],
        'user' => $normalized['user'],
        'password' => $normalized['password'],
        'charset' => $normalized['charset'],
    ], true);

    $content = <<<PHP
<?php
/**
 * Castaro Web Studio — local database configuration.
 *
 * Copyright (C) 2026 Udo Winkenjohann
 *
 * Generated by the setup wizard. Do not commit this file to version control.
 */
return {$export};

PHP;

    if (file_put_contents($path, $content, LOCK_EX) === false) {
        throw new RuntimeException('Could not write database configuration file.');
    }
    clearstatcache(true, $path);
}

function initializeEmptyCastaroDatabase(PDO $pdo): void {
    ensureBroadcastClockTables($pdo);
    ensureMusicTable($pdo);
    ensureJinglesTable($pdo);
}
?>
