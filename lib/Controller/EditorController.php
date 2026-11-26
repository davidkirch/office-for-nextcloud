<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Controller;

use OCA\Files\Event\LoadSidebar;
use OCA\PuterOffice\AppInfo\Application;
use OCP\App\IAppManager;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\ContentSecurityPolicy;
use OCP\AppFramework\Http\RedirectResponse;
use OCP\AppFramework\Http\TemplateResponse;
use OCP\EventDispatcher\IEventDispatcher;
use OCP\Files\File;
use OCP\Files\IRootFolder;
use OCP\IRequest;
use OCP\Util;

/**
 * The editor as a Nextcloud page: the header stays, the editor (served statically from editors/<name>/) runs
 * in an iframe, and Files' own sidebar (Sharing, Versions, Activity, Comments) opens beside it on this page.
 */
class EditorController extends Controller {
	private const EDITORS = ['xlsx' => 'spreadsheet', 'docx' => 'documents', 'pptx' => 'presentation'];

	public function __construct(
		IRequest $request,
		private IRootFolder $rootFolder,
		private IAppManager $appManager,
		private IEventDispatcher $eventDispatcher,
		private ?string $userId,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/edit')]
	public function edit(int $fileId, bool $frame = false): TemplateResponse|RedirectResponse {
		$userFolder = $this->rootFolder->getUserFolder($this->userId);
		$node = $userFolder->getFirstNodeById($fileId);
		$editor = $node instanceof File ? (self::EDITORS[strtolower(pathinfo($node->getName(), PATHINFO_EXTENSION))] ?? null) : null;
		if ($editor === null) {
			return new TemplateResponse('core', '404', [], TemplateResponse::RENDER_AS_GUEST, Http::STATUS_NOT_FOUND);
		}
		// The shim expects a home-relative launch path, even if the first folder is named after the user.
		$homePath = $userFolder->getRelativePath($node->getPath());
		$src = $this->appManager->getAppWebPath(Application::APP_ID) . "/editors/$editor/index.html?path=" . rawurlencode($homePath) . self::v($this->appManager);
		if ($frame) {
			// Nextcloud 33-34: src/files.js shows the editor itself, over Files, beside Files' sidebar.
			return new RedirectResponse($src);
		}

		$this->eventDispatcher->dispatchTyped(new LoadSidebar());
		Util::addScript(Application::APP_ID, 'puteroffice-host');

		$response = new TemplateResponse(Application::APP_ID, 'editor', [
			'src' => $src,
			'title' => $node->getName(),
		]);
		$csp = new ContentSecurityPolicy();
		$csp->addAllowedFrameDomain("'self'");
		$response->setContentSecurityPolicy($csp);
		return $response;
	}

	/** The app version on the editor's URL: a new release is a new cache entry for its index.html, also on nginx
	 * (where editors/.htaccess's no-cache does not apply). */
	public static function v(IAppManager $appManager): string {
		return '&v=' . rawurlencode($appManager->getAppVersion(Application::APP_ID));
	}
}
