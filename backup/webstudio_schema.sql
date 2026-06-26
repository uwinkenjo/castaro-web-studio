-- Castaro Web Studio — database schema (structure only, no data)
-- Copyright (C) 2026 Udo Winkenjohann
-- Licensed under GPL-3.0-or-later. See LICENSE in the project root.
--
-- Create the database first, then import this file:
--   CREATE DATABASE webstudio CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
--   USE webstudio;
--   SOURCE backup/webstudio_schema.sql;
--
-- Tables are also created automatically on first API access via db.php.

SET NAMES utf8mb4;
SET FOREIGN_KEY_CHECKS = 0;

CREATE TABLE IF NOT EXISTS settings (
    setting_key VARCHAR(100) PRIMARY KEY,
    setting_value VARCHAR(255) NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS broadcast_options (
    id INT AUTO_INCREMENT PRIMARY KEY,
    group_name VARCHAR(50) NOT NULL,
    value VARCHAR(100) NOT NULL,
    is_default TINYINT(1) NOT NULL DEFAULT 0,
    sort_order INT NOT NULL DEFAULT 0,
    UNIQUE KEY uniq_group_value (group_name, value)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS broadcast_clocks (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS broadcast_clock_items (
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
    ai_prompt_provider VARCHAR(20) NOT NULL DEFAULT 'chatgpt',
    content_script LONGTEXT NULL,
    output_filename VARCHAR(255) NULL,
    voice_id VARCHAR(255) NULL,
    tts_speed DECIMAL(3,1) NOT NULL DEFAULT 1.0,
    ai_scrape_url_1 VARCHAR(2048) NULL,
    ai_scrape_text_1 LONGTEXT NULL,
    ai_scrape_url_2 VARCHAR(2048) NULL,
    ai_scrape_text_2 LONGTEXT NULL,
    ai_scrape_url_3 VARCHAR(2048) NULL,
    ai_scrape_text_3 LONGTEXT NULL,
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS music (
    id INT AUTO_INCREMENT PRIMARY KEY,
    file_name VARCHAR(255) NOT NULL UNIQUE,
    db_10 DECIMAL(6,2) NULL,
    db_9 DECIMAL(6,2) NULL,
    db_8 DECIMAL(6,2) NULL,
    db_7 DECIMAL(6,2) NULL,
    db_6 DECIMAL(6,2) NULL,
    db_5 DECIMAL(6,2) NULL,
    db_4 DECIMAL(6,2) NULL,
    db_3 DECIMAL(6,2) NULL,
    db_2 DECIMAL(6,2) NULL,
    db_1 DECIMAL(6,2) NULL,
    db_0 DECIMAL(6,2) NULL,
    fade VARCHAR(50) NULL,
    spectral_flux_result VARCHAR(20) NULL,
    transient_result VARCHAR(20) NULL,
    silence_hysteresis_result VARCHAR(20) NULL,
    high_frequency_result VARCHAR(20) NULL,
    beat_confidence_result VARCHAR(20) NULL,
    vocal_end_result VARCHAR(20) NULL,
    slow_fade_out_result VARCHAR(20) NULL,
    scanned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    last_played DATETIME NULL,
    music_speed VARCHAR(100) NULL,
    music_type VARCHAR(100) NULL,
    music_category VARCHAR(100) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS jingles (
    id INT AUTO_INCREMENT PRIMARY KEY,
    file_name VARCHAR(255) NOT NULL UNIQUE,
    db_10 DECIMAL(6,2) NULL,
    db_9 DECIMAL(6,2) NULL,
    db_8 DECIMAL(6,2) NULL,
    db_7 DECIMAL(6,2) NULL,
    db_6 DECIMAL(6,2) NULL,
    db_5 DECIMAL(6,2) NULL,
    db_4 DECIMAL(6,2) NULL,
    db_3 DECIMAL(6,2) NULL,
    db_2 DECIMAL(6,2) NULL,
    db_1 DECIMAL(6,2) NULL,
    db_0 DECIMAL(6,2) NULL,
    fade VARCHAR(50) NULL,
    spectral_flux_result VARCHAR(20) NULL,
    transient_result VARCHAR(20) NULL,
    silence_hysteresis_result VARCHAR(20) NULL,
    high_frequency_result VARCHAR(20) NULL,
    beat_confidence_result VARCHAR(20) NULL,
    vocal_end_result VARCHAR(20) NULL,
    slow_fade_out_result VARCHAR(20) NULL,
    scanned_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    last_played DATETIME NULL,
    jingles_speed VARCHAR(100) NULL,
    jingles_type VARCHAR(100) NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

SET FOREIGN_KEY_CHECKS = 1;
