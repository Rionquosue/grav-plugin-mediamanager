<?php

declare(strict_types=1);

namespace Grav\Plugin\MediaManager;

/** YAML through Grav's wrapper when it is loaded, Symfony's parser otherwise. */
final class Yaml
{
    public static function parse(string $text): mixed
    {
        if (trim($text) === '') {
            return [];
        }
        try {
            return class_exists(\Grav\Common\Yaml::class)
                ? \Grav\Common\Yaml::parse($text)
                : \Symfony\Component\Yaml\Yaml::parse($text);
        } catch (\Throwable) {
            return [];
        }
    }

    public static function dump(array $data): string
    {
        return class_exists(\Grav\Common\Yaml::class)
            ? \Grav\Common\Yaml::dump($data, 4)
            : \Symfony\Component\Yaml\Yaml::dump($data, 4, 2);
    }
}
