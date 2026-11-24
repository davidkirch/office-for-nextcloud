<?php

declare(strict_types=1);

namespace OCA\PuterOffice\AppInfo;

use OCA\Files\Event\LoadAdditionalScriptsEvent;
use OCA\PuterOffice\Listener\LoadFilesScripts;
use OCA\PuterOffice\Listener\TemplateListener;
use OCP\AppFramework\App;
use OCP\AppFramework\Bootstrap\IBootContext;
use OCP\AppFramework\Bootstrap\IBootstrap;
use OCP\AppFramework\Bootstrap\IRegistrationContext;
use OCP\Files\Template\FileCreatedFromTemplateEvent;
use OCP\Files\Template\RegisterTemplateCreatorEvent;

class Application extends App implements IBootstrap {
	public const APP_ID = 'puteroffice';

	public function __construct() {
		parent::__construct(self::APP_ID);
	}

	public function register(IRegistrationContext $context): void {
		$context->registerEventListener(LoadAdditionalScriptsEvent::class, LoadFilesScripts::class);
		$context->registerEventListener(\OCA\Files_Sharing\Event\BeforeTemplateRenderedEvent::class, LoadFilesScripts::class);
		$context->registerEventListener(RegisterTemplateCreatorEvent::class, TemplateListener::class);
		$context->registerEventListener(FileCreatedFromTemplateEvent::class, TemplateListener::class);
	}

	public function boot(IBootContext $context): void {
	}
}
