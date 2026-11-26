<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\IDBConnection;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** One room per file: the database refuses a second, so two people opening a file at once end up in one room. */
class Version001000Date20261126 extends SimpleMigrationStep {
	public function __construct(
		private IDBConnection $db,
	) {
	}

	/** Rooms last one editing session, so the ones there are (maybe several of a file) can go. */
	public function preSchemaChange(IOutput $output, Closure $schemaClosure, array $options): void {
		foreach (['puteroffice_rooms', 'puteroffice_updates', 'puteroffice_presence'] as $table) {
			if ($this->db->tableExists($table)) {
				$this->db->getQueryBuilder()->delete($table)->executeStatement();
			}
		}
	}

	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();
		$t = $schema->getTable('puteroffice_rooms');
		if ($t->hasIndex('puteroffice_rooms_file')) {
			$t->dropIndex('puteroffice_rooms_file');
		}
		if (!$t->hasIndex('puteroffice_rooms_file_uq')) {
			$t->addUniqueIndex(['file_id'], 'puteroffice_rooms_file_uq');
		}
		return $schema;
	}
}
