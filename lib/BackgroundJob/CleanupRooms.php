<?php

declare(strict_types=1);

namespace OCA\PuterOffice\BackgroundJob;

use OCA\PuterOffice\Controller\CollabController;
use OCP\AppFramework\Utility\ITimeFactory;
use OCP\BackgroundJob\TimedJob;
use OCP\IDBConnection;

/** Removes rooms nobody closed (a crash, a lost connection) with their update logs: stopped, or started over an hour ago and nobody in them. */
class CleanupRooms extends TimedJob {
	public function __construct(
		ITimeFactory $time,
		private IDBConnection $db,
	) {
		parent::__construct($time);
		$this->setInterval(3600);
		$this->setTimeSensitivity(self::TIME_INSENSITIVE);
	}

	protected function run($argument): void {
		CollabController::sweep($this->db, $this->time->getTime() * 1000, 3_600_000);
	}
}
