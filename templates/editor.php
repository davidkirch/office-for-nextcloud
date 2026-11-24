<?php
/** @var array{src: string, title: string} $_ */
?>
<style>
	#puteroffice-app { display: flex; width: 100%; height: 100%; overflow: hidden; }
	#puteroffice-editor { flex: 1; min-width: 0; height: 100%; border: 0; border-radius: inherit; }
</style>
<div id="puteroffice-app">
	<iframe id="puteroffice-editor" src="<?php p($_['src']); ?>" title="<?php p($_['title']); ?>"
		allow="clipboard-read; clipboard-write; fullscreen"></iframe>
	<div id="puteroffice-sidebar"></div>
</div>
