<?php

declare(strict_types=1);

namespace Grav\Plugin\MediaManager;

/** A media operation the caller asked for that can't be done; carries an HTTP status. */
final class MediaException extends \RuntimeException
{
    /** @param array<string, mixed> $context */
    public function __construct(string $message, private int $status = 422, private array $context = [])
    {
        parent::__construct($message, $status);
    }

    public function status(): int
    {
        return $this->status;
    }

    /** @return array<string, mixed> */
    public function context(): array
    {
        return $this->context;
    }
}
