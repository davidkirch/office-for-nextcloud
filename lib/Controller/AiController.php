<?php

declare(strict_types=1);

namespace OCA\PuterOffice\Controller;

use OCA\PuterOffice\AppInfo\Application;
use OCP\AppFramework\Controller;
use OCP\AppFramework\Http;
use OCP\AppFramework\Http\Attribute\FrontpageRoute;
use OCP\AppFramework\Http\Attribute\NoAdminRequired;
use OCP\AppFramework\Http\Attribute\NoCSRFRequired;
use OCP\AppFramework\Http\Attribute\UserRateLimit;
use OCP\AppFramework\Http\JSONResponse;
use OCP\IRequest;
use OCP\TaskProcessing\IManager;
use OCP\TaskProcessing\Task;

/**
 * puter.ai.chat for the editors, through Nextcloud's task processing: whichever AI provider the admin set up
 * (Assistant + OpenAI/LocalAI integration, …) answers. The task runs synchronously in this request rather
 * than being scheduled, so an editor's assistant answers in seconds instead of at the next background job.
 */
class AiController extends Controller {
	private const TYPE = 'core:text2text:chatwithtools';
	private const MAX_BODY = 4_000_000; // a deck or workbook outline, not a library

	public function __construct(
		IRequest $request,
		private IManager $taskProcessing,
		private ?string $userId,
	) {
		parent::__construct(Application::APP_ID, $request);
	}

	// Asked synchronously as an editor loads, before it has the request token; it only says yes or no.
	#[NoAdminRequired]
	#[NoCSRFRequired]
	#[FrontpageRoute(verb: 'GET', url: '/ai')]
	public function available(): JSONResponse {
		$types = $this->taskProcessing->getAvailableTaskTypes(false, $this->userId);
		return new JSONResponse(['available' => isset($types[self::TYPE])]);
	}

	/**
	 * @param list<string> $history JSON messages, as the chat-with-tools task type takes them
	 */
	#[NoAdminRequired]
	#[UserRateLimit(limit: 60, period: 60)]
	#[FrontpageRoute(verb: 'POST', url: '/ai/chat')]
	public function chat(string $system_prompt = '', array $history = [], string $tool_message = '', string $tools = '[]'): JSONResponse {
		$size = strlen($system_prompt) + strlen($tool_message) + strlen($tools);
		foreach ($history as $entry) {
			if (!is_string($entry)) {
				return new JSONResponse(['error' => 'history must be a list of strings'], Http::STATUS_BAD_REQUEST);
			}
			$size += strlen($entry);
		}
		if (!array_is_list($history) || $size > self::MAX_BODY) {
			return new JSONResponse(['error' => 'request too large'], Http::STATUS_REQUEST_ENTITY_TOO_LARGE);
		}

		$task = new Task(self::TYPE, [
			'input' => '', // the last user message is in history (it may hold images)
			'system_prompt' => $system_prompt,
			'history' => $history,
			'tool_message' => $tool_message,
			'tools' => $tools,
		], Application::APP_ID, $this->userId);
		try {
			$task = $this->taskProcessing->runTask($task);
		} catch (\Throwable $e) {
			return new JSONResponse(['error' => $e->getMessage()], Http::STATUS_BAD_GATEWAY);
		}
		if ($task->getStatus() !== Task::STATUS_SUCCESSFUL) {
			$message = $task->getUserFacingErrorMessage() ?? $task->getErrorMessage() ?? 'The AI service did not answer.';
			return new JSONResponse(['error' => $message], Http::STATUS_BAD_GATEWAY);
		}
		$output = $task->getOutput() ?? [];
		return new JSONResponse(['output' => (string)($output['output'] ?? ''), 'tool_calls' => (string)($output['tool_calls'] ?? '')]);
	}
}
