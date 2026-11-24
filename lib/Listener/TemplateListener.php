<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Listener;

use OCA\PuterOffice\AppInfo\Application;
use OCP\EventDispatcher\Event;
use OCP\EventDispatcher\IEventListener;
use OCP\Files\Template\FileCreatedFromTemplateEvent;
use OCP\Files\Template\RegisterTemplateCreatorEvent;
use OCP\Files\Template\TemplateFileCreator;

/**
 * "New spreadsheet / document / presentation" through Nextcloud's template API: it puts them in the
 * Files "+" menu (with Nextcloud's own name prompt) and in the Office app. A file created without a
 * template starts empty, which the editors cannot open, so it gets the editor-made blank instead.
 *
 * @template-implements IEventListener<RegisterTemplateCreatorEvent|FileCreatedFromTemplateEvent>
 */
class TemplateListener implements IEventListener {
	private const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="%s"/></svg>';

	/** extension => [label, mimetype, icon path] */
	private const TYPES = [
		'xlsx' => ['New spreadsheet', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
			'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2m0 4v4h6V7zm8 0v4h6V7zm-8 6v6h6v-6zm8 0v6h6v-6z'],
		'docx' => ['New document', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
			'M6 2h8l6 6v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2m7 1.5V9h5.5zM8 12v2h8v-2zm0 4v2h5v-2z'],
		'pptx' => ['New presentation', 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
			'M2 3h20v2h-1v11H3V5H2zm3 2v9h14V5zm6 12h2v2l3 3h-2.5L12 19.5 9.5 22H7l3-3z'],
	];

	public function handle(Event $event): void {
		if ($event instanceof RegisterTemplateCreatorEvent) {
			$order = 50;
			foreach (self::TYPES as $ext => [$label, $mime, $icon]) {
				$o = $order++; // arrow functions capture by value: count out here
				$event->getTemplateManager()->registerTemplateFileCreator(fn () => (new TemplateFileCreator(Application::APP_ID, $label, ".$ext"))
					->addMimetype($mime)
					->setIconSvgInline(sprintf(self::SVG, $icon))
					->setActionLabel($label)
					->setOrder($o));
			}
		}

		if ($event instanceof FileCreatedFromTemplateEvent && $event->getTemplate() === null) {
			$target = $event->getTarget();
			$ext = strtolower(pathinfo($target->getName(), PATHINFO_EXTENSION));
			if (isset(self::TYPES[$ext]) && $target->getSize() === 0) {
				$target->putContent(file_get_contents(__DIR__ . "/../../blank/blank.$ext"));
			}
		}
	}
}
