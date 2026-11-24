<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Migration;

use Closure;
use OCP\DB\ISchemaWrapper;
use OCP\DB\Types;
use OCP\Migration\IOutput;
use OCP\Migration\SimpleMigrationStep;

/** Live co-editing rooms (CollabController): a room per open file, its numbered updates, who is in it. */
class Version000910Date20261124 extends SimpleMigrationStep {
	public function changeSchema(IOutput $output, Closure $schemaClosure, array $options): ?ISchemaWrapper {
		/** @var ISchemaWrapper $schema */
		$schema = $schemaClosure();

		if (!$schema->hasTable('puteroffice_rooms')) {
			$t = $schema->createTable('puteroffice_rooms');
			$t->addColumn('room', Types::STRING, ['length' => 100]);
			$t->addColumn('file_id', Types::BIGINT);
			$t->addColumn('owner', Types::STRING, ['length' => 64]);
			$t->addColumn('name', Types::STRING, ['length' => 200, 'default' => '']);
			$t->addColumn('created', Types::BIGINT);
			$t->addColumn('closed', Types::BIGINT, ['notnull' => false]);
			$t->setPrimaryKey(['room']);
			$t->addIndex(['file_id'], 'puteroffice_rooms_file');
		}
		if (!$schema->hasTable('puteroffice_updates')) {
			$t = $schema->createTable('puteroffice_updates');
			$t->addColumn('room', Types::STRING, ['length' => 100]);
			$t->addColumn('seq', Types::BIGINT);
			$t->addColumn('user', Types::STRING, ['length' => 64]);
			$t->addColumn('data', Types::TEXT); // base64 Yjs update, up to 8 MB
			$t->setPrimaryKey(['room', 'seq']);
		}
		if (!$schema->hasTable('puteroffice_presence')) {
			$t = $schema->createTable('puteroffice_presence');
			$t->addColumn('room', Types::STRING, ['length' => 100]);
			$t->addColumn('session', Types::STRING, ['length' => 100]);
			$t->addColumn('user', Types::STRING, ['length' => 64]);
			$t->addColumn('data', Types::TEXT);
			$t->addColumn('expires', Types::BIGINT);
			$t->setPrimaryKey(['room', 'session']);
		}
		return $schema;
	}
}
