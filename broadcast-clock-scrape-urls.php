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

const SCRAPE_MAX_BYTES = 2097152; // 2 MiB
const SCRAPE_CONNECT_TIMEOUT = 15;
const SCRAPE_TIMEOUT = 45;

function jsonFail(int $http, string $message): void {
    http_response_code($http);
    echo json_encode(['success' => false, 'error' => $message]);
    exit;
}

function isUrlHostBlocked(string $host): bool {
    $host = strtolower(trim($host));
    if ($host === '' || $host === 'localhost') {
        return true;
    }
    if (preg_match('/^(127\.|10\.|192\.168\.|169\.254\.)/', $host)) {
        return true;
    }
    if (preg_match('/^172\.(1[6-9]|2\d|3[01])\./', $host)) {
        return true;
    }
    if ($host === '::1' || preg_match('/^fc00:/i', $host)) {
        return true;
    }
    if (filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4)) {
        return filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false;
    }
    $addr = @gethostbyname($host);
    if ($addr && $addr !== $host && filter_var($addr, FILTER_VALIDATE_IP)) {
        if (filter_var($addr, FILTER_VALIDATE_IP, FILTER_FLAG_IPV4 | FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
            return true;
        }
    }
    return false;
}

function validatePublicHttpUrl(string $url): string {
    $url = trim($url);
    if ($url === '') {
        return '';
    }
    $parts = parse_url($url);
    if ($parts === false || !is_array($parts)) {
        throw new InvalidArgumentException('Invalid URL.');
    }
    $scheme = strtolower((string)($parts['scheme'] ?? ''));
    if (!in_array($scheme, ['http', 'https'], true)) {
        throw new InvalidArgumentException('Only http and https URLs are allowed.');
    }
    $host = (string)($parts['host'] ?? '');
    if ($host === '') {
        throw new InvalidArgumentException('URL is missing a host.');
    }
    if (isUrlHostBlocked($host)) {
        throw new InvalidArgumentException('This host is not allowed.');
    }
    return $url;
}

function htmlToPlainText(string $html): string {
    $html = preg_replace('/<script\b[^>]*>.*?<\/script>/is', '', $html);
    $html = preg_replace('/<style\b[^>]*>.*?<\/style>/is', '', $html);
    $html = preg_replace('/<noscript\b[^>]*>.*?<\/noscript>/is', '', $html);
    $text = strip_tags($html);
    $text = html_entity_decode($text, ENT_QUOTES | ENT_HTML5, 'UTF-8');
    $text = preg_replace("/[\r\n]+/", "\n", $text);
    $text = preg_replace('/[ \t\x0B\f]+/u', ' ', $text);
    $text = preg_replace("/\n{3,}/", "\n\n", $text);
    return trim($text);
}

function fetchUrlAsPlainText(string $url): string {
    $url = validatePublicHttpUrl($url);
    if ($url === '') {
        return '';
    }

    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_MAXREDIRS => 5,
        CURLOPT_CONNECTTIMEOUT => SCRAPE_CONNECT_TIMEOUT,
        CURLOPT_TIMEOUT => SCRAPE_TIMEOUT,
        CURLOPT_USERAGENT => 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
        CURLOPT_HTTPHEADER => [
            'Accept: text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
            'Accept-Language: de,en;q=0.8',
        ],
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS,
        CURLOPT_ENCODING => '',
    ]);

    $buf = '';
    curl_setopt($ch, CURLOPT_WRITEFUNCTION, static function ($ch, $chunk) use (&$buf) {
        $buf .= $chunk;
        if (strlen($buf) > SCRAPE_MAX_BYTES) {
            return 0;
        }
        return strlen($chunk);
    });

    $execOk = curl_exec($ch);
    $httpCode = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlErrno = (int)curl_errno($ch);
    $curlError = curl_error($ch);
    curl_close($ch);

    if ($execOk === false || $curlErrno !== 0) {
        throw new RuntimeException($curlError ?: 'Download failed.');
    }
    if (strlen($buf) > SCRAPE_MAX_BYTES) {
        throw new RuntimeException('The page is too large (max 2 MiB).');
    }
    if ($httpCode >= 400 || $httpCode === 0) {
        throw new RuntimeException('HTTP error ' . $httpCode);
    }
    if ($buf === '') {
        throw new RuntimeException('Empty response.');
    }

    return htmlToPlainText($buf);
}

$data = json_decode(file_get_contents('php://input'), true);
if (!is_array($data)) {
    jsonFail(400, 'Invalid JSON.');
}

$url1 = isset($data['url_1']) ? trim((string)$data['url_1']) : '';
$url2 = isset($data['url_2']) ? trim((string)$data['url_2']) : '';
$url3 = isset($data['url_3']) ? trim((string)$data['url_3']) : '';

$out1 = '';
$out2 = '';
$out3 = '';
$errors = [];

if ($url1 !== '') {
    try {
        $out1 = fetchUrlAsPlainText($url1);
    } catch (Throwable $e) {
        $errors['1'] = $e->getMessage();
    }
}
if ($url2 !== '') {
    try {
        $out2 = fetchUrlAsPlainText($url2);
    } catch (Throwable $e) {
        $errors['2'] = $e->getMessage();
    }
}
if ($url3 !== '') {
    try {
        $out3 = fetchUrlAsPlainText($url3);
    } catch (Throwable $e) {
        $errors['3'] = $e->getMessage();
    }
}

echo json_encode([
    'success' => true,
    'text_1' => $out1,
    'text_2' => $out2,
    'text_3' => $out3,
    'errors' => $errors,
], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
