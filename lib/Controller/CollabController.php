<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Controller;

use OCA\PuterOffice\AppInfo\Application;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\DB\Exception as DBException;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\Files\IRootFolder;
use OCP\Files\Node;
use OCP\Files\NotFoundException;
use OCP\IDBConnection;
use OCP\IRequest;
use OCP\IUserSession;

/**
 * Live co-editing rooms for the editors, in place of the room worker each owner runs on Puter
 * (documents/src/collab/server/service.js upstream), speaking the same request/response protocol
 * through overrides/<editor>/src/collab/api.js.
 *
 * One room per file while people have it open: whoever opens it first starts the room from the file,
 * everyone after joins it. Access is the file's: whoever can open it can follow the room, whoever can
 * change it is an "owner" (edits; the editors elect one owner tab to save the file). Invitations and
 * roles are Nextcloud's sharing, so the worker's invite/role ops are refused.
 *
 * Unlike the worker, the room does not run Yjs: it keeps updates as an opaque numbered log, and the
 * client merges what it receives. ponytail: no compaction — a room lives only while people are in it
 * (BackgroundJob\CleanupRooms removes the ones left behind), so its log is one session's edits; checkpoint like
 * service.js (every 100 updates, done by a client: the server cannot merge Yjs) if sessions get long.
 */
class CollabController extends Controller {
	private const PRESENCE_TTL = 30_000;   // ms, as protocol.js
	private const START_GRACE = 60_000;    // a room just started counts as open while its starter joins
	private const MAX_UPDATE = 8_000_000;  // base64 characters, as protocol.js
	private const ID = '/^[a-zA-Z0-9_-]{1,100}$/';

	public function __construct(
		IRequest $request,
		private IDBConnection $db,
		private IRootFolder $rootFolder,
		private IUserSession $userSession,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'POST', url: '/collab')]
	public function api(string $op = '', string $room = ''): JSONResponse {
		$user = $this->userSession->getUser();
		if ($user === null) {
			return self::fail(401, 'Sign in to continue.');
		}
		$uid = $user->getUID();
		$now = (int)(microtime(true) * 1000);
		try {
			if ($op === 'find') {
				return new JSONResponse(['room' => $this->openRoom($this->file($uid, (string)$this->request->getParam('path'))->getId(), $now)]);
			}
			if (!preg_match(self::ID, $room)) {
				return self::fail(400, 'Invalid identifier.');
			}
			if ($op === 'create') {
				return $this->create($uid, $room, $now);
			}
			$meta = $this->meta($room);
			$file = $this->access($uid, (int)$meta['file_id']);
			$role = $file->isUpdateable() ? 'owner' : 'viewer';
			switch ($op) {
				case 'join':
					return new JSONResponse(['room' => $room, 'name' => $meta['name'], 'role' => $role,
						'user' => ['uuid' => $uid, 'username' => $user->getDisplayName()],
						'owner' => $meta['owner'], 'ownerName' => $meta['owner'], 'serverTime' => $now]);
				case 'sync':
					return $this->sync($room, $uid, $user->getDisplayName(), $role, $now);
				case 'commit':
					if ($role !== 'owner') {
						return self::fail(403, 'You can only view this shared document.');
					}
					return $this->commit($room, $uid);
				case 'leave':
					$qb = $this->db->getQueryBuilder();
					$qb->delete('puteroffice_presence')
						->where($qb->expr()->eq('room', $qb->createNamedParameter($room)))
						->andWhere($qb->expr()->eq('session', $qb->createNamedParameter((string)$this->request->getParam('session'))))
						->andWhere($qb->expr()->eq('user', $qb->createNamedParameter($uid)))
						->executeStatement();
					return new JSONResponse(['ok' => true]);
				case 'members':
					$members = [];
					foreach ($this->roster($room, $now) as $p) {
						$members[$p['user']] = ['uuid' => $p['user'], 'username' => $p['name'], 'role' => $p['role']];
					}
					return new JSONResponse(['members' => array_values($members), 'named' => [], 'invites' => 0]);
				case 'stop':
					if ($role !== 'owner') {
						return self::fail(403, 'Only people who can edit the file can stop sharing it.');
					}
					$qb = $this->db->getQueryBuilder();
					$qb->update('puteroffice_rooms')->set('closed', $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT))
						->where($qb->expr()->eq('room', $qb->createNamedParameter($room)))->executeStatement();
					return new JSONResponse(['ok' => true]);
				case 'invite': case 'invite-user': case 'revoke-invites': case 'role':
					return self::fail(400, 'Share the file in Nextcloud: everyone who can open it can edit it together.');
				case 'base':
					return self::fail(404, 'Open the file from Nextcloud to join its shared editing.');
			}
			return self::fail(400, 'Unknown request.');
		} catch (CollabFailure $e) {
			return self::fail($e->getCode(), $e->getMessage());
		}
	}

	/* ---------- Access ---------- */

	/** A file in the user's home by path, which they can change (starting a room writes it in the end). */
	private function file(string $uid, string $path): Node {
		try {
			return $this->rootFolder->getUserFolder($uid)->get($path);
		} catch (NotFoundException) {
			throw new CollabFailure('This file does not exist.', 404);
		}
	}

	/** The user's view of a room's file: they can open it, or they have no access to the room. */
	private function access(string $uid, int $fileId): Node {
		$node = $this->rootFolder->getUserFolder($uid)->getFirstNodeById($fileId);
		if ($node === null || !$node->isReadable()) {
			throw new CollabFailure('You do not have access to this shared document.', 403);
		}
		return $node;
	}

	private function meta(string $room): array {
		$qb = $this->db->getQueryBuilder();
		$row = $qb->select('*')->from('puteroffice_rooms')
			->where($qb->expr()->eq('room', $qb->createNamedParameter($room)))
			->executeQuery()->fetch();
		if (!$row) {
			throw new CollabFailure('This shared document does not exist.', 404);
		}
		if ($row['closed'] !== null) {
			throw new CollabFailure('Sharing of this document stopped.', 410);
		}
		return $row;
	}

	/** The room open for a file: not stopped, and someone is in it (or it has just started). */
	private function openRoom(int $fileId, int $now): ?string {
		$qb = $this->db->getQueryBuilder();
		$rows = $qb->select('room', 'created')->from('puteroffice_rooms')
			->where($qb->expr()->eq('file_id', $qb->createNamedParameter($fileId, IQueryBuilder::PARAM_INT)))
			->andWhere($qb->expr()->isNull('closed'))
			->orderBy('created', 'DESC')
			->executeQuery()->fetchAll();
		foreach ($rows as $row) {
			if ((int)$row['created'] > $now - self::START_GRACE || $this->roster($row['room'], $now)) {
				return $row['room'];
			}
		}
		return null;
	}

	/* ---------- Requests ---------- */

	private function create(string $uid, string $room, int $now): JSONResponse {
		$file = $this->file($uid, (string)$this->request->getParam('path'));
		if (!$file->isUpdateable()) {
			throw new CollabFailure('This document is open read-only, so it cannot be edited together.', 403);
		}
		$initial = $this->request->getParam('initial');
		if (!is_string($initial) || strlen($initial) > self::MAX_UPDATE || !preg_match('#^[A-Za-z0-9+/]*={0,2}$#', $initial)) {
			throw new CollabFailure('Invalid initial document.', 400);
		}
		// One room per file (unique file_id): clear this file's room if it is over, then start ours. Of two people
		// opening the file at once, one insert wins; the other is told the winner's room and joins it.
		self::sweep($this->db, $now, self::START_GRACE, $file->getId());
		// The room appears together with its first update, so whoever joins it at once never finds it empty.
		$this->db->beginTransaction();
		try {
			$qb = $this->db->getQueryBuilder();
			$qb->insert('puteroffice_rooms')->values([
				'room' => $qb->createNamedParameter($room),
				'file_id' => $qb->createNamedParameter($file->getId(), IQueryBuilder::PARAM_INT),
				'owner' => $qb->createNamedParameter($uid),
				'name' => $qb->createNamedParameter(mb_substr((string)$this->request->getParam('name', ''), 0, 200)),
				'created' => $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT),
			])->executeStatement();
			$this->append($room, $uid, $initial);
			$this->db->commit();
		} catch (DBException $e) {
			$this->db->rollBack();
			if ($e->getReason() !== DBException::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
				throw $e;
			}
			// The file's room is open (or this very room was created by a retried request): join it. room is null
			// only if that room ended in between; then starting again works.
			return new JSONResponse(['message' => 'Someone has just started editing this file. Open it again to join them.',
				'room' => $this->openRoom($file->getId(), $now)], 409);
		}
		return new JSONResponse(['room' => $room]);
	}

	private function sync(string $room, string $uid, string $name, string $role, int $now): JSONResponse {
		$p = $this->request->getParam('presence');
		if (is_array($p) && preg_match(self::ID, (string)($p['session'] ?? '')) && strlen(json_encode($p)) < 4000) {
			$this->presence($room, (string)$p['session'], $uid, $name, $role, $p, $now);
		}
		$since = max(0, (int)$this->request->getParam('since', 0));
		$qb = $this->db->getQueryBuilder();
		$rows = $qb->select('seq', 'data')->from('puteroffice_updates')
			->where($qb->expr()->eq('room', $qb->createNamedParameter($room)))
			->andWhere($qb->expr()->gt('seq', $qb->createNamedParameter($since, IQueryBuilder::PARAM_INT)))
			->orderBy('seq')
			->executeQuery()->fetchAll();
		return new JSONResponse([
			'updates' => array_column($rows, 'data'),
			'seq' => $rows ? (int)end($rows)['seq'] : $since,
			'role' => $role,
			'roster' => $this->roster($room, $now),
			'serverTime' => $now,
		]);
	}

	private function commit(string $room, string $uid): JSONResponse {
		$update = $this->request->getParam('update');
		if (!is_string($update) || strlen($update) > self::MAX_UPDATE || !preg_match('#^[A-Za-z0-9+/]*={0,2}$#', $update)) {
			throw new CollabFailure('This change is too large to save.', 413);
		}
		return new JSONResponse(['seq' => $this->append($room, $uid, $update)]);
	}

	/**
	 * Number an update after the room's last one. Numbers are dense and taken in commit order: an insert
	 * racing another for the same number fails on the primary key and takes the next, so a reader never
	 * sees a number before the ones below it.
	 */
	private function append(string $room, string $uid, string $data): int {
		for ($attempt = 0; ; $attempt++) {
			$qb = $this->db->getQueryBuilder();
			$last = (int)$qb->select($qb->func()->max('seq'))->from('puteroffice_updates')
				->where($qb->expr()->eq('room', $qb->createNamedParameter($room)))
				->executeQuery()->fetchOne();
			try {
				$qb = $this->db->getQueryBuilder();
				$qb->insert('puteroffice_updates')->values([
					'room' => $qb->createNamedParameter($room),
					'seq' => $qb->createNamedParameter($last + 1, IQueryBuilder::PARAM_INT),
					'user' => $qb->createNamedParameter($uid),
					'data' => $qb->createNamedParameter($data),
				])->executeStatement();
				return $last + 1;
			} catch (DBException $e) {
				if ($e->getReason() !== DBException::REASON_UNIQUE_CONSTRAINT_VIOLATION || $attempt >= 20) {
					throw $e;
				}
			}
		}
	}

	/** This session's caret and name, stamped with who sent it and their role (the editors trust only those). */
	private function presence(string $room, string $session, string $uid, string $name, string $role, array $p, int $now): void {
		$data = json_encode(['name' => mb_substr($name, 0, 80), 'role' => $role, 'at' => $now] + $p);
		$expires = $now + self::PRESENCE_TTL;
		$qb = $this->db->getQueryBuilder();
		$owner = $qb->select('user')->from('puteroffice_presence')
			->where($qb->expr()->eq('room', $qb->createNamedParameter($room)))
			->andWhere($qb->expr()->eq('session', $qb->createNamedParameter($session)))
			->executeQuery()->fetchOne();
		if ($owner !== false && $owner !== $uid) {
			throw new CollabFailure('Session belongs to another participant.', 409);
		}
		$qb = $this->db->getQueryBuilder();
		if ($owner === false) {
			$qb->insert('puteroffice_presence')->values([
				'room' => $qb->createNamedParameter($room), 'session' => $qb->createNamedParameter($session),
				'user' => $qb->createNamedParameter($uid), 'data' => $qb->createNamedParameter($data),
				'expires' => $qb->createNamedParameter($expires, IQueryBuilder::PARAM_INT),
			]);
		} else {
			$qb->update('puteroffice_presence')->set('data', $qb->createNamedParameter($data))
				->set('expires', $qb->createNamedParameter($expires, IQueryBuilder::PARAM_INT))
				->where($qb->expr()->eq('room', $qb->createNamedParameter($room)))
				->andWhere($qb->expr()->eq('session', $qb->createNamedParameter($session)));
		}
		try {
			$qb->executeStatement();
		} catch (DBException $e) {
			if ($e->getReason() !== DBException::REASON_UNIQUE_CONSTRAINT_VIOLATION) {
				throw $e;
			}
		}
	}

	/** Who is in a room now: presence entries not yet lapsed (lapsed ones are dropped). */
	private function roster(string $room, int $now): array {
		$qb = $this->db->getQueryBuilder();
		$qb->delete('puteroffice_presence')
			->where($qb->expr()->eq('room', $qb->createNamedParameter($room)))
			->andWhere($qb->expr()->lt('expires', $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT)))
			->executeStatement();
		$qb = $this->db->getQueryBuilder();
		$rows = $qb->select('user', 'data')->from('puteroffice_presence')
			->where($qb->expr()->eq('room', $qb->createNamedParameter($room)))
			->executeQuery()->fetchAll();
		return array_map(static fn ($r) => ['user' => $r['user']] + json_decode($r['data'], true), $rows);
	}

	/**
	 * Delete rooms that are over, with their updates and presence: stopped, or nobody in them (no presence still
	 * valid) and started more than $grace ms ago. Their changes were saved to the file by the tab that saved.
	 * $fileId: only that file's room (starting a room); null: all, plus updates and presence left by requests that
	 * raced a room's deletion (CleanupRooms).
	 */
	public static function sweep(IDBConnection $db, int $now, int $grace, ?int $fileId = null): void {
		$qb = $db->getQueryBuilder();
		$qb->selectDistinct('r.room')->from('puteroffice_rooms', 'r')
			->leftJoin('r', 'puteroffice_presence', 'p', $qb->expr()->andX(
				$qb->expr()->eq('p.room', 'r.room'),
				$qb->expr()->gte('p.expires', $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT))))
			->where($qb->expr()->orX(
				$qb->expr()->isNotNull('r.closed'),
				$qb->expr()->andX(
					$qb->expr()->lte('r.created', $qb->createNamedParameter($now - $grace, IQueryBuilder::PARAM_INT)),
					$qb->expr()->isNull('p.room'))));
		if ($fileId !== null) {
			$qb->andWhere($qb->expr()->eq('r.file_id', $qb->createNamedParameter($fileId, IQueryBuilder::PARAM_INT)));
		}
		$rooms = $qb->executeQuery()->fetchAll(\PDO::FETCH_COLUMN);
		foreach (array_chunk($rooms, 1000) as $chunk) {
			foreach (['puteroffice_rooms', 'puteroffice_updates', 'puteroffice_presence'] as $table) {
				$qb = $db->getQueryBuilder();
				$qb->delete($table)->where($qb->expr()->in('room', $qb->createNamedParameter($chunk, IQueryBuilder::PARAM_STR_ARRAY)))->executeStatement();
			}
		}
		if ($fileId === null) {
			foreach (['puteroffice_updates', 'puteroffice_presence'] as $table) {
				$sub = $db->getQueryBuilder();
				$sub->select('room')->from('puteroffice_rooms');
				$qb = $db->getQueryBuilder();
				$qb->delete($table)->where($qb->expr()->notIn('room', $qb->createFunction($sub->getSQL())))->executeStatement();
			}
		}
	}

	private static function fail(int $status, string $message): JSONResponse {
		return new JSONResponse(['message' => $message], $status);
	}
}

/** @internal */
class CollabFailure extends \RuntimeException {
}
