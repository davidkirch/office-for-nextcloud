<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Listener;

use OCA\Files\Event\LoadAdditionalScriptsEvent;
use OCA\Files_Sharing\Event\BeforeTemplateRenderedEvent;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\Util;

/**
 * "Open with Puter" in Files, and on public share pages (which render Files' public view).
 *
 * @template-implements IEventListener<LoadAdditionalScriptsEvent|BeforeTemplateRenderedEvent>
 */
class LoadFilesScripts implements IEventListener {
	public function handle(Event $event): void {
		if ($event instanceof LoadAdditionalScriptsEvent || $event instanceof BeforeTemplateRenderedEvent) {
			Util::addScript('puteroffice', 'puteroffice-files');
		}
	}
}
