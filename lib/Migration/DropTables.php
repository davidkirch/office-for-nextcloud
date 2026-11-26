<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Migration;

use OCA\PuterOffice\AppInfo\Application;
use OCP\IDBConnection;
use OCP\Migration\IOutput;
use OCP\Migration\IRepairStep;

/**
 * Uninstall: the live co-editing tables go. Nextcloud runs uninstall steps on every disable (AppManager::disableApp,
 * which `occ app:remove` calls unless --keep-data), so the app's migrations are forgotten too: enabling it again
 * creates the tables afresh. Rooms last one editing session, so nothing kept is lost.
 */
class DropTables implements IRepairStep {
	public function __construct(
		private IDBConnection $db,
	) {
	}

	public function getName(): string {
		return 'Remove the live co-editing tables';
	}

	public function run(IOutput $output): void {
		foreach (['puteroffice_rooms', 'puteroffice_updates', 'puteroffice_presence'] as $table) {
			if ($this->db->tableExists($table)) {
				$this->db->dropTable($table);
			}
		}
		$qb = $this->db->getQueryBuilder();
		$qb->delete('migrations')->where($qb->expr()->eq('app', $qb->createNamedParameter(Application::APP_ID)))->executeStatement();
	}
}
