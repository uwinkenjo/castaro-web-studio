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
require_once __DIR__ . '/../db.php';
require_once __DIR__ . '/../nowplaying-lib.php';

try {
    $pdo = getDbConnection();
    $settings = readNowPlayingSettings($pdo);
    sendNowPlayingPlainResponse(resolveNowPlayingDisplayText($settings));
} catch (Exception $e) {
    http_response_code(500);
    sendNowPlayingPlainResponse('');
}
