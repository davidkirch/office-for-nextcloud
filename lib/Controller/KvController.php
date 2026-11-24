<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Controller;

use OCA\PuterOffice\AppInfo\Application;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\JSONResponse;
use OCP\Config\IUserConfig;
use OCP\IRequest;

/**
 * puter.kv for the editors: small per-user settings (theme, recent files, autocorrect…), kept as
 * Nextcloud user preferences so they follow the user across browsers. Values are opaque JSON strings.
 * Requests need the CSRF request token (no NoCSRFRequired), which the shim sends.
 */
class KvController extends Controller {
	private const MAX_VALUE = 65536; // settings, not documents

	public function __construct(
		IRequest $request,
		private IUserConfig $config,
		private ?string $userId,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'GET', url: '/kv')]
	public function get(string $key): JSONResponse {
		$value = $this->config->getValueString($this->userId, Application::APP_ID, self::slot($key), '', true);
		return new JSONResponse(['value' => $value === '' ? null : $value]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'PUT', url: '/kv')]
	public function set(string $key, string $value): JSONResponse {
		if (strlen($value) > self::MAX_VALUE) {
			return new JSONResponse(['error' => 'value too large'], Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
		}
		$this->config->setValueString($this->userId, Application::APP_ID, self::slot($key), $value, true);
		return new JSONResponse(['ok' => true]);
	}

	#[NoAdminRequired]
	#[FrontpageRoute(verb: 'DELETE', url: '/kv')]
	public function delete(string $key): JSONResponse {
		$this->config->deleteUserConfig($this->userId, Application::APP_ID, self::slot($key));
		return new JSONResponse(['ok' => true]);
	}

	/** Preference keys are at most 64 characters; the editors' keys can be longer (ids, fingerprints). */
	private static function slot(string $key): string {
		return strlen($key) <= 60 ? "kv:$key" : 'kv#' . sha1($key);
	}
}
