<?php

declare(strict_types=1);

namespace Grav\Plugin\MediaManager;

/**
 * EXIF for the preview pane: read every tag PHP can, and edit or strip the
 * text tags of a JPEG without re-encoding the picture.
 *
 * Edits leave every existing byte of the EXIF block where it was and append a
 * new first directory (IFD0) plus the new text values at the end, then point
 * the header at the new directory. The camera directory, GPS directory,
 * maker notes and thumbnail keep their offsets, so nothing they point at
 * breaks. The old directory stays behind as unreferenced bytes.
 */
final class Exif
{
    /** IFD0 text tags the preview pane can edit: name => tag number. */
    public const EDITABLE = [
        'ImageDescription' => 0x010E,
        'Make' => 0x010F,
        'Model' => 0x0110,
        'Software' => 0x0131,
        'DateTime' => 0x0132,
        'Artist' => 0x013B,
        'Copyright' => 0x8298,
    ];

    private const TYPE_ASCII = 2;
    private const TYPE_SHORT = 3;
    private const TAG_ORIENTATION = 0x0112;

    /**
     * Readable tags, grouped by section, with binary values left out.
     *
     * @return array{sections: array<string, array<string, string>>, gps: ?array{lat: float, lng: float}, editable: list<string>, can_edit: bool}
     */
    public static function read(string $abs): array
    {
        $sections = [];
        $gps = null;
        $isJpeg = self::isJpeg($abs);
        if (function_exists('exif_read_data') && self::exifCapable($abs)) {
            set_error_handler(static fn() => true);
            try {
                $data = @exif_read_data($abs, null, true, false);
            } catch (\Throwable) {
                $data = false;
            } finally {
                restore_error_handler();
            }
            if (is_array($data)) {
                $count = 0;
                foreach ($data as $section => $tags) {
                    if (!is_array($tags) || in_array($section, ['THUMBNAIL', 'MAKERNOTE', 'FILE'], true)) {
                        continue;
                    }
                    foreach ($tags as $name => $value) {
                        if (++$count > 300 || !is_string($name) || $name === 'MakerNote' || str_starts_with($name, 'UndefinedTag')
                            || ($section === 'COMPUTED' && in_array($name, ['html', 'ByteOrderMotorola', 'IsColor'], true))) {
                            continue;
                        }
                        $text = self::text($value);
                        if ($text !== null) {
                            $sections[$section][$name] = $text;
                        }
                    }
                }
                $gps = self::gps($data['GPS'] ?? []);
            }
        }
        return [
            'sections' => $sections,
            'gps' => $gps,
            'editable' => array_keys(self::EDITABLE),
            'can_edit' => $isJpeg && is_writable($abs),
        ];
    }

    private static function exifCapable(string $abs): bool
    {
        $ext = strtolower(pathinfo($abs, PATHINFO_EXTENSION));
        return in_array($ext, ['jpg', 'jpeg', 'tif', 'tiff', 'webp', 'heic'], true);
    }

    private static function text(mixed $value): ?string
    {
        if (is_array($value)) {
            $parts = [];
            foreach ($value as $v) {
                $t = self::text($v);
                if ($t === null) {
                    return null;
                }
                $parts[] = $t;
            }
            return implode(', ', array_slice($parts, 0, 16));
        }
        if (is_int($value) || is_float($value)) {
            return (string) $value;
        }
        if (!is_string($value)) {
            return null;
        }
        $value = rtrim($value, "\0 ");
        if ($value === '' || !mb_check_encoding($value, 'UTF-8') || preg_match('/[\x00-\x08\x0e-\x1f]/', $value)) {
            return null;
        }
        return mb_substr($value, 0, 500);
    }

    /** @param array<string, mixed> $g */
    private static function gps(array $g): ?array
    {
        if (!isset($g['GPSLatitude'], $g['GPSLongitude']) || !is_array($g['GPSLatitude']) || !is_array($g['GPSLongitude'])) {
            return null;
        }
        $conv = function (array $parts): float {
            $out = 0.0;
            foreach (array_values($parts) as $i => $p) {
                $n = explode('/', (string) $p);
                $v = count($n) === 2 && (float) $n[1] != 0.0 ? (float) $n[0] / (float) $n[1] : (float) $n[0];
                $out += $v / (60 ** $i);
            }
            return $out;
        };
        $lat = $conv($g['GPSLatitude']) * ((($g['GPSLatitudeRef'] ?? 'N') === 'S') ? -1 : 1);
        $lng = $conv($g['GPSLongitude']) * ((($g['GPSLongitudeRef'] ?? 'E') === 'W') ? -1 : 1);
        return ['lat' => round($lat, 6), 'lng' => round($lng, 6)];
    }

    public static function isJpeg(string $abs): bool
    {
        $h = @fopen($abs, 'rb');
        if (!$h) {
            return false;
        }
        $sig = fread($h, 3);
        fclose($h);
        return $sig === "\xFF\xD8\xFF";
    }

    // ------------------------------------------------------------------
    // JPEG segments
    // ------------------------------------------------------------------

    /**
     * Split a JPEG into its header segments and the rest (from SOS on).
     *
     * @return array{segments: list<array{marker: int, data: string}>, tail: string}
     */
    public static function segments(string $bytes): array
    {
        if (strncmp($bytes, "\xFF\xD8", 2) !== 0) {
            throw new MediaException('Not a JPEG file.', 422);
        }
        $pos = 2;
        $len = strlen($bytes);
        $segments = [];
        while ($pos + 4 <= $len) {
            if ($bytes[$pos] !== "\xFF") {
                throw new MediaException('The JPEG structure is damaged.', 422);
            }
            $marker = ord($bytes[$pos + 1]);
            if ($marker === 0xFF) { // fill byte
                $pos++;
                continue;
            }
            if ($marker === 0xDA || $marker === 0xD9) { // start of scan / end of image
                return ['segments' => $segments, 'tail' => substr($bytes, $pos)];
            }
            $size = unpack('n', substr($bytes, $pos + 2, 2))[1];
            if ($size < 2 || $pos + 2 + $size > $len) {
                throw new MediaException('The JPEG structure is damaged.', 422);
            }
            $segments[] = ['marker' => $marker, 'data' => substr($bytes, $pos + 4, $size - 2)];
            $pos += 2 + $size;
        }
        throw new MediaException('The JPEG has no image data.', 422);
    }

    /** @param list<array{marker: int, data: string}> $segments */
    public static function assemble(array $segments, string $tail): string
    {
        $out = "\xFF\xD8";
        foreach ($segments as $s) {
            $size = strlen($s['data']) + 2;
            if ($size > 0xFFFF) {
                throw new MediaException('A JPEG segment would be too large.', 422);
            }
            $out .= "\xFF" . chr($s['marker']) . pack('n', $size) . $s['data'];
        }
        return $out . $tail;
    }

    private static function isExifSegment(array $s): bool
    {
        return $s['marker'] === 0xE1 && strncmp($s['data'], "Exif\0\0", 6) === 0;
    }

    // ------------------------------------------------------------------
    // Edit
    // ------------------------------------------------------------------

    /**
     * Set or clear IFD0 text tags. A value of '' or null removes the tag.
     *
     * @param array<string, ?string> $changes tag name => value
     */
    public static function write(string $abs, array $changes): void
    {
        $tags = [];
        foreach ($changes as $name => $value) {
            if (!isset(self::EDITABLE[$name])) {
                throw new MediaException("EXIF tag '{$name}' can't be edited here.", 422);
            }
            $value = $value === null ? '' : (string) $value;
            if (strlen($value) > 2000 || !mb_check_encoding($value, 'UTF-8') || preg_match('/[\x00-\x08\x0b-\x1f\x7f]/', $value)) {
                throw new MediaException("The value for {$name} has characters EXIF can't hold.", 422);
            }
            if ($name === 'DateTime' && $value !== '' && !preg_match('/^\d{4}:\d{2}:\d{2} \d{2}:\d{2}:\d{2}$/', $value)) {
                throw new MediaException('DateTime must look like 2026:12:08 14:30:00.', 422);
            }
            $tags[self::EDITABLE[$name]] = $value;
        }
        self::rewrite($abs, function (?string $tiff) use ($tags): ?string {
            return self::editTiff($tiff ?? self::emptyTiff(), $tags);
        });
    }

    /**
     * Remove the EXIF block. The orientation is kept (in a new, minimal
     * block) so the picture doesn't turn on its side.
     */
    public static function strip(string $abs): void
    {
        self::rewrite($abs, function (?string $tiff): ?string {
            if ($tiff === null) {
                return null;
            }
            $orientation = self::orientation($tiff);
            if ($orientation === null || $orientation === 1) {
                return null;
            }
            return self::editTiff(self::emptyTiff(), [self::TAG_ORIENTATION => $orientation]);
        });
    }

    /** @param callable(?string): ?string $edit gets the TIFF body (null if none), returns the new one (null = none) */
    private static function rewrite(string $abs, callable $edit): void
    {
        $bytes = (string) @file_get_contents($abs);
        ['segments' => $segments, 'tail' => $tail] = self::segments($bytes);
        $tiff = null;
        $at = null;
        foreach ($segments as $i => $s) {
            if (self::isExifSegment($s)) {
                if ($at === null) {
                    $tiff = substr($s['data'], 6);
                    $at = $i;
                }
            }
        }
        $newTiff = $edit($tiff);
        // Drop every EXIF segment, then put the new one back where the first was
        // (or after JFIF's APP0 when there was none).
        $kept = [];
        $insertAt = null;
        foreach ($segments as $i => $s) {
            if (self::isExifSegment($s)) {
                if ($i === $at) {
                    $insertAt = count($kept);
                }
                continue;
            }
            $kept[] = $s;
        }
        if ($newTiff !== null) {
            if ($insertAt === null) {
                $insertAt = ($kept[0]['marker'] ?? 0) === 0xE0 ? 1 : 0;
            }
            array_splice($kept, $insertAt, 0, [['marker' => 0xE1, 'data' => "Exif\0\0" . $newTiff]]);
        }
        $out = self::assemble($kept, $tail);
        MediaFiles::atomicWrite($abs, $out);
    }

    private static function emptyTiff(): string
    {
        // Intel byte order, magic 42, IFD0 at 8 with no entries and no next IFD.
        return "II*\0" . pack('V', 8) . pack('v', 0) . pack('V', 0);
    }

    /**
     * @param array<int, string|int> $tags tag => text ('' removes), or int for SHORT
     */
    public static function editTiff(string $tiff, array $tags): string
    {
        $le = substr($tiff, 0, 2) === 'II';
        if (!$le && substr($tiff, 0, 2) !== 'MM') {
            throw new MediaException('The EXIF block is damaged.', 422);
        }
        $u16 = fn(int $o): int => unpack($le ? 'v' : 'n', substr($tiff, $o, 2))[1];
        $u32 = fn(int $o): int => unpack($le ? 'V' : 'N', substr($tiff, $o, 4))[1];
        $p16 = fn(int $v): string => pack($le ? 'v' : 'n', $v);
        $p32 = fn(int $v): string => pack($le ? 'V' : 'N', $v);

        if ($u16(2) !== 42) {
            throw new MediaException('The EXIF block is damaged.', 422);
        }
        $ifd = $u32(4);
        if ($ifd + 2 > strlen($tiff)) {
            throw new MediaException('The EXIF block is damaged.', 422);
        }
        $count = $u16($ifd);
        if ($ifd + 2 + $count * 12 + 4 > strlen($tiff)) {
            throw new MediaException('The EXIF block is damaged.', 422);
        }
        $entries = [];
        for ($i = 0; $i < $count; $i++) {
            $raw = substr($tiff, $ifd + 2 + $i * 12, 12);
            $entries[$u16($ifd + 2 + $i * 12)] = $raw;
        }
        $next = $u32($ifd + 2 + $count * 12);

        $body = $tiff;
        foreach ($tags as $tag => $value) {
            if (is_int($value)) {
                $entries[$tag] = $p16($tag) . $p16(self::TYPE_SHORT) . $p32(1) . $p16($value) . "\0\0";
                continue;
            }
            if ($value === '') {
                unset($entries[$tag]);
                continue;
            }
            $data = $value . "\0";
            $n = strlen($data);
            if ($n <= 4) {
                $entries[$tag] = $p16($tag) . $p16(self::TYPE_ASCII) . $p32($n) . str_pad($data, 4, "\0");
            } else {
                if (strlen($body) % 2) {
                    $body .= "\0";
                }
                $offset = strlen($body);
                $body .= $data;
                $entries[$tag] = $p16($tag) . $p16(self::TYPE_ASCII) . $p32($n) . $p32($offset);
            }
        }
        ksort($entries);
        if (strlen($body) % 2) {
            $body .= "\0";
        }
        $newIfd = strlen($body);
        $body .= $p16(count($entries)) . implode('', $entries) . $p32($next);
        $body = substr($body, 0, 4) . $p32($newIfd) . substr($body, 8);
        if (strlen($body) + 8 > 0xFFFF) {
            throw new MediaException('The EXIF block would grow past the 64 KB a JPEG allows.', 422);
        }
        return $body;
    }

    private static function orientation(string $tiff): ?int
    {
        $le = substr($tiff, 0, 2) === 'II';
        if (strlen($tiff) < 8) {
            return null;
        }
        $u16 = fn(int $o): int => unpack($le ? 'v' : 'n', substr($tiff, $o, 2))[1];
        $u32 = fn(int $o): int => unpack($le ? 'V' : 'N', substr($tiff, $o, 4))[1];
        $ifd = $u32(4);
        if ($ifd + 2 > strlen($tiff)) {
            return null;
        }
        $count = $u16($ifd);
        for ($i = 0; $i < $count && $ifd + 14 + $i * 12 <= strlen($tiff); $i++) {
            $o = $ifd + 2 + $i * 12;
            if ($u16($o) === self::TAG_ORIENTATION) {
                return $u16($o + 8);
            }
        }
        return null;
    }
}
