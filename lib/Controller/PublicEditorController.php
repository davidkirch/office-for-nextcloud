<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Controller;

use OCA\PuterOffice\AppInfo\Application;
use OCP\App\IAppManager;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\PublicPage;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\Template\PublicTemplateResponse;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\AppFramework\PublicShareController;
use OCP\DB\QueryBuilder\IQueryBuilder;
use OCP\Files\File;
use OCP\Files\Folder;
use OCP\Files\NotFoundException;
use OCP\IDBConnection;
use OCP\IRequest;
use OCP\ISession;
use OCP\Share\Exceptions\ShareNotFound;
use OCP\Share\IManager;
use OCP\Share\IShare;

/**
 * The editor for a public link (/apps/puteroffice/s/{token}?path=…): Nextcloud's public page with the editor in
 * an iframe, reading and writing through the share's public WebDAV. As a PublicShareController it gets core's
 * token and password checks: a password-protected link opens only once the password was given on its page.
 */
class PublicEditorController extends PublicShareController {
	private const EDITORS = ['xlsx' => 'spreadsheet', 'docx' => 'documents', 'pptx' => 'presentation'];
	private ?IShare $share = null;

	public function __construct(
		IRequest $request,
		ISession $session,
		private IManager $shareManager,
		private IAppManager $appManager,
		private IDBConnection $db,
	) {
		parent::__construct(Application::APP_ID, $request, $session);
	}

	private function share(): ?IShare {
		try {
			return $this->share ??= $this->shareManager->getShareByToken($this->getToken());
		} catch (ShareNotFound) {
			return null;
		}
	}

	public function isValidToken(): bool {
		return in_array($this->share()?->getShareType(), [IShare::TYPE_LINK, IShare::TYPE_EMAIL], true);
	}

	protected function getPasswordHash(): ?string {
		return $this->share()?->getPassword();
	}

	protected function isPasswordProtected(): bool {
		return $this->share()?->getPassword() !== null;
	}

	#[PublicPage]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/s/{token}')]
	public function edit(string $token, string $path = ''): TemplateResponse {
		$root = $this->share()->getNode();
		try {
			// A file link is the file itself; in a folder link, `path` is relative to the shared folder.
			$file = $root instanceof Folder ? $root->get(ltrim($path, '/')) : $root;
		} catch (NotFoundException) {
			$file = null;
		}
		$editor = $file instanceof File ? (self::EDITORS[strtolower(pathinfo($file->getName(), PATHINFO_EXTENSION))] ?? null) : null;
		if ($editor === null) {
			return new TemplateResponse('core', '404', [], TemplateResponse::RENDER_AS_GUEST, Http::STATUS_NOT_FOUND);
		}
		$params = $root instanceof Folder
			? ['share' => $token, 'path' => $root->getRelativePath($file->getPath())]
			: ['share' => $token, 'path' => '/' . $file->getName(), 'file' => '1'];
		if ($this->hasActiveRoom($file->getId())) {
			$params['ro'] = '1';
		}
		$query = http_build_query($params, '', '&', PHP_QUERY_RFC3986);

		$response = new PublicTemplateResponse(Application::APP_ID, 'editor', [
			'src' => $this->appManager->getAppWebPath(Application::APP_ID) . "/editors/$editor/index.html?$query" . EditorController::v($this->appManager),
			'title' => $file->getName(),
		]);
		$response->setHeaderTitle($file->getName());
		$csp = new ContentSecurityPolicy();
		$csp->addAllowedFrameDomain("'self'");
		$response->setContentSecurityPolicy($csp);
		return $response;
	}

	/** Guests edit outside the room, so an active roster makes this launch read-only. */
	private function hasActiveRoom(int $fileId): bool {
		$qb = $this->db->getQueryBuilder();
		$now = (int)(microtime(true) * 1000);
		$result = $qb->select('r.room')->from('puteroffice_rooms', 'r')
			->innerJoin('r', 'puteroffice_presence', 'p', $qb->expr()->eq('r.room', 'p.room'))
			->where($qb->expr()->eq('r.file_id', $qb->createNamedParameter($fileId, IQueryBuilder::PARAM_INT)))
			->andWhere($qb->expr()->isNull('r.closed'))
			->andWhere($qb->expr()->gt('p.expires', $qb->createNamedParameter($now, IQueryBuilder::PARAM_INT)))
			->setMaxResults(1)
			->executeQuery();
		$active = $result->fetchOne() !== false;
		$result->closeCursor();
		return $active;
	}
}
